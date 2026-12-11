const fs = require('fs');
const path = require('path');

const aiReply = require('./aiReply');
const characterManager = require('./characterManager');
const multiHistory = require('./multiHistory');
const longTermMemory = require('./longTermMemory');
const requestQueue = require('./requestQueue');
const { splitForDiscord } = require('./textChunks');

const AI_CHANNELS_PATH = path.join(__dirname, '..', 'data', 'ai_channels.json');

// 第3章では、AIチャンネルではいつもかぐやが答える
const CHARACTER_KEY = 'kaguya';

const LTM_SEARCH_TOP_K = 3;

// 会話の問い合わせの待ち時間。KoboldCpp が止まっている・固まっているときに、列が進まなくなるのを防ぐ。
//   timeoutMs   … 1回の応答を待つ上限（普段は数秒で返る）
//   readyWaitMs … 接続できなかったとき、起動・モデルの読み込みを待つ上限
const CHAT_LLM_OPTIONS = { timeoutMs: 3 * 60 * 1000, readyWaitMs: 45 * 1000 };

// 順番待ちの上限。1人が続けて送ると全員の返事が遅れるため
//   同じ人の発言は、返事を考えている間は1件だけ受け付ける
//   全体では、待っている発言がこの数を超えたら断る
const MAX_WAITING = 5;
const waitingUsers = new Set();

const loadAiChannels = () => {
    try {
        return JSON.parse(fs.readFileSync(AI_CHANNELS_PATH, 'utf8'));
    } catch {
        return [];
    }
};

// ai_channels.json に登録されたチャンネルかどうか
const isAiChannel = (channelId) => loadAiChannels().includes(channelId);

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

const handleAiChat = async (message, content) => {
    const userId = message.author.id;
    const character = characterManager.getCharacterByKey(CHARACTER_KEY);
    if (!character) return;

    // 「忘れて」で、このキャラとの直近の履歴と長期記憶をまとめて消す
    if (isForgetRequest(content)) {
        multiHistory.clearHistory(userId, character.characterKey);
        await replyQuietly(message, `えーー！？全部忘れちゃうの！？まあしょうがないか〜！！また最初から仲良くしてよね！！（${character.name}）`);
        return;
    }

    if (waitingUsers.has(userId)) {
        await replyQuietly(message, `まだ前の返事を考えてるところ！！ちょっと待っててよね！！（${character.name}）`);
        return;
    }
    if (requestQueue.pending >= MAX_WAITING) {
        await replyQuietly(message, `いまみんなとおしゃべりしてて手がいっぱいなの！！少ししてからもう一回話しかけてね！！（${character.name}）`);
        return;
    }
    waitingUsers.add(userId);
    try {
        await respond(message, content, character);
    } finally {
        waitingUsers.delete(userId);
    }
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
            // 直近の範囲から溢れた、もっと過去の関連するやり取りを検索
            const memories = longTermMemory.search(userId, character.characterKey, content, LTM_SEARCH_TOP_K);
            const history = multiHistory.getHistory(userId, character.characterKey);
            const { reply } = await aiReply.generateReply({
                character, history, content, memories, llmOptions: CHAT_LLM_OPTIONS,
            });
            return reply;
        });
    } catch (err) {
        console.error('[AI] LLMクライアントエラー:', err);
        await replyQuietly(message, 'ちょっと今うまく考えられなかった！！もう一回話しかけてよね！！');
        return;
    } finally {
        clearInterval(typingInterval);
    }

    // 送り直しても空だったとき。空の返事は履歴に残さない
    if (!response) {
        await replyQuietly(message, 'うーん、なんか言葉が出てこなかった！！もう一回！');
        return;
    }

    // Discord の1通は 2,000文字まで。超える返事は分けて送る。1通目だけ返信の形にし、続きはチャンネルに送る
    for (const [i, part] of splitForDiscord(response).entries()) {
        if (i === 0) await replyQuietly(message, part);
        else await message.channel.send({ content: part, allowedMentions: { parse: [] } }).catch(() => null);
    }

    // 直近の範囲から溢れたぶんは addExchange が長期記憶へ引き継ぐ
    multiHistory.addExchange(userId, character.characterKey, content, response);
};

module.exports = { handleAiChat, isAiChannel, isForgetRequest, MAX_WAITING };
