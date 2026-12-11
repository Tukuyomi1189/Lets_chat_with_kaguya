const aiExamples = require('./aiExamples');
const aiTools = require('./aiTools');

/**
 * AI会話のシステムプロンプトと、繰り返しを抑えるサンプリング設定を組み立てる。
 *
 * 同じ言い回しが続く原因は、モデルが文脈にある「自分の過去の返事」と
 * 「キャラ設定の決め台詞」を手本にして真似を重ねることにある。そこで
 *   - 全キャラ共通の「会話の進め方」を足す
 *   - 返答例は、会話のターンとして履歴の前に置く（AI_CHAT_EXAMPLES_AS_TURNS=false でシステムプロンプトの文章に戻す）
 *   - 長期記憶は利用者の発言だけを渡す（過去の返事の文面を手本にさせない）
 *   - 直近の文脈にある語句の連続をサンプリングで避けさせる
 * 最後に、AI が呼べる道具（ツール）の案内を付ける（aiTools.js）
 */

const CONVERSATION_RULES = [
    '【会話の進め方】',
    '- まず相手の今の発言の中身に具体的に反応する。話題と関係のない決め台詞や自己紹介を足さない',
    '- 会話履歴にある自分の返事とは、書き出し・語尾・言い回しを変える。同じ締めの言葉を続けて使わない',
    '- 挨拶や決め台詞は、相手が挨拶したときなど合う場面でだけ使う。毎回は言わない',
    '- 相手の言葉をそのまま繰り返さない。自分や相手の名前を何度も呼ばない',
    '- 1〜3文で返す。毎回質問で終えない',
].join('\n');

// 返答例を会話のターンとして渡すときに添える注意。ターンにすると、モデルが例の内容を
// 「さっき話したこと」として扱うことがある（眠れないと言っていない相手に「眠れた？」と聞くなど）ため
const EXAMPLE_TURNS_NOTE = '【見本について】\n'
    + 'このあとの最初の数往復は、口調を示すための見本で、この相手との実際の会話ではない。'
    + '見本の内容を、前に話したこととして扱わない。見本の文面をそのまま使い回さない。';

/** 返答例を会話のターンとして渡すか（既定は渡す） */
const examplesAsTurns = () => process.env.AI_CHAT_EXAMPLES_AS_TURNS !== 'false';

/** 長期記憶の注入。利用者が話した内容だけを渡す */
const buildMemoryNote = (memories) => {
    const lines = [...new Set((memories ?? []).map((e) => String(e.userContent ?? '').trim()).filter(Boolean))];
    if (lines.length === 0) return '';
    return '\n\n【この相手が以前に話したこと（内容の参考。関係があるときだけ触れる）】\n'
        + lines.map((line) => `- ${line}`).join('\n');
};

/** ほかの人の直近の発言を渡すか（既定は渡さない。別の人との話題が混ざるため） */
const channelContextEnabled = () => process.env.AI_CHAT_CHANNEL_CONTEXT === 'true';

/** ほかの人の直近の発言（AI_CHAT_CHANNEL_CONTEXT=true のときだけ渡される） */
const buildChannelNote = (recentMessages) => ((recentMessages ?? []).length > 0
    ? `\n\n【直近のチャンネル発言（参考）】\n${recentMessages.join('\n')}`
    : '');

/**
 * @param {{ character: object, memories?: object[], recentMessages?: string[], asTurns?: boolean }} params
 *        recentMessages: ほかの人の直近の発言（「名前: 発言」の形）
 *        asTurns: 返答例を会話のターンとして渡すか。省略時は AI_CHAT_EXAMPLES_AS_TURNS に従う
 */
const buildSystemPrompt = ({ character, memories = [], recentMessages = [], asTurns = examplesAsTurns() }) => {
    const hasExampleTurns = asTurns && aiExamples.buildExampleMessages(character).length > 0;
    return character.description
        + (asTurns ? '' : aiExamples.buildExamplesSection(character))
        + buildMemoryNote(memories)
        + buildChannelNote(recentMessages)
        // 部屋ごとの決まり（おでかけ相談の部屋など）。キャラ設定と会話の決まりのあいだに置く
        + (character.roomPrompt ? `\n\n${character.roomPrompt}` : '')
        + `\n\n${CONVERSATION_RULES}`
        + (hasExampleTurns ? `\n\n${EXAMPLE_TURNS_NOTE}` : '')
        // ツールの案内は最後に置く（「ツールを使うときは形式だけを出力する」が会話の決まりより優先されるように）
        + aiTools.buildToolsPrompt(character.tools ?? []);
};

/**
 * モデルに渡すメッセージ列を組み立てる。本番（aiChat）と評価（scripts/chat-eval.js）が同じものを使う。
 * 並びは [system, ...返答例のターン, ...直近の履歴, 今回の発言]
 *
 * @param {{ character: object, history?: object[], content: string, memories?: object[], recentMessages?: string[] }} params
 */
const buildMessages = ({ character, history = [], content, memories = [], recentMessages = [] }) => {
    const asTurns = examplesAsTurns();
    return [
        { role: 'system', content: buildSystemPrompt({ character, memories, recentMessages, asTurns }) },
        ...(asTurns ? aiExamples.buildExampleMessages(character) : []),
        ...history,
        { role: 'user', content },
    ];
};

const numberFromEnv = (name, fallback) => {
    const raw = process.env[name];
    if (raw === undefined || raw === '') return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
};

/**
 * 会話用のサンプリング設定（KoboldCpp の項目名）。
 *   rep_pen        … 直近に出た語を少し出にくくする（1.0 で無効）
 *   dry_multiplier … 文脈にある語句の並びをそのまま続けることを避けさせる（DRY。0 で無効）
 *   dry_allowed_length … この長さ（トークン）までの一致は許す。名前や助詞の並びを巻き込まないよう長めにする
 *   dry_penalty_last_n … さかのぼる範囲（トークン）。会話履歴は入り、先頭のキャラ設定は入りにくい長さ
 *
 * @param {{ dry?: boolean }} [options] dry: false で DRY を外す。ツールの結果を読み上げる返事は、
 *        結果の中の名前や数字をそのまま写す必要があるため
 */
const chatSampling = ({ dry = true } = {}) => {
    const sampling = {};
    const repPen = numberFromEnv('AI_CHAT_REP_PEN', 1.05);
    if (repPen > 1) sampling.rep_pen = repPen;

    const topP = numberFromEnv('AI_CHAT_TOP_P', null);
    if (topP !== null && topP > 0 && topP <= 1) sampling.top_p = topP;

    const dryMultiplier = numberFromEnv('AI_CHAT_DRY_MULTIPLIER', 0.8);
    if (dry && dryMultiplier > 0) {
        sampling.dry_multiplier = dryMultiplier;
        sampling.dry_base = 1.75;
        sampling.dry_allowed_length = Math.max(1, Math.round(numberFromEnv('AI_CHAT_DRY_ALLOWED_LENGTH', 4)));
        sampling.dry_penalty_last_n = Math.max(1, Math.round(numberFromEnv('AI_CHAT_DRY_RANGE', 1024)));
    }
    return sampling;
};

module.exports = {
    buildSystemPrompt, buildMessages, buildMemoryNote, buildChannelNote, chatSampling, channelContextEnabled, examplesAsTurns,
    CONVERSATION_RULES, EXAMPLE_TURNS_NOTE,
};
