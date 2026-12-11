/**
 * AI会話の評価（scripts/chat-eval.js）で使う集計。副作用のない関数だけを置く。
 *
 * どれも「同じ言い回しが続いていないか」を数えるためのもの。比べる相手は直前 WINDOW 個の自分の返事。
 * 数値は設定を変えた前後の比較に使う目安で、低いほど良いとは限らない（0 は不自然なほど避けている可能性もある）。
 * 最後は保存した会話を人が読んで判断する。
 */

// 比べる相手にする直前の返事の数
const WINDOW = 3;
// 書き出し・締めとして比べる文字数
const OPENING_CHARS = 4;
const CLOSING_CHARS = 6;
// 言い回しの重複を数える単位（文字数）
const NGRAM = 6;
// 返答例の丸写しとみなす一致の長さ（文字数）
const COPY_CHARS = 10;

// 締めを比べるときに無視する記号（「！！」の数の違いで別物と数えないため）
const SYMBOLS = /[\s！？!?。、，,.．…・〜~ー－♪♡☆★「」『』（）()"'”“]/g;

const stripSymbols = (text) => String(text ?? '').replace(SYMBOLS, '');
const compact = (text) => String(text ?? '').replace(/\s/g, '');

const ngrams = (text, n) => {
    const out = [];
    for (let i = 0; i + n <= text.length; i += 1) out.push(text.slice(i, i + n));
    return out;
};

const ratio = (hit, total) => (total > 0 ? hit / total : null);

/** 返事の書き出し（空白を除いた先頭の文字） */
const opening = (reply) => compact(reply).slice(0, OPENING_CHARS);

/** 返事の締め（記号を除いた末尾の文字） */
const closing = (reply) => stripSymbols(reply).slice(-CLOSING_CHARS);

/** 文の数（「。！？」とその連なりで区切る。記号だけの断片は数えない） */
const sentenceCount = (reply) => String(reply ?? '')
    .split(/[。！？!?]+/)
    .filter((s) => stripSymbols(s).length > 0)
    .length;

const endsWithQuestion = (reply) => /[？?][！!？?]*$/.test(String(reply ?? '').trim());
const endsWithDoubleBang = (reply) => /[！!]{2,}$/.test(String(reply ?? '').trim());

/**
 * 返答例の返事と COPY_CHARS 文字以上一致する部分があるか
 * @param {string} reply
 * @param {string[]} exampleResponses
 */
const copiesExample = (reply, exampleResponses) => {
    const text = compact(reply);
    return exampleResponses.some((example) => ngrams(compact(example), COPY_CHARS).some((g) => text.includes(g)));
};

/**
 * 1つの会話（返事の並び）を集計する。
 *
 * @param {string[]} replies 会話の順に並べた返事
 * @param {{ exampleResponses?: string[], catchphrases?: string[] }} [options]
 * @returns {{
 *   replies: number, openingRepeat: number|null, closingRepeat: number|null, phraseRepeat: number|null,
 *   exampleCopies: number, catchphrases: Record<string, number>, doubleBangEndings: number,
 *   avgChars: number|null, avgSentences: number|null, questionEndings: number|null,
 * }}
 *   openingRepeat … 書き出しが直前 WINDOW 個のどれかと同じだった返事の割合（直前の返事がある返事のうち）
 *   closingRepeat … 締めが直前 WINDOW 個のどれかと同じだった返事の割合
 *   phraseRepeat  … 返事の NGRAM 文字の並びのうち、直前 WINDOW 個の返事にも出てくるものの割合（返事ごとの平均）
 *   exampleCopies … 返答例の文面を丸写しした返事の数
 *   catchphrases  … 語ごとの、その語を含んだ返事の数
 *   doubleBangEndings … 「！！」で終わった返事の数
 *   questionEndings … 質問で終わった返事の割合
 */
const analyzeConversation = (replies, { exampleResponses = [], catchphrases = [] } = {}) => {
    let openingHits = 0;
    let closingHits = 0;
    let compared = 0;
    const phraseRatios = [];

    replies.forEach((reply, i) => {
        const previous = replies.slice(Math.max(0, i - WINDOW), i);
        if (previous.length === 0) return;
        compared += 1;

        const head = opening(reply);
        if (head && previous.some((p) => opening(p) === head)) openingHits += 1;
        const tail = closing(reply);
        if (tail && previous.some((p) => closing(p) === tail)) closingHits += 1;

        const grams = ngrams(compact(reply), NGRAM);
        if (grams.length > 0) {
            const previousText = previous.map(compact);
            const repeated = grams.filter((g) => previousText.some((p) => p.includes(g))).length;
            phraseRatios.push(repeated / grams.length);
        }
    });

    const average = (values) => (values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null);

    return {
        replies: replies.length,
        openingRepeat: ratio(openingHits, compared),
        closingRepeat: ratio(closingHits, compared),
        phraseRepeat: average(phraseRatios),
        exampleCopies: replies.filter((r) => copiesExample(r, exampleResponses)).length,
        catchphrases: Object.fromEntries(catchphrases.map((word) => [word, replies.filter((r) => r.includes(word)).length])),
        doubleBangEndings: replies.filter(endsWithDoubleBang).length,
        avgChars: average(replies.map((r) => compact(r).length)),
        avgSentences: average(replies.map(sentenceCount)),
        questionEndings: ratio(replies.filter(endsWithQuestion).length, replies.length),
    };
};

/**
 * 複数の会話（乱数の種ごと）の集計を平均する。回数はそのまま足す
 * @param {ReturnType<typeof analyzeConversation>[]} results
 */
const mergeResults = (results) => {
    const mean = (key) => {
        const values = results.map((r) => r[key]).filter((v) => v !== null && v !== undefined);
        return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null;
    };
    const sum = (key) => results.reduce((a, r) => a + r[key], 0);
    const catchphrases = {};
    for (const r of results) {
        for (const [word, n] of Object.entries(r.catchphrases)) catchphrases[word] = (catchphrases[word] ?? 0) + n;
    }
    return {
        conversations: results.length,
        replies: sum('replies'),
        openingRepeat: mean('openingRepeat'),
        closingRepeat: mean('closingRepeat'),
        phraseRepeat: mean('phraseRepeat'),
        exampleCopies: sum('exampleCopies'),
        catchphrases,
        doubleBangEndings: sum('doubleBangEndings'),
        avgChars: mean('avgChars'),
        avgSentences: mean('avgSentences'),
        questionEndings: mean('questionEndings'),
    };
};

module.exports = {
    analyzeConversation, mergeResults, opening, closing, sentenceCount, copiesExample,
    WINDOW, OPENING_CHARS, CLOSING_CHARS, NGRAM, COPY_CHARS,
};
