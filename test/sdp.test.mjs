import { test } from "node:test";
import assert from "node:assert/strict";
import { slimSdpForSip } from "../src/sdp.js";

// Offer audio do Chrome sinh ra (rút gọn phần candidate) — cùng các dòng đã thấy
// lọt sang INVITE gửi tổng đài trong lần bắt gói 2026-11-26.
const CHROME_OFFER = [
    "v=0",
    "o=- 4176875038355199494 2 IN IP4 127.0.0.1",
    "s=-",
    "t=0 0",
    "a=group:BUNDLE 0",
    "a=extmap-allow-mixed",
    "a=msid-semantic: WMS 87cc3d2a-0ec2-4398-a62b-40844c789f11",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111 63 9 0 8 13 110 126",
    "c=IN IP4 0.0.0.0",
    "a=rtcp:9 IN IP4 0.0.0.0",
    "a=candidate:1 1 udp 2122260223 192.168.1.13 50535 typ host generation 0",
    "a=ice-ufrag:Ab12",
    "a=ice-pwd:abcdefghijklmnopqrstuvwx",
    "a=ice-options:trickle",
    "a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF",
    "a=setup:actpass",
    "a=mid:0",
    "a=extmap:1 urn:ietf:params:rtp-hdrext:ssrc-audio-level",
    "a=extmap:2 http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time",
    "a=extmap:3 http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01",
    "a=extmap:4 urn:ietf:params:rtp-hdrext:sdes:mid",
    "a=sendrecv",
    "a=msid:87cc3d2a-0ec2-4398-a62b-40844c789f11 42370b3c-96d5-48e9-8ab2-1dac84dbc15c",
    "a=rtcp-mux",
    "a=rtcp-rsize",
    "a=rtpmap:111 opus/48000/2",
    "a=rtcp-fb:111 transport-cc",
    "a=fmtp:111 minptime=10;useinbandfec=1",
    "a=rtpmap:63 red/48000/2",
    "a=fmtp:63 111/111",
    "a=rtpmap:9 G722/8000",
    "a=rtpmap:0 PCMU/8000",
    "a=rtpmap:8 PCMA/8000",
    "a=rtpmap:13 CN/8000",
    "a=rtpmap:110 telephone-event/48000",
    "a=rtpmap:126 telephone-event/8000",
    "a=rtcp-xr:rcvr-rtt=all",
    "a=ssrc:1234567890 cname:abcdEFGHijklMNOP",
    "a=ssrc:1234567890 msid:87cc3d2a-0ec2-4398-a62b-40844c789f11 42370b3c-96d5-48e9-8ab2-1dac84dbc15c",
    "",
].join("\r\n");

const lines = (sdp) => sdp.split("\r\n");

test("drops the WebRTC-only lines a SIP switch never uses", () => {
    const slim = slimSdpForSip(CHROME_OFFER);
    for (const prefix of ["a=extmap:", "a=msid:", "a=rtcp-xr:", "a=rtcp-fb:"]) {
        assert.equal(lines(slim).some((l) => l.startsWith(prefix)), false, prefix);
    }
    assert.ok(!slim.includes("red/48000"));
    assert.ok(!slim.includes("a=fmtp:63 "));
    assert.ok(!slim.includes("telephone-event/48000"));
});

test("keeps codecs, DTMF and every ICE/DTLS line", () => {
    const slim = lines(slimSdpForSip(CHROME_OFFER));
    assert.ok(slim.includes("m=audio 9 UDP/TLS/RTP/SAVPF 111 9 0 8 13 126"));
    for (const kept of [
        "a=rtpmap:111 opus/48000/2",
        "a=fmtp:111 minptime=10;useinbandfec=1",
        "a=rtpmap:9 G722/8000",
        "a=rtpmap:0 PCMU/8000",
        "a=rtpmap:8 PCMA/8000",
        "a=rtpmap:13 CN/8000",
        "a=rtpmap:126 telephone-event/8000",
        "a=ice-ufrag:Ab12",
        "a=ice-pwd:abcdefghijklmnopqrstuvwx",
        "a=setup:actpass",
        "a=mid:0",
        "a=rtcp-mux",
        "a=group:BUNDLE 0",
        "a=ssrc:1234567890 cname:abcdEFGHijklMNOP",
    ]) {
        assert.ok(slim.includes(kept), kept);
    }
    assert.ok(slim.some((l) => l.startsWith("a=fingerprint:sha-256 ")));
    assert.ok(slim.some((l) => l.startsWith("a=candidate:")));
});

test("saves enough to keep an authenticated INVITE under the 1500-byte MTU", () => {
    const saved = CHROME_OFFER.length - slimSdpForSip(CHROME_OFFER).length;
    // Bắt gói thật: INVITE đầu 1432 byte IP; INVITE kèm Authorization thêm ~190 byte.
    // Cần bớt > 122 byte mới lọt 1500; để dư nhiều.
    assert.ok(saved > 400, `only saved ${saved} bytes`);
});

test("preserves the line ending style and the trailing newline", () => {
    assert.ok(slimSdpForSip(CHROME_OFFER).endsWith("\r\n"));
    const lf = CHROME_OFFER.replace(/\r\n/g, "\n");
    const slimLf = slimSdpForSip(lf);
    assert.ok(!slimLf.includes("\r"));
    assert.ok(slimLf.endsWith("\n"));
});

test("is idempotent", () => {
    const once = slimSdpForSip(CHROME_OFFER);
    assert.equal(slimSdpForSip(once), once);
});

test("keeps telephone-event/48000 when there is no 8 kHz DTMF to fall back on", () => {
    const only48k = CHROME_OFFER
        .replace("a=rtpmap:126 telephone-event/8000\r\n", "")
        .replace(" 110 126", " 110");
    const slim = slimSdpForSip(only48k);
    assert.ok(slim.includes("a=rtpmap:110 telephone-event/48000"));
    assert.ok(lines(slim).some((l) => l.startsWith("m=audio ") && l.endsWith(" 110")));
});

test("leaves non-audio sections and non-strings alone", () => {
    const withVideo = CHROME_OFFER + [
        "m=video 9 UDP/TLS/RTP/SAVPF 96",
        "a=mid:1",
        "a=extmap:1 urn:ietf:params:rtp-hdrext:toffset",
        "a=rtpmap:96 VP8/90000",
        "a=rtcp-fb:96 nack",
        "",
    ].join("\r\n");
    const slim = slimSdpForSip(withVideo);
    assert.ok(slim.includes("a=extmap:1 urn:ietf:params:rtp-hdrext:toffset"));
    assert.ok(slim.includes("a=rtcp-fb:96 nack"));
    assert.equal(slimSdpForSip(undefined), undefined);
    assert.equal(slimSdpForSip(""), "");
});
