const http = require('http');

// バックエンド切り替えはこのブロックのみ修正する
// KoboldCpp 直接接続: port 5001, path /v1/chat/completions (OpenAI互換)
// Ollama に戻す場合: port 11434, path /api/chat
//   └─ 応答パース: JSON.parse(raw).message?.content ?? ''
const BACKEND = {
    host: 'localhost',
    port: 5001,
    path: '/v1/chat/completions',
};
const MAX_TOKENS = 800;
const TEMPERATURE = 0.8;

const sendMessage = (messages) => new Promise((resolve, reject) => {
    const body = JSON.stringify({
        messages,
        max_tokens: MAX_TOKENS,
        temperature: TEMPERATURE,
        stream: false,
    });

    const req = http.request({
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
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
            try {
                const parsed = JSON.parse(raw);
                const content = parsed.choices?.[0]?.message?.content ?? '';
                // Qwen3のthinkingモード出力を除去（閉じタグあり・途中切れ両対応）
                const cleaned = content
                    .replace(/<think>[\s\S]*?<\/think>\s*/g, '')
                    .replace(/<think>[\s\S]*/g, '')
                    .trim();
                resolve(cleaned);
            } catch (e) {
                reject(e);
            }
        });
    });

    req.on('error', reject);
    req.write(body);
    req.end();
});

module.exports = { sendMessage };
