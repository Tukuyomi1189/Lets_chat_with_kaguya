const aiPrompt = require('./aiPrompt');
const aiReply = require('./aiReply');
const characterManager = require('./characterManager');
const multiHistory = require('./multiHistory');
const longTermMemory = require('./longTermMemory');
const requestQueue = require('./requestQueue');
const { sendViaWebhook } = require('./webhookClient');
const { splitForDiscord } = require('./textChunks');
const odekakeWebhook = require('../odekake/webhook');

/** 会話の履歴・長期記憶のキー。部屋によってはキャラと別に持つ（おでかけ相談の部屋のヤチヨ） */
const historyKeyOf = (character) => character.historyKey ?? character.characterKey;

const LTM_SEARCH_TOP_K = 3;

// AI_CHAT_CHANNEL_CONTEXT=true のときに渡す、ほかの人の直近の発言の数
const CHANNEL_CONTEXT_COUNT = 5;

// 会話の問い合わせの待ち時間。KoboldCpp が止まっている・固まっているときに、列が進まなくなるのを防ぐ。
//   timeoutMs   … 1回の応答を待つ上限（普段は数秒で返る）
//   readyWaitMs … 接続できなかったとき、起動・モデルの読み込みを待つ上限
const CHAT_LLM_OPTIONS = { timeoutMs: 3 * 60 * 1000, readyWaitMs: 45 * 1000 };

// 順番待ちの上限。1人が続けて送ると全員の返事が遅れるため
//   同じ人の発言は、返事を考えている間は1件だけ受け付ける（キャラが違っても KoboldCpp は1つなので同じ扱い）
//   全体では、待っている発言がこの数を超えたら断る
const MAX_WAITING = 5;
const waitingUsers = new Set();

/**
 * 記憶を消す依頼か。「忘れて」「全部忘れてね！」のように、それだけを送ったときに限る。
 * 「宿題を忘れてた」のように文中に出てくるだけで履歴と長期記憶を消さないようにする（消すと元に戻せない）
 */
const FORGET_RE = /^(全部|ぜんぶ|全て|すべて)?忘れて(ね|よ|よね|くれ|ください|下さい|ほしい|欲しい)?[ 　!！。.〜~ー]*$/;
const isForgetRequest = (content) => FORGET_RE.test(String(content ?? '').trim());

const replyQuietly = (message, content) => message.reply({
    content,
    allowedMentions: { repliedUser: false },
}).catch(() => null);

// 決まった文の返事（「忘れて」・順番待ち・エラーなど）は、キャラごとの口調に合わせる。
// キャラのキーが無ければ、キャラ色のない丁寧語にする（discord_bot_CPK の SYSTEM_LINES と同じ文面）
const SYSTEM_LINES = {
    kaguya: {
        forget: 'えーー！？全部忘れちゃうの！？まあしょうがないか〜！！また最初から仲良くしてよね！！',
        thinking: 'まだ前の返事を考えてるところ！！ちょっと待っててよね！！',
        busy: 'いまみんなとおしゃべりしてて手がいっぱいなの！！少ししてからもう一回話しかけてね！！',
        error: 'ちょっと今うまく考えられなかった！！もう一回話しかけてよね！！',
        empty: 'うーん、なんか言葉が出てこなかった！！もう一回！',
    },
    iroha: {
        forget: '……わかった、今までの話は忘れておくよ。また最初から話そう。',
        thinking: '前の返事をまだ考えてるから、少し待ってて。',
        busy: '今ちょっと立て込んでるんだ。少し時間をおいてから話しかけて。',
        error: 'ごめん、今うまく返事を考えられなかった。もう一度話しかけてくれる？',
        empty: '……うまく言葉が出てこなかった。もう一度送ってくれる？',
    },
    yachiyo: {
        forget: 'そっか、今までのことはいったんリセットするね。また最初からたくさんお話ししようね。',
        thinking: '今さっきのお返事を考えているところだよ。もう少しだけ待っててね。',
        busy: '今みんなとお話ししていて少し混み合ってるんだ。少ししてからまた話しかけてね。',
        error: 'ごめんね、今ちょっとうまく考えられなかったみたい。もう一度話しかけてくれるかな？',
        empty: 'うーん、言葉がうまくまとまらなかったみたい。もう一度送ってみてね。',
    },
    default: {
        forget: 'これまでの会話履歴をリセットしました。また最初から話しかけてください。',
        thinking: '前の返答を考えているところです。少し待ってから送ってください。',
        busy: 'ただいま順番待ちが混み合っています。少ししてからもう一度話しかけてください。',
        error: '返答の作成に失敗しました。もう一度話しかけてください。',
        empty: 'うまく返答を作成できませんでした。もう一度話しかけてください。',
    },
};

/** 決まった文の返事。withName なら末尾に「（キャラの名前）」を付ける（Bot 本体から送るので、どのキャラの返事か分かるように） */
const systemLine = (character, kind, withName = true) => {
    const text = (SYSTEM_LINES[character?.characterKey] ?? SYSTEM_LINES.default)[kind];
    return withName && character?.name ? `${text}（${character.name}）` : text;
};

const handleAiChat = async (message, content) => {
    const userId = message.author.id;

    // チャンネルで話すキャラ（src/data/channel_map.json。おでかけ相談の部屋ならヤチヨ）
    const character = characterManager.getCharacterForChannel(message.channelId);
    if (!character) return;

    // 「忘れて」で、このキャラとの直近の履歴と長期記憶をまとめて消す（ほかのキャラとの記憶は残る）
    if (isForgetRequest(content)) {
        multiHistory.clearHistory(userId, historyKeyOf(character));
        await replyQuietly(message, systemLine(character, 'forget'));
        return;
    }

    if (waitingUsers.has(userId)) {
        await replyQuietly(message, systemLine(character, 'thinking'));
        return;
    }
    if (requestQueue.pending >= MAX_WAITING) {
        await replyQuietly(message, systemLine(character, 'busy'));
        return;
    }
    waitingUsers.add(userId);
    try {
        await respond(message, content, character);
    } finally {
        waitingUsers.delete(userId);
    }
};

/** ほかの人の直近の発言（「名前: 発言」の形。古い順）。Bot と Webhook の発言は除く */
const fetchRecentMessages = async (message) => {
    const fetched = await message.channel.messages.fetch({ limit: CHANNEL_CONTEXT_COUNT + 1 }).catch(() => null);
    if (!fetched) return [];
    return [...fetched.values()]
        .filter((m) => m.id !== message.id && !m.author.bot)
        .slice(0, CHANNEL_CONTEXT_COUNT)
        .reverse()
        .map((m) => `${m.author.username}: ${m.content}`);
};

/** Bot として送る。1通目だけ返信の形にし、続きはチャンネルに送る */
const sendAsBot = async (message, parts) => {
    for (const [i, part] of parts.entries()) {
        if (i === 0) await replyQuietly(message, part);
        else await message.channel.send({ content: part, allowedMentions: { parse: [] } }).catch(() => null);
    }
};

/**
 * 返事を送る。Webhook（.env の WEBHOOK_<キー>）があればキャラの名前とアイコンで、無ければ Bot として送る。
 * おでかけ相談の部屋は、その部屋の Webhook を Bot が用意する（odekake/webhook.js）。
 * Webhook で送れなかったとき（URL の書き間違い、Webhook が消されたなど）も Bot として送る
 */
const sendReply = async (message, character, parts) => {
    const webhookUrl = character.webhookUrl
        ?? (character.autoWebhook ? await odekakeWebhook.getWebhookUrl(message.channel) : null);
    if (webhookUrl) {
        try {
            for (const part of parts) {
                await sendViaWebhook(webhookUrl, part, character.name, character.avatar_url);
            }
            return;
        } catch (err) {
            console.error(`[AI] Webhook で送れなかったので Bot として返します（${character.characterKey}）: ${err.message}`);
        }
    }
    await sendAsBot(message, parts);
};

/** 返事を作って送り、履歴に残す（順番待ちの確認が済んだあとの本体） */
const respond = async (message, content, character) => {
    const userId = message.author.id;

    await message.channel.sendTyping().catch(() => null);
    // 順番待ちの間も「入力中…」を出し続ける（8秒ごとに送り直す）
    const typingInterval = requestQueue.busy
        ? setInterval(() => message.channel.sendTyping().catch(() => null), 8000)
        : null;

    let response;
    try {
        response = await requestQueue.enqueue(async () => {
            // ほかの人の直近の発言は、話題が混ざるので既定では渡さない（AI_CHAT_CHANNEL_CONTEXT=true で渡す）
            const recentMessages = aiPrompt.channelContextEnabled() ? await fetchRecentMessages(message) : [];
            // 履歴と長期記憶は「利用者×キャラ」ごと。かぐやに話したことを彩葉は知らない
            const memories = longTermMemory.search(userId, historyKeyOf(character), content, LTM_SEARCH_TOP_K);
            const history = multiHistory.getHistory(userId, historyKeyOf(character));
            // おでかけ相談の部屋: 直前に調べたことをプロンプトに足し、「他の候補は？」のような
            // はっきりした続けての質問は、AI の判断を待たずに道具を呼ぶ（odekake/chatTool.js）
            const status = character.roomStatus?.(userId) ?? '';
            const speaker = status ? { ...character, roomPrompt: [character.roomPrompt, status].filter(Boolean).join('\n\n') } : character;
            const forcedTool = character.planFollowUp?.(userId, content) ?? null;
            if (forcedTool) console.log(`[AI] 続けての質問なので先に調べます: ${forcedTool.name} ${JSON.stringify(forcedTool.arguments)}`);
            const { reply } = await aiReply.generateReply({
                character: speaker, history, content, memories, recentMessages, userId, llmOptions: CHAT_LLM_OPTIONS, forcedTool,
            });
            if (reply) character.noteReply?.(userId, reply);
            return reply;
        });
    } catch (err) {
        console.error('[AI] LLMクライアントエラー:', err);
        await replyQuietly(message, systemLine(character, 'error', false));
        return;
    } finally {
        clearInterval(typingInterval);
    }

    // 送り直しても空だったとき。空の返事は履歴に残さない
    if (!response) {
        await replyQuietly(message, systemLine(character, 'empty', false));
        return;
    }

    // Discord の1通は 2,000文字まで。超える返事は分けて送る
    await sendReply(message, character, splitForDiscord(response));

    // 直近の範囲から溢れたぶんは addExchange が長期記憶へ引き継ぐ
    multiHistory.addExchange(userId, historyKeyOf(character), content, response);
};

module.exports = { handleAiChat, isForgetRequest, MAX_WAITING };
