const fs = require('fs');
const path = require('path');

// 直近の履歴（multiHistory）から溢れたやり取りを histories/<ユーザーID>_<キャラ>_ltm.json に貯めておき、
// 今の発言に関係のあるものだけを探して渡す
const HISTORIES_DIR = path.join(__dirname, '..', '..', 'histories');
const MAX_ENTRIES = 300;

fs.mkdirSync(HISTORIES_DIR, { recursive: true });

const filePath = (userId, characterKey) =>
    path.join(HISTORIES_DIR, `${userId}_${characterKey}_ltm.json`);

// 長期記憶は発言のたびに検索するので、読み込んだ内容をメモリに持っておく（毎回ファイルを読まない）。
// add() の直後に search() が呼ばれても最新の記憶が引けるよう、書き込みより先にここを更新する
const cache = new Map();
const cacheKey = (userId, characterKey) => `${userId}:${characterKey}`;

const loadEntries = (userId, characterKey) => {
    const key = cacheKey(userId, characterKey);
    if (!cache.has(key)) {
        try {
            cache.set(key, JSON.parse(fs.readFileSync(filePath(userId, characterKey), 'utf8')).entries ?? []);
        } catch {
            cache.set(key, []);
        }
    }
    return cache.get(key);
};

// 書き終わってから戻る。書き込みを待たずに戻ると、直後の「忘れて」でファイルを消したあとに
// 書き込みが終わり、消したはずの記憶が戻ってしまう。途中で落ちても壊れないよう、別名で書いてから入れ替える
const saveEntries = (userId, characterKey, entries) => {
    cache.set(cacheKey(userId, characterKey), entries);
    const fp = filePath(userId, characterKey);
    try {
        const tmp = `${fp}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ entries }, null, 2), 'utf8');
        fs.renameSync(tmp, fp);
    } catch (err) {
        console.error('[LongTermMemory] 書き込みエラー:', err);
    }
};

// 日本語は単語に分かち書きされていないため、形態素解析器を使わず、文字bigram（2文字の重なり窓）を
// トークンとして扱う。英数字はそのまま単語単位でトークン化する。追加のモデル不要のローカル検索。
const tokenize = (text) => {
    const normalized = String(text).toLowerCase();
    const tokens = normalized.match(/[a-z0-9]+/g) ?? [];
    const nonAscii = normalized.replace(/[a-z0-9]+/g, ' ');
    for (let i = 0; i < nonAscii.length - 1; i++) {
        const bigram = nonAscii.slice(i, i + 2);
        if (bigram.trim().length === 2) tokens.push(bigram);
    }
    return tokens;
};

/**
 * BM25で過去のやり取りから query に近いものを上位 topK 件取得する。
 * 長期記憶には直近の範囲から溢れたぶんだけが入るので、直近の会話と内容が重複することはない。
 */
const search = (userId, characterKey, query, topK = 3) => {
    const entries = loadEntries(userId, characterKey);
    if (entries.length === 0) return [];

    const queryTokens = [...new Set(tokenize(query))];
    if (queryTokens.length === 0) return [];

    const docs = entries.map((e) => tokenize(`${e.userContent} ${e.assistantContent}`));
    const docLengths = docs.map((d) => d.length);
    const avgLen = docLengths.reduce((a, b) => a + b, 0) / docs.length || 1;

    // 各語が何件のやり取りに出てくるか（少ない語ほど手がかりとして重く見る）
    const df = new Map();
    for (const doc of docs) {
        for (const term of new Set(doc)) df.set(term, (df.get(term) ?? 0) + 1);
    }

    const N = docs.length;
    const K1 = 1.5;
    const B = 0.75;

    const scored = docs.map((doc, idx) => {
        const termFreq = new Map();
        for (const term of doc) termFreq.set(term, (termFreq.get(term) ?? 0) + 1);

        let score = 0;
        for (const term of queryTokens) {
            const freq = termFreq.get(term) ?? 0;
            if (freq === 0) continue;
            const docFreq = df.get(term) ?? 0;
            const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
            const denom = freq + K1 * (1 - B + (B * docLengths[idx]) / avgLen);
            score += idf * ((freq * (K1 + 1)) / denom);
        }
        return { entry: entries[idx], score };
    });

    return scored
        .filter((s) => s.score > 0)
        .sort((x, y) => y.score - x.score)
        .slice(0, topK)
        .map((s) => s.entry);
};

/** やり取りを1件足す。MAX_ENTRIES を超えたら古いものから消す */
const add = (userId, characterKey, userContent, assistantContent) => {
    const entries = loadEntries(userId, characterKey);
    entries.push({ userContent, assistantContent, at: new Date().toISOString() });
    if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
    saveEntries(userId, characterKey, entries);
};

const clearMemory = (userId, characterKey) => {
    cache.delete(cacheKey(userId, characterKey));
    const fp = filePath(userId, characterKey);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
};

module.exports = { add, search, clearMemory, tokenize };
