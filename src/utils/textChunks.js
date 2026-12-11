/**
 * 長い文章を、Discord の1通の上限（2,000文字）に収まるように分ける。
 * できるだけ改行・句点の直後で切り、文の途中で切らない。切れ目が見つからないときだけ機械的に切る
 *
 * @param {string} text
 * @param {number} [limit]
 * @returns {string[]} 空の文章なら空の配列
 */
const DISCORD_MESSAGE_LIMIT = 2000;

const splitForDiscord = (text, limit = DISCORD_MESSAGE_LIMIT) => {
    let rest = String(text ?? '').trim();
    const parts = [];
    while (rest.length > limit) {
        const head = rest.slice(0, limit);
        // 後ろ半分にある切れ目のうち、いちばん後ろを使う（前すぎる切れ目だと細切れになる）
        const cut = Math.max(head.lastIndexOf('\n'), head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'));
        const at = cut >= limit / 2 ? cut + 1 : limit;
        parts.push(rest.slice(0, at).trimEnd());
        rest = rest.slice(at).trimStart();
    }
    if (rest) parts.push(rest);
    return parts;
};

module.exports = { splitForDiscord, DISCORD_MESSAGE_LIMIT };
