const llmClient = require('./llmClient');
const aiPrompt = require('./aiPrompt');

/**
 * AI会話の返事を1つ作る。
 * Discord には依存しない。本番（aiChat）と評価（scripts/chat-eval.js）が同じ手順で返事を作るために分けている。
 * KoboldCpp の順番待ち（requestQueue）は呼び出し側で取る。
 */

// 思考を止めていても、モデルが考えた過程を英語のかっこ書きで本文に書いてしまうことがある
// （「(Thinking process: The user is asking ...)」のように始まり、下書きが何度も続く）。
// 本文として送れないので、空の返事と同じく作り直す
const LEAKED_THINKING = /^\(\s*(?:thinking process|thought process|internal monologue|reasoning|planning|draft)\b/i;

// 日本語で話すよう設定に書いていても、中国語で返すことがある（「嗯，再见。」など。彩葉の評価で発生）。
// 漢字が3文字以上あるのに、ひらがな・カタカナが1文字も無い返事は日本語ではないとみなし、作り直す
// （「了解。」「8000歳！」のような短い返事まで作り直さないよう、漢字の数に下限を付ける）
const HAN = /\p{Script=Han}/gu;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const looksNotJapanese = (text) => (text.match(HAN) ?? []).length >= 3 && !KANA.test(text);

/** 送れない理由。送れる返事なら null */
const unusableReason = (text) => {
    if (!text) return '空';
    if (LEAKED_THINKING.test(text)) return '考えた過程のまま';
    if (looksNotJapanese(text)) return '日本語でない';
    return null;
};

/**
 * 1回問い合わせ、送れる返事でなければ1回だけ送り直す。
 * 思考の上限の案内文（「(Thinking Budget Exceeded)」など）だけが返ってきたときなど、
 * 案内文を取り除くと何も残らないことがあるため。それでも送れなければ空文字を返す
 */
const sendNonEmpty = async (messages, sampling, llmOptions = {}) => {
    const first = await llmClient.sendMessage(messages, { ...llmOptions, sampling });
    const reason = unusableReason(first);
    if (!reason) return first;
    console.warn(`[AI] 返事が${reason}だったので1回だけ送り直します`);
    // 評価のように乱数の種（seed）を固定していると同じ返事が返るので、送り直すときは種を変える
    const retrySampling = Number.isFinite(sampling.seed) ? { ...sampling, seed: sampling.seed + 1000 } : sampling;
    const second = await llmClient.sendMessage(messages, { ...llmOptions, sampling: retrySampling });
    return unusableReason(second) ? '' : second;
};

/**
 * @param {{
 *   character: object, history?: object[], content: string, memories?: object[], recentMessages?: string[],
 *   extraSampling?: object, llmOptions?: object,
 * }} params
 *        recentMessages: ほかの人の直近の発言（AI_CHAT_CHANNEL_CONTEXT=true のときだけ aiChat が渡す）
 *        llmOptions: llmClient.sendMessage にそのまま渡す設定（本番の会話で待ち時間の上限を付ける。aiChat 参照）
 *        extraSampling: サンプリング設定に足す項目（評価で乱数の種 seed を固定するときなど）
 * @returns {Promise<{ reply: string }>} reply が空文字なら返事を作れなかった
 */
const generateReply = async ({
    character, history = [], content, memories = [], recentMessages = [], extraSampling = {}, llmOptions = {},
}) => {
    const messages = aiPrompt.buildMessages({ character, history, content, memories, recentMessages });
    const reply = await sendNonEmpty(messages, { ...aiPrompt.chatSampling(), ...extraSampling }, llmOptions);
    return { reply };
};

module.exports = { generateReply, unusableReason };
