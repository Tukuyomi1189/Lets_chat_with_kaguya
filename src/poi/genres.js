const { normalizeName } = require('./normalizer');
const dict = require('../data/poi_genres.json');

/**
 * 施設のジャンル（大分類・小分類）。辞書は src/data/poi_genres.json。
 *
 * OpenPOI API のカテゴリ（category）は「restaurant」「tourism」のように粗く、ラーメンと寿司、
 * 神社と公園の区別が無い。おでかけ相談の点数づけは細かいジャンルで数えるので、取り込むときに
 * 店名から細かいジャンルを決める。判定の順番:
 *   1. チェーン店名（先頭一致。「セブン-イレブン」→ コンビニ）
 *   2. 店名のキーワード（長いものから。「〇〇ラーメン」→ ラーメン、「〇〇神社」→ 神社・寺院・教会）
 *   3. OpenPOI のカテゴリ（cafe → カフェ・喫茶 など。restaurant は「その他の飲食店」）
 */

// チェーン店名の照合では長音も消す（「セブンーイレブン」のように、ハイフンの代わりに長音を書いた名前がある）
const chainKey = (s) => normalizeName(s).replace(/ー/g, '');

const majors = dict.majors.map((m) => ({ name: m.name, hidden: Boolean(m.hiddenByDefault) }));
const minors = dict.minors.map((m) => ({
    major: m.major,
    name: m.name,
    // 大分類ごと非表示（食品製造・販売）のものも、ふだんの検索には出さない
    hidden: Boolean(m.hiddenByDefault || majors.find((x) => x.name === m.major)?.hidden),
}));
const minorByName = new Map(minors.map((m) => [m.name, m]));
const FOOD = new Set(dict.foodCategories);

const chains = dict.chains
    .filter((c) => c.minor)
    .flatMap((c) => c.names.map((name) => ({ key: chainKey(name), minor: c.minor, requireFood: Boolean(c.requireFood) })))
    .sort((a, b) => b.key.length - a.key.length);

const keywords = dict.keywords
    .flatMap((k) => k.words.map((w) => ({ word: normalizeName(w), minor: k.minor })))
    // 1文字のかな・英字はほかの名前に紛れて当たりすぎるので使わない。漢字1文字（「鮨」）は意味がはっきりしているので使う
    .filter((k) => k.word.length >= 2 || /^\p{Script=Han}$/u.test(k.word))
    .sort((a, b) => b.word.length - a.word.length);

/**
 * 施設のジャンルを決める
 * @param {{ name: string, category?: string }} poi OpenPOI の施設
 * @returns {{ major: string, minor: string }}
 */
const classify = ({ name, category }) => {
    const withMajor = (minor) => ({ major: minorByName.get(minor).major, minor });
    const key = chainKey(name);
    const chain = chains.find((c) => key.startsWith(c.key) && (!c.requireFood || FOOD.has(category)));
    if (chain) return withMajor(chain.minor);

    const normalized = normalizeName(name);
    const keyword = keywords.find((k) => normalized.includes(k.word));
    if (keyword) return withMajor(keyword.minor);

    return withMajor(dict.openpoiCategories[category] ?? dict.unclassified);
};

module.exports = { classify, majors, minors, minorByName };
