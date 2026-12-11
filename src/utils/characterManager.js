const fs = require('fs');
const path = require('path');

// キャラ設定は characters/<キー>.json に置く（name・description・examples・avatar_url・st_png_path）。
// どのチャンネルでどのキャラが話すかは src/data/channel_map.json に書く
const CHARACTERS_DIR = path.join(__dirname, '..', '..', 'characters');
const CHANNEL_MAP_PATH = path.join(__dirname, '..', 'data', 'channel_map.json');

// channel_map.json の変更を見る間隔。ファイルの更新日時を見るだけなので軽い
const WATCH_INTERVAL_MS = 2000;

/**
 * channel_map.json を読む。{ "<チャンネルID>": { "character": "<キャラのキー>" } } の形
 * @returns {Record<string, { character: string }> | null} 読めなかったら null
 */
const readChannelMap = () => {
    try {
        return JSON.parse(fs.readFileSync(CHANNEL_MAP_PATH, 'utf8'));
    } catch (err) {
        if (err.code !== 'ENOENT') console.warn(`[CharacterManager] channel_map.json が読めません: ${err.message}`);
        return null;
    }
};

let channelMap = readChannelMap() ?? {};

// channel_map.json を書き換えたら読み直す（再起動しなくてよい）。
// 保存の途中で JSON が壊れて見えるときは、前の対応表を使い続ける
fs.watchFile(CHANNEL_MAP_PATH, { interval: WATCH_INTERVAL_MS }, (curr, prev) => {
    if (curr.mtimeMs === prev.mtimeMs) return;
    const next = readChannelMap();
    if (!next) return;
    channelMap = next;
    console.log(`[CharacterManager] channel_map.json を読み直しました（${Object.keys(channelMap).length}チャンネル）`);
}).unref(); // 変更の見張りだけが残っても、プロセスが終われるようにする（評価スクリプトなど）

/**
 * キャラの Webhook の URL。.env の WEBHOOK_<キーの大文字>（kaguya なら WEBHOOK_KAGUYA）に書く。
 * 書いていなければ null（Bot 本体の名前とアイコンで返す）
 */
const webhookUrlOf = (key) => process.env[`WEBHOOK_${key.toUpperCase()}`] || null;

/**
 * キャラ設定を読み込む。読むたびにファイルから取るので、書き換え（!importchar など）は再起動なしで効く
 * @param {string} key ファイル名（拡張子なし）
 * @returns {{ name: string, description: string, examples?: { input: string, response: string }[], avatar_url?: string,
 *             characterKey: string, webhookUrl: string | null } | null}
 */
const getCharacterByKey = (key) => {
    try {
        const data = JSON.parse(fs.readFileSync(path.join(CHARACTERS_DIR, `${key}.json`), 'utf8'));
        return { ...data, characterKey: key, webhookUrl: webhookUrlOf(key) };
    } catch {
        console.warn(`[CharacterManager] characters/${key}.json が読み込めません`);
        return null;
    }
};

/** チャンネルで話すキャラ。対応表に無いチャンネルなら null */
const getCharacterForChannel = (channelId) => {
    const key = channelMap[channelId]?.character;
    return key ? getCharacterByKey(key) : null;
};

/** AI と会話するチャンネルか（channel_map.json に書いてあるか） */
const isAiChannel = (channelId) => Boolean(channelMap[channelId]?.character);

module.exports = { getCharacterByKey, getCharacterForChannel, isAiChannel, CHARACTERS_DIR };
