/**
 * Thu gọn SDP do trình duyệt sinh ra trước khi gửi cho Janus.
 *
 * Plugin SIP của Janus chép gần như nguyên văn SDP của trình duyệt sang INVITE
 * gửi tổng đài. Chrome nhét vào đó nhiều dòng chỉ có nghĩa với WebRTC — header
 * extension, msid, RED, transport-cc, rtcp-xr — khoảng 450 byte mà tổng đài SIP
 * không dùng tới.
 *
 * Hậu quả đo được trên tổng đài Issabel: INVITE đầu ~1430 byte; tổng đài thách
 * xác thực (401/407) nên INVITE gửi lại kèm `Authorization` lên ~1600 byte, vượt
 * MTU 1500 và bị phân mảnh UDP. Mảnh bị rơi ở NAT hay trên đường truyền thì tổng
 * đài không bao giờ nhận được, và cuộc gọi chết với `408 Request Timeout` sau 32
 * giây — trong khi REGISTER (nhỏ) vẫn thành công, nên mọi thứ trông như bình
 * thường.
 *
 * Chỉ bỏ những thứ tùy chọn. Codec thoại (opus, G722, PCMU, PCMA), CN,
 * telephone-event/8000 (DTMF) và mọi dòng ICE/DTLS/ssrc đều giữ nguyên. Chỉ đụng
 * vào phần `m=audio`; phần khác (nếu có) giữ nguyên văn.
 *
 * @param {string} sdp SDP gốc (offer hoặc answer).
 * @returns {string} SDP đã thu gọn, cùng kiểu xuống dòng với bản gốc.
 */
export function slimSdpForSip(sdp) {
    if (typeof sdp !== "string" || sdp.length === 0) {
        return sdp;
    }
    const eol = sdp.indexOf("\r\n") > -1 ? "\r\n" : "\n";
    const lines = sdp.split(/\r?\n/);
    const endsWithEol = lines.length > 0 && lines[lines.length - 1] === "";
    if (endsWithEol) {
        lines.pop();
    }

    // Tách thành phần phiên (trước m= đầu tiên) và từng phần media.
    const sections = [[]];
    for (const line of lines) {
        if (line.startsWith("m=")) {
            sections.push([]);
        }
        sections[sections.length - 1].push(line);
    }

    const out = [];
    sections.forEach((section, index) => {
        const isAudio = index > 0 && section[0].startsWith("m=audio ");
        out.push(...(isAudio ? slimAudioSection(section) : section));
    });

    return out.join(eol) + (endsWithEol ? eol : "");
}

/** Những dòng thuộc tính bỏ hẳn trong phần audio, bất kể payload type. */
const DROPPED_ATTRIBUTES = ["a=extmap:", "a=msid:", "a=rtcp-xr:", "a=rtcp-fb:"];

function slimAudioSection(section) {
    // payload type → "tên/clock" lấy từ a=rtpmap.
    const codecs = {};
    for (const line of section) {
        const match = /^a=rtpmap:(\d+) ([^\s]+)$/.exec(line);
        if (match) {
            codecs[match[1]] = match[2].toLowerCase();
        }
    }

    const hasDtmf8000 = Object.values(codecs).some((c) => c.startsWith("telephone-event/8000"));
    const droppedPts = new Set(
        Object.keys(codecs).filter((pt) => {
            const codec = codecs[pt];
            if (codec.startsWith("red/")) {
                return true;
            }
            // DTMF 48 kHz chỉ có nghĩa với opus phía WebRTC; tổng đài dùng bản 8 kHz.
            return hasDtmf8000 && codec.startsWith("telephone-event/") && !codec.startsWith("telephone-event/8000");
        })
    );

    const mLine = section[0].split(" ");
    // m=audio <port> <proto> <fmt...>
    const formats = mLine.slice(3);
    const keptFormats = formats.filter((pt) => !droppedPts.has(pt));
    const newMLine = keptFormats.length > 0
        ? mLine.slice(0, 3).concat(keptFormats).join(" ")
        : section[0];

    const body = section.slice(1).filter((line) => {
        if (DROPPED_ATTRIBUTES.some((prefix) => line.startsWith(prefix))) {
            return false;
        }
        const ptMatch = /^a=(?:rtpmap|fmtp):(\d+)[\s]/.exec(line);
        return !(ptMatch && droppedPts.has(ptMatch[1]));
    });

    return [newMLine, ...body];
}
