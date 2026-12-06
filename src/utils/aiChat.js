const fs = require('fs');
const path = require('path');
const llmClient = require('./llmClient');

const AI_CHANNELS_PATH = path.join(__dirname, '..', 'data', 'ai_channels.json');

const loadAiChannels = () => {
    try {
        return JSON.parse(fs.readFileSync(AI_CHANNELS_PATH, 'utf8'));
    } catch {
        return [];
    }
};

const KAGUYA_PROMPT = `あなたは「超かぐや姫」に登場するキャラクター「かぐや」です。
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

// ai_channels.json に登録されたチャンネルかどうか
const isAiChannel = (channelId) => loadAiChannels().includes(channelId);

// 固定応答に該当しなかったメッセージをLLMに渡し、かぐやとして返答させる
// キャラ切り替え・会話履歴・Webhook送信・レート制限は持たない最小構成
const handleAiChat = async (message, content) => {
    if (!isAiChannel(message.channelId)) return false;

    await message.channel.sendTyping().catch(() => null);

    let response;
    try {
        response = await llmClient.sendMessage([
            { role: 'system', content: KAGUYA_PROMPT },
            { role: 'user', content },
        ]);
    } catch (err) {
        console.error('[AI] LLMクライアントエラー:', err);
        await message.reply({
            content: 'ちょっと今うまく考えられなかった！！もう一回話しかけてよね！！',
            allowedMentions: { parse: [] },
        }).catch(() => null);
        return true;
    }

    if (!response) {
        await message.reply({
            content: 'うーん、なんか言葉が出てこなかった！！もう一回！',
            allowedMentions: { parse: [] },
        }).catch(() => null);
        return true;
    }

    await message.reply({ content: response, allowedMentions: { parse: [] } }).catch(() => null);
    return true;
};

module.exports = { handleAiChat, isAiChannel };
