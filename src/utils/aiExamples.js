// 返答例（characters/<キー>.json の examples）を、モデルに渡す形に組み立てる

// 会話のターンとして渡すときの上限（往復数）。実際の直近の履歴（6往復）より多いと、
// 例のほうが手本として強く効いてしまう
const MAX_EXAMPLE_TURNS = 6;

const isUsable = (e) => Boolean(e?.input && e?.response);

/** そのキャラの返答例（入力が重複するものは先に出たほうを残す） */
const examplesOf = (character) => {
    const seen = new Set();
    return (Array.isArray(character?.examples) ? character.examples : []).filter((e) => {
        if (!isUsable(e) || seen.has(e.input)) return false;
        seen.add(e.input);
        return true;
    });
};

/**
 * 返答例をシステムプロンプトの文章として並べる（AI_CHAT_EXAMPLES_AS_TURNS=false のとき）
 * @param {{ name: string, examples?: { input: string, response: string }[] }} character
 */
const buildExamplesSection = (character) => {
    const examples = examplesOf(character);
    if (examples.length === 0) return '';
    const lines = examples.map((e) => `ユーザー: ${e.input}\n${character.name}: ${e.response}`);
    return '\n\n【返答の例（口調の参考。同じ文面をそのまま使い回さない）】\n' + lines.join('\n\n');
};

/**
 * 返答例を、会話のターン（user / assistant の組）として返す。
 * システムプロンプトの中の例文は「読む資料」として扱われやすく、口調の手本として効きにくいため。
 * 会話履歴には保存しない（毎回ここから組み立てる）
 *
 * @returns {{ role: 'user'|'assistant', content: string }[]}
 */
const buildExampleMessages = (character) => examplesOf(character)
    .slice(0, MAX_EXAMPLE_TURNS)
    .flatMap((e) => [
        { role: 'user', content: e.input },
        { role: 'assistant', content: e.response },
    ]);

module.exports = { examplesOf, buildExamplesSection, buildExampleMessages, MAX_EXAMPLE_TURNS };
