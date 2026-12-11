const http = require('http');

// 接続先の KoboldCpp（OpenAI 互換の /v1/chat/completions）。
// .env の LLM_HOST / LLM_PORT で変えられる（既定は同じ PC の 5001）
const BACKEND = {
    host: process.env.LLM_HOST || 'localhost',
    port: Number.parseInt(process.env.LLM_PORT, 10) || 5001,
    path: '/v1/chat/completions',
};
const MAX_TOKENS = 800;
const TEMPERATURE = 0.8;

// KoboldCpp のルーターモード（--admin --admindir <dir> --routermode）では、リクエストの model に
// admindir の中の設定ファイル名（例: qwen38-27b-q3.kcpps）を書くと、そのモデルに入れ替えてから答える。
// 入れ替えや起動直後の読み込みの間は 502〜504 が返るか接続できないので、準備ができるのを待って1回だけ送り直す
const RETRY_STATUSES = new Set([502, 503, 504]);
const RETRY_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'EPIPE']);
const READY_WAIT_MS = 5 * 60 * 1000;
const READY_POLL_MS = 2000;
// 思考の上限に達したとき KoboldCpp が本文に差し込む案内。表記が2通りある
//   「(Reasoning budget exceeded) Time to respond now.」
//   「(Thinking Budget Exceeded)」だけ（返事がこの1行だけになることがある）
const REASONING_BUDGET_NOTICE = /\((?:reasoning|thinking) budget exceeded\)\s*(?:time to respond now\.?)?\s*/gi;

/** 応答の本文から、思考（<think>）と KoboldCpp の案内文を取り除く。閉じタグあり・途中切れの両方に対応する */
const cleanContent = (content) => String(content ?? '')
    .replace(/<think>[\s\S]*?<\/think>\s*/g, '')
    .replace(/<think>[\s\S]*/g, '')
    .replace(REASONING_BUDGET_NOTICE, '')
    .trim();

class LlmHttpError extends Error {
    constructor(status, body) {
        super(`LLM API が ${status} を返しました: ${String(body).slice(0, 200)}`);
        this.name = 'LlmHttpError';
        this.status = status;
    }
}

/** 送信する本文 */
const buildBody = (messages, options = {}) => {
    // 返事に使うモデル（ルーターモードの設定ファイル名）。空なら今読み込まれているモデルが答える
    const model = process.env.LLM_CHAT_MODEL || '';
    // 思考の量。KoboldCpp は reasoning_effort を思考の上限に読み替える（none は思考なし）。
    // Qwen3.8 は /no_think が効かないので、.env の LLM_CHAT_REASONING_EFFORT=none で思考を止める
    const effort = process.env.LLM_CHAT_REASONING_EFFORT || '';
    return {
        // 繰り返しを抑えるサンプリング設定（KoboldCpp の項目名。aiPrompt.chatSampling 参照）
        ...(options.sampling ?? {}),
        ...(model ? { model } : {}),
        messages,
        max_tokens: options.maxTokens ?? MAX_TOKENS,
        temperature: options.temperature ?? TEMPERATURE,
        stream: false,
        ...(effort ? { reasoning_effort: effort } : {}),
    };
};

/** 1回だけ問い合わせる */
const requestOnce = (messages, options = {}) => new Promise((resolve, reject) => {
    const body = JSON.stringify(buildBody(messages, options));
    const req = http.request({
        // ルーターモードは応答のたびに接続を閉じるので、接続を使い回さない
        agent: false,
        hostname: BACKEND.host,
        port: BACKEND.port,
        path: BACKEND.path,
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
        },
    }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
            if (res.statusCode < 200 || res.statusCode >= 300) {
                reject(new LlmHttpError(res.statusCode, raw));
                return;
            }
            try {
                const parsed = JSON.parse(raw);
                resolve(cleanContent(parsed.choices?.[0]?.message?.content));
            } catch (e) {
                reject(e);
            }
        });
    });

    if (options.timeoutMs) {
        req.setTimeout(options.timeoutMs, () => {
            req.destroy(new Error(`LLM API が ${options.timeoutMs}ms 以内に応答しませんでした`));
        });
    }
    req.on('error', reject);
    req.write(body);
    req.end();
});

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** KoboldCpp が応答できる状態になるまで待つ（モデルの読み込み待ち） */
const waitUntilReady = async (timeoutMs = READY_WAIT_MS) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const ok = await new Promise((resolve) => {
            const req = http.get({ hostname: BACKEND.host, port: BACKEND.port, path: '/api/extra/version', timeout: 5000 }, (res) => {
                res.resume();
                resolve(res.statusCode === 200);
            });
            req.on('timeout', () => req.destroy());
            req.on('error', () => resolve(false));
        });
        if (ok) return true;
        await sleep(READY_POLL_MS);
    }
    return false;
};

/**
 * LLM へ問い合わせて、返事の本文を返す。
 * モデルの読み込み中で答えられなかったときは、準備ができるのを待って1回だけ送り直す
 *
 * @param {{ role: string, content: string }[]} messages
 * @param {{ temperature?: number, maxTokens?: number, timeoutMs?: number, readyWaitMs?: number, sampling?: object }} [options]
 * @returns {Promise<string>}
 */
const sendMessage = async (messages, options = {}) => {
    try {
        return await requestOnce(messages, options);
    } catch (err) {
        if (!RETRY_STATUSES.has(err.status) && !RETRY_CODES.has(err.code)) throw err;
        console.warn(`[LLM] モデルの読み込みを待って送り直します: ${err.message}`);
        if (!await waitUntilReady(options.readyWaitMs)) throw err;
        return requestOnce(messages, options);
    }
};

module.exports = { BACKEND, sendMessage, buildBody, cleanContent };
