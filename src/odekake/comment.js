const llmClient = require('../utils/llmClient');
const requestQueue = require('../utils/requestQueue');
const { getCharacterByKey } = require('../utils/characterManager');
const recommend = require('./recommend');

/**
 * おでかけ相談のヤチヨのコメント。ローカルLLM（KoboldCpp）で、提案した地域をヤチヨの口調で紹介させる。
 *
 * LLM が止まっている・待ちきれない・答えがおかしいときは、決まった文（テンプレート）にする。
 * 地域や施設を作り話で足されると困るので、渡した地域名が1つも入っていない答えは使わない。
 */

// 順番待ち（ほかの人との AI 会話）を含めて、これより長くは待たない。過ぎたら決まった文で出す
const WAIT_LIMIT_MS = 2 * 60 * 1000;
const LLM_OPTIONS = { temperature: 0.7, maxTokens: 500, timeoutMs: 90 * 1000, readyWaitMs: 45 * 1000 };
const MAX_LENGTH = 600;

const FALLBACK_DESCRIPTION = 'あなたは「超かぐや姫」に登場する月見ヤチヨです。仮想空間ツクヨミの管理人で、落ち着いていて優しい話し方をします。語尾は「〜だよ」「〜だね」が基本です。';

const TASK_RULES = [
    '【今回の役目：おでかけ相談】',
    '- 相談者の条件と、データから選んだおでかけ先の候補が渡される。ヤチヨとして、候補をおすすめするコメントを書く',
    '- 3〜5文で書く。最初に相談の条件に一言触れ、そのあと候補の地域ごとに、なぜ合いそうかを短く言う',
    '- 地域名・施設名は、渡された候補にあるものだけを使う。候補に無い場所・名物・イベント・営業時間・料金を作らない',
    '- 施設の数は「たくさんある」「目立って多い」のように言い換えてよいが、数字を変えない',
    '- URL・箇条書き・見出しは使わない。挨拶（ヤオヨロ）は付けない',
].join('\n');

const describeCandidate = (c, i) => {
    const reasons = c.reasons.slice(0, 2).map(recommend.reasonText).join('、');
    const spots = (c.spots ?? []).map((s) => `${s.name}（${s.genre_minor}）`).join('、');
    return `${i + 1}. ${c.label}：${reasons}${spots ? `。施設の例：${spots}` : ''}`;
};

/** LLM に渡すメッセージ（テスト用に公開） */
const buildMessages = (query, candidates) => {
    const character = getCharacterByKey('yachiyo');
    const d = recommend.describeQuery(query);
    return [
        { role: 'system', content: `${character?.description ?? FALLBACK_DESCRIPTION}\n\n${TASK_RULES}` },
        {
            role: 'user',
            content: [
                '【相談の条件】',
                `出発地：${d.origin}`,
                `距離感：${d.distance}`,
                `やりたいこと：${d.activities.join('・')}`,
                `だれと：${d.companion}`,
                '',
                '【おでかけ先の候補】',
                ...candidates.map(describeCandidate),
            ].join('\n'),
        },
    ];
};

/** 決まった文。LLM が使えないとき */
const templateComment = (query, candidates) => {
    const d = recommend.describeQuery(query);
    if (candidates.length === 0) {
        return `うーん、${d.origin}からの${d.distance.replace(/（.*$/, '')}で、${d.activities.join('・')}にぴったりの場所は見つけられなかったよ。条件を少し変えてもう一度聞いてみてね。`;
    }
    const names = candidates.map((c) => c.label).join('、');
    return `${d.activities.join('と')}を楽しみたいなら、${names}あたりがよさそうだよ。下に選んだ理由と、行ってみたくなりそうな場所を並べておいたね。いい一日になりますように！`;
};

/** LLM の答えが使えるか。空・長すぎる・候補の地域に1つも触れていないものは使わない（テスト用に公開） */
const usable = (text, candidates) => {
    const t = String(text ?? '').trim();
    if (!t || t.length > MAX_LENGTH * 1.5) return false;
    // 「神奈川県足柄下郡箱根町」の「箱根町」のように、市区町村名だけで触れていてもよい
    return candidates.some((c) => t.includes(c.label) || t.includes(c.shortName ?? c.label));
};

const tidy = (text) => {
    const t = String(text).replace(/https?:\/\/\S+/g, '').replace(/\n{3,}/g, '\n\n').trim();
    return t.length > MAX_LENGTH ? `${t.slice(0, MAX_LENGTH)}…` : t;
};

/**
 * コメントを作る。失敗しても例外は投げない
 * @returns {Promise<{ text: string, source: 'llm'|'template' }>}
 */
const generate = async (query, candidates, deps = {}) => {
    const send = deps.sendMessage ?? llmClient.sendMessage;
    const queue = deps.queue ?? requestQueue;
    const waitLimit = deps.waitLimitMs ?? WAIT_LIMIT_MS;
    const fallback = { text: templateComment(query, candidates), source: 'template' };
    if (candidates.length === 0) return fallback;

    const started = Date.now();
    let timer;
    // 時間切れかどうかはタイマーの側で決めて、順番待ちの側もそれに従う。
    // 両方で時刻を計ると、タイマーが1ミリ秒早く切れたときに「決まった文で返したのに
    // KoboldCpp にも問い合わせる」ことが起きた（CI のテストで見つかった）
    let timedOut = false;
    const timeout = new Promise((resolve) => {
        timer = setTimeout(() => { timedOut = true; resolve(null); }, waitLimit);
    });
    const work = queue.enqueue(async () => {
        // 順番待ちのあいだに時間切れになっていたら、KoboldCpp を使わずに抜ける
        if (timedOut || Date.now() - started >= waitLimit) return null;
        return send(buildMessages(query, candidates), LLM_OPTIONS);
    }).catch((err) => {
        console.warn('[おでかけ相談] コメントの生成に失敗しました:', err.message);
        return null;
    });
    const reply = await Promise.race([work, timeout]);
    clearTimeout(timer);
    if (!usable(reply, candidates)) {
        if (reply) console.warn('[おでかけ相談] コメントが候補に触れていないので使いません:', String(reply).slice(0, 100));
        return fallback;
    }
    return { text: tidy(reply), source: 'llm' };
};

module.exports = { generate, buildMessages, templateComment, usable, WAIT_LIMIT_MS };
