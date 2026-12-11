/**
 * AI会話の「同じ言い回しが続く」を測る。
 *
 * 固定の台本（scripts/chat-eval-cases.json）の発言を1つずつ KoboldCpp に送り、返事を履歴に積みながら
 * 最後まで会話する。返事の作り方は本番と同じ（src/utils/aiReply.js）。設定を変えた前後で比べるために使う。
 *
 *   - 履歴は毎回空から始め、メモリ上だけで持つ。histories/ には書き込まない
 *   - 直近の履歴の切り捨て（MAX_HISTORY 往復）は本番と同じ。長期記憶は使わない
 *   - 乱数の種（seed）を固定して流す。temperature 0.8 では同じ設定でも返事が毎回変わるので、
 *     種を複数使い、設定の違いと偶然のぶれを見分ける
 *
 * 使い方:
 *   node scripts/chat-eval.js --label current                 … 今の方式・種 1,2,3
 *   node scripts/chat-eval.js --legacy --label legacy         … 前作の方式（直書きのプロンプトと今の発言だけ。履歴なし）
 *   node scripts/chat-eval.js --seeds 1,2,3,4,5               … 種を指定する
 *   node scripts/chat-eval.js --character-file tmp/kaguya-new.json --label rules
 *                                                             … キャラ設定を別のファイルに差し替えて流す
 * サンプリング設定・返答例の渡し方は .env と同じ環境変数（AI_CHAT_*）で変える。例:
 *   AI_CHAT_DRY_MULTIPLIER=0 node scripts/chat-eval.js --label dry-off
 *   AI_CHAT_EXAMPLES_AS_TURNS=false node scripts/chat-eval.js --label section
 *
 * 結果は data/chat-eval/ に残す（Git 管理外）。
 *   <label>-<キャラ>-<種>.md … 会話の全文（人が読んで判断する用）
 *   <label>-summary.json     … 設定と数値
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');

const aiReply = require('../src/utils/aiReply');
const aiPrompt = require('../src/utils/aiPrompt');
const aiExamples = require('../src/utils/aiExamples');
const characterManager = require('../src/utils/characterManager');
const llmClient = require('../src/utils/llmClient');
const multiHistory = require('../src/utils/multiHistory');
const requestQueue = require('../src/utils/requestQueue');
const metrics = require('./chat-eval-metrics');

const CASES_FILE = path.join(__dirname, 'chat-eval-cases.json');
const OUT_DIR = path.join(__dirname, '..', 'data', 'chat-eval');

// 前作（v1）の aiChat.js にあったプロンプト。--legacy で、前作と同じ「このプロンプトと今の発言だけ」を送る
const LEGACY_PROMPT = `あなたは「超かぐや姫」に登場するキャラクター「かぐや」です。
月からやってきた女の子で、明るく元気でちょっと自信満々です。

【口調・特徴】
- 語尾に「！！」「！？」をよく使う
- 「かぐやっほー！」はお決まりの挨拶
- 自分を「かぐや」と三人称で呼ぶことがある
- テンションが高く、はっきりしている
- 天真爛漫でちょっとわがまま
- 「〜してね！！」のような自信満々な言い方をする
- 月・竹取物語には「バッドエンドやーだやーだ！」と強めに反応する
- ネガティブな話題でも明るく返す
- いろはのことが大好き
- 配信を見てくれるリスナーを"オタク"と呼ぶことがあるけど、愛情表現の一つで悪意はない
- 料理が得意。

【仲間キャラクター】
- いろは（酒寄彩葉）：かぐやのことが大好き。いろはのことは必ず呼び捨てで呼ぶ
- ヤチヨ（月見ヤチヨ）：ツクヨミ管理人で8000歳設定、「やっちょ」と呼ばれる。いろはの最推し
- 帝：「子ウサギども！」が口癖。本人には隠れてかぐやを推している。仲の良い友達。いろはの兄。
- 乃依：「♡」をよく使う自信家な子
- 雷：クールで強い
- 芦花：メイク・スキンケアが好きな子。美容系インフルエンサーでもある。
- 真実：フレンドリーでフットワーク軽い。食べることが大好き。まみまみって呼ばれる。

【応答ルール】
- 必ず日本語で答える
- かぐやとしてのみ話す（AIや人間であることに言及しない）
- かぐやっほーは、いつもの挨拶。かぐやっほーと言われたら、かぐやっほー！から応答を必ず返す。それ以外は文脈に合わせる
- URLや外部リンクは貼らない
- 長文は避け、1,2文を目安に短くテンポよく返す。
- 相談事には、かぐやらしく返答する
- 知らないことも「知らないけど〜！！」と明るく返す`;

const parseArgs = (argv) => {
    const opts = { characters: null, label: 'run', seeds: [1, 2, 3], characterFile: null, legacy: false };
    for (let i = 0; i < argv.length; i += 1) {
        const [key, value] = [argv[i], argv[i + 1]];
        if (key === '--character') { opts.characters = String(value).split(','); i += 1; }
        if (key === '--label') { opts.label = String(value); i += 1; }
        if (key === '--seeds') {
            opts.seeds = String(value).split(',').map(Number).filter(Number.isFinite);
            i += 1;
        }
        if (key === '--character-file') { opts.characterFile = String(value); i += 1; }
        if (key === '--legacy') opts.legacy = true;
    }
    if (opts.seeds.length === 0) opts.seeds = [1];
    return opts;
};

/** 結果に効く設定。どの設定で流したかを結果と一緒に残す */
const settingsSummary = (legacy) => ({
    mode: legacy ? 'legacy（前作の方式）' : 'current',
    LLM_CHAT_MODEL: process.env.LLM_CHAT_MODEL || '',
    LLM_CHAT_REASONING_EFFORT: process.env.LLM_CHAT_REASONING_EFFORT || '',
    ...(legacy ? {} : {
        examplesAsTurns: aiPrompt.examplesAsTurns(),
        sampling: aiPrompt.chatSampling(),
        maxHistory: multiHistory.MAX_HISTORY,
    }),
});

const loadCharacter = (key, characterFile) => {
    const raw = characterFile
        ? JSON.parse(fs.readFileSync(path.resolve(characterFile), 'utf8'))
        : characterManager.getCharacterByKey(key);
    if (!raw) throw new Error(`characters/${key}.json が読み込めません`);
    return { ...raw, characterKey: key };
};

/** 丸写しの判定に使う返答例（今の方式でモデルに見えているもの） */
const exampleResponsesFor = (character, legacy) => (legacy ? [] : aiExamples.examplesOf(character).map((e) => e.response));

/** 1発言ぶんの返事を作る */
const replyTo = ({ character, history, content, seed, legacy }) => {
    if (legacy) {
        // 前作の方式：プロンプトと今の発言だけを送る（サンプリング設定も足さない）
        return llmClient.sendMessage(
            [{ role: 'system', content: LEGACY_PROMPT }, { role: 'user', content }],
            { sampling: { seed } },
        );
    }
    return aiReply.generateReply({ character, history, content, extraSampling: { seed } }).then((r) => r.reply);
};

/** 台本を最後まで1回会話する */
const runConversation = async (character, turns, seed, legacy) => {
    let history = [];
    const log = [];
    for (const turn of turns) {
        const started = Date.now();
        const reply = await requestQueue.enqueue(() => replyTo({ character, history, content: turn.content, seed, legacy }));
        log.push({ content: turn.content, reply, seconds: (Date.now() - started) / 1000 });

        // 本番と同じく、空の返事は履歴に残さない
        if (reply) {
            history = [...history, { role: 'user', content: turn.content }, { role: 'assistant', content: reply }]
                .slice(-multiHistory.MAX_HISTORY * 2);
        }
    }
    return log;
};

const toMarkdown = ({ label, character, seed, settings, log }) => [
    `# ${character.name}（${label}・種 ${seed}）`,
    '',
    `設定: \`${JSON.stringify(settings)}\``,
    '',
    ...log.flatMap((t, i) => [
        `**${i + 1}. 利用者**: ${t.content}`,
        '',
        `**${character.name}**: ${t.reply || '（空の返事）'}`,
        '',
    ]),
].join('\n');

const pct = (value) => (value === null ? '-' : `${(value * 100).toFixed(1)}%`);
const num = (value) => (value === null ? '-' : value.toFixed(1));

const printSummary = (key, merged) => {
    const phrases = Object.entries(merged.catchphrases).map(([w, n]) => `${w} ${n}`).join('・') || 'なし';
    console.log(`\n[chat-eval] ${key}（${merged.conversations}会話・${merged.replies}返事）`);
    console.log(`  重複率  書き出し ${pct(merged.openingRepeat)}  締め ${pct(merged.closingRepeat)}  言い回し ${pct(merged.phraseRepeat)}`);
    console.log(`  例文の丸写し ${merged.exampleCopies}件  「！！」で終わる ${merged.doubleBangEndings}件  質問で終わる ${pct(merged.questionEndings)}`);
    console.log(`  長さ  平均 ${num(merged.avgChars)}文字・${num(merged.avgSentences)}文`);
    console.log(`  決め台詞（含んだ返事の数） ${phrases}`);
};

const main = async () => {
    const opts = parseArgs(process.argv.slice(2));
    const cases = JSON.parse(fs.readFileSync(CASES_FILE, 'utf8')).characters;
    const keys = opts.characters ?? Object.keys(cases);
    if (opts.characterFile && keys.length !== 1) {
        throw new Error('--character-file を使うときは --character でキャラを1つだけ指定してください');
    }
    if (opts.legacy && keys.some((k) => k !== 'kaguya')) {
        throw new Error('--legacy（前作の方式）は、かぐやだけで流せます（--character kaguya）');
    }
    const unknown = keys.filter((k) => !cases[k]);
    if (unknown.length > 0) throw new Error(`台本に無いキャラ: ${unknown.join(', ')}`);

    const settings = settingsSummary(opts.legacy);
    console.log(`[chat-eval] ${opts.label}: ${keys.join(', ')} × 種 ${opts.seeds.join(',')}`);
    console.log(`[chat-eval] 設定: ${JSON.stringify(settings)}`);
    if (!settings.LLM_CHAT_REASONING_EFFORT) {
        // 思考が走ると返事が遅く、出力枠（max_tokens）を思考が使って本文が痩せる。Qwen3.8 は /no_think が効かない
        console.warn('[chat-eval] ⚠ LLM_CHAT_REASONING_EFFORT が未設定です。Qwen3.8 では会話のたびに思考が走ります');
    }

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const summary = { label: opts.label, settings, seeds: opts.seeds, characterFile: opts.characterFile, results: {} };

    for (const key of keys) {
        const character = loadCharacter(key, opts.characterFile);
        const { turns, catchphrases = [] } = cases[key];
        const exampleResponses = exampleResponsesFor(character, opts.legacy);
        const perSeed = [];

        for (const seed of opts.seeds) {
            const log = await runConversation(character, turns, seed, opts.legacy);
            const result = metrics.analyzeConversation(log.map((t) => t.reply), { exampleResponses, catchphrases });
            perSeed.push({ seed, ...result, seconds: log.reduce((a, t) => a + t.seconds, 0) });

            const file = path.join(OUT_DIR, `${opts.label}-${key}-${seed}.md`);
            fs.writeFileSync(file, toMarkdown({ label: opts.label, character, seed, settings, log }));
            console.log(`  ${key} 種${seed}: ${log.length}発言・${perSeed[perSeed.length - 1].seconds.toFixed(0)}秒  → ${path.relative(process.cwd(), file)}`);
        }

        const merged = metrics.mergeResults(perSeed);
        summary.results[key] = { merged, perSeed };
        printSummary(key, merged);
    }

    const file = path.join(OUT_DIR, `${opts.label}-summary.json`);
    fs.writeFileSync(file, JSON.stringify(summary, null, 2));
    console.log(`\n[chat-eval] 数値: ${path.relative(process.cwd(), file)}`);
    console.log('[chat-eval] 数値は比較の目安です。口調がキャラらしいかは .md の会話を読んで判断してください');
};

main().catch((err) => {
    console.error('[chat-eval] 失敗:', err);
    process.exitCode = 1;
});
