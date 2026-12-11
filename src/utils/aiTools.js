/**
 * 会話の AI が呼べる道具（ツール）。
 *
 * KoboldCpp の OpenAI 互換 API の Function Calling には頼らず、Qwen のチャットテンプレートと同じ
 *   <tool_call>{"name": "ツール名", "arguments": {...}}</tool_call>
 * の形で出力するようプロンプトで頼み、返事の文章から読み取る。バックエンドやモデルを替えても動く。
 * 道具は読み取りだけのものにする（何かを書き換える道具は足さない。AI が勝手に呼んでも困らないように）
 */

const TIME_ZONE = 'Asia/Tokyo';

// 全キャラが使える道具
const TOOLS = [
    {
        name: 'get_current_datetime',
        description: '現在の日付と時刻（日本時間）を取得する',
        execute: () => {
            const now = new Date();
            return {
                date: now.toLocaleDateString('ja-JP', { timeZone: TIME_ZONE, year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }),
                time: now.toLocaleTimeString('ja-JP', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit' }),
            };
        },
    },
];

/**
 * システムプロンプトの最後に付ける、道具の案内
 * @param {object[]} [extraTools] 部屋ごとに足す道具（おでかけ相談の部屋の suggest_outing など）。
 *        arguments を持つ道具は、引数の形も案内する
 */
const buildToolsPrompt = (extraTools = []) => {
    const list = [...TOOLS, ...extraTools]
        .map((t) => `- ${t.name}: ${t.description}${t.arguments ? `\n  arguments: ${t.arguments}` : ''}`)
        .join('\n');
    return '\n\n【使えるツール】\n'
        + '必要な時だけ、以下のツールで正確な情報を調べてから答えられます。\n'
        + 'ツールを使う場合は、他の文章を一切書かずに次の形式だけを出力してください。\n'
        + '<tool_call>{"name": "ツール名", "arguments": {}}</tool_call>\n'
        + `ツール一覧:\n${list}\n`
        + 'ツールが不要な質問には、今まで通り自然に会話で答えてください。';
};

const TOOL_CALL_RE = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/;

/**
 * 返事から道具の呼び出しを読み取る
 * @returns {{ name: string, arguments: object } | null} 呼び出しでなければ null
 */
const parseToolCall = (text) => {
    const match = String(text ?? '').match(TOOL_CALL_RE);
    if (!match) return null;
    try {
        const parsed = JSON.parse(match[1]);
        if (!parsed?.name || typeof parsed.name !== 'string') return null;
        return { name: parsed.name, arguments: parsed.arguments ?? {} };
    } catch {
        return null;
    }
};

/**
 * 道具を実行する。失敗しても例外は投げず、{ error } を返す（AI にそのまま伝える）
 * @param {{ userId?: string }} ctx
 * @param {object[]} [extraTools] buildToolsPrompt に渡したものと同じ
 * @returns {Promise<object>}
 */
const runTool = async (name, args, ctx, extraTools = []) => {
    const tool = [...TOOLS, ...extraTools].find((t) => t.name === name);
    if (!tool) return { error: `不明なツール: ${name}` };
    try {
        return await tool.execute(args, ctx);
    } catch (err) {
        return { error: err.message };
    }
};

// 道具の結果を渡したあとの返事でも、AI がまた <tool_call> を出すことがある（1ターンに呼べるのは1回まで）。
// 生のタグを Discord に送らないよう取り除く（何も残らなければ呼び出し元が空の返事として扱う）
const stripToolCall = (text) => String(text ?? '').replace(TOOL_CALL_RE, '').trim();

module.exports = { TOOLS, buildToolsPrompt, parseToolCall, runTool, stripToolCall };
