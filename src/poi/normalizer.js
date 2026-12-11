/**
 * 名前を比べやすい形にそろえる（施設名・駅名・市区町村名の照合に使う）。
 * 全角半角（NFKC）・ひらがな/カタカナ・大文字小文字・空白と記号をそろえ、法人格と階数表記を取り除く
 */

// 比較の邪魔になる法人格。長いものから順に消す（「一般社団法人」を「社団法人」より先に）
const CORPORATE_FORMS = [
    '特定非営利活動法人', '一般社団法人', '一般財団法人', '公益社団法人', '公益財団法人',
    '社会福祉法人', '医療法人社団', '医療法人財団', '医療法人', '学校法人', '宗教法人',
    '株式会社', '有限会社', '合同会社', '合資会社', '合名会社', 'npo法人',
    '(株)', '(有)', '(同)', '(社)', '(財)', '(医)', '(福)',
].sort((a, b) => b.length - a.length);

// 「1F」「B1F」「地下1階」「2階」などの階数表記
const FLOOR_PATTERN = /(地下|b)?\d+(f|階)/g;

// 区切りとして無視する記号（長音「ー」は意味を持つので残す）
const SYMBOL_PATTERN = /[\s　・･.,，、。'"’`「」『』【】()（）[\]〔〕<>＜＞&＆!！?？:：;；/／\#＃*＊+＋~〜～\-‐‑–—―−_|]/g;

const hiraganaToKatakana = (s) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));

/** @param {string} name */
const normalizeName = (name) => {
    let s = String(name ?? '').normalize('NFKC').toLowerCase();
    s = hiraganaToKatakana(s);
    for (const form of CORPORATE_FORMS) s = s.split(form).join('');
    s = s.replace(FLOOR_PATTERN, '');
    s = s.replace(SYMBOL_PATTERN, '');
    return s;
};

module.exports = { normalizeName };
