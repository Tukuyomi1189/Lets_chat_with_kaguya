const llmClient = require('./llmClient');
const aiPrompt = require('./aiPrompt');
const aiTools = require('./aiTools');

/**
 * AI会話の返事を1つ作る（道具の呼び出しを含む）。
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
 * 返事を作る。AI が道具（ツール）を呼んだときは、2回問い合わせる:
 *   1回目 … AI が <tool_call>{...}</tool_call> を出す → 道具を実行する
 *   2回目 … 道具の結果を渡して、その結果をもとに答えてもらう
 * 1ターンに呼べる道具は1回まで（2回目でまた呼ぼうとしたら、そのタグは取り除く）
 *
 * @param {{
 *   character: object, history?: object[], content: string, memories?: object[], recentMessages?: string[],
 *   userId?: string, extraSampling?: object, llmOptions?: object, forcedTool?: { name: string, arguments: object },
 * }} params
 *        recentMessages: ほかの人の直近の発言（AI_CHAT_CHANNEL_CONTEXT=true のときだけ aiChat が渡す）
 *        userId: 道具に渡す（おでかけ相談の道具は、人ごとに前回の条件を覚えている）
 *        forcedTool: AI の判断を待たずに呼ぶ道具（おでかけ相談の部屋の「他の候補は？」など）。
 *          AI がその呼び出しを出したものとして扱い、1回目の問い合わせを省く
 *        llmOptions: llmClient.sendMessage にそのまま渡す設定（本番の会話で待ち時間の上限を付ける。aiChat 参照）
 *        extraSampling: サンプリング設定に足す項目（評価で乱数の種 seed を固定するときなど）
 * @returns {Promise<{ reply: string, toolName: string | null }>} reply が空文字なら返事を作れなかった
 */
const generateReply = async ({
    character, history = [], content, memories = [], recentMessages = [], userId, extraSampling = {}, llmOptions = {},
    forcedTool = null,
}) => {
    const messages = aiPrompt.buildMessages({ character, history, content, memories, recentMessages });

    const firstReply = forcedTool
        ? `<tool_call>${JSON.stringify({ name: forcedTool.name, arguments: forcedTool.arguments ?? {} })}</tool_call>`
        : await sendNonEmpty(messages, { ...aiPrompt.chatSampling(), ...extraSampling }, llmOptions);
    const toolCall = aiTools.parseToolCall(firstReply);
    if (!toolCall) return { reply: firstReply, toolName: null };

    const result = await aiTools.runTool(toolCall.name, toolCall.arguments, { userId }, character.tools ?? []);
    // どの道具をどんな引数で呼んだか（返事がおかしいときに、AI の渡し方か道具の結果かを切り分けるため）
    const found = result?.見つかった数 ?? result?.候補?.length;
    console.log(`[AI] ツール ${toolCall.name}${forcedTool ? '（先に決めた）' : ''} ${JSON.stringify(toolCall.arguments ?? {})}${found !== undefined ? ` → ${found}件` : ''}`);
    const followUpMessages = [
        ...messages,
        { role: 'assistant', content: firstReply },
        {
            role: 'user',
            content: `[ツール実行結果: ${toolCall.name}]\n${JSON.stringify(result)}\n\n`
                +'この結果を踏まえて、さっきの質問に自然な日本語で答えてね。ツール名やJSON形式のことには触れないでね。',
        },
    ];
    // 道具の結果にある名前や数字をそのまま伝えられるよう、語句の連続を避ける設定（DRY）は外す
    const secondReply = await sendNonEmpty(followUpMessages, { ...aiPrompt.chatSampling({ dry: false }), ...extraSampling }, llmOptions);
    return { reply: aiTools.stripToolCall(secondReply), toolName: toolCall.name };
};

module.exports = { generateReply, unusableReason };
