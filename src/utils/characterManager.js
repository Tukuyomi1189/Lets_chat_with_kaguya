const fs = require('fs');
const path = require('path');

// キャラ設定は characters/<キー>.json に置く（name・description・examples）。
// 第3章ではかぐや1人だけを使う
const CHARACTERS_DIR = path.join(__dirname, '..', '..', 'characters');

/**
 * キャラ設定を読み込む。読むたびにファイルから取るので、書き換えは再起動なしで効く
 * @param {string} key ファイル名（拡張子なし）
 * @returns {{ name: string, description: string, examples?: { input: string, response: string }[], characterKey: string } | null}
 */
const getCharacterByKey = (key) => {
    try {
        const data = JSON.parse(fs.readFileSync(path.join(CHARACTERS_DIR, `${key}.json`), 'utf8'));
        return { ...data, characterKey: key };
    } catch {
        console.warn(`[CharacterManager] characters/${key}.json が読み込めません`);
        return null;
    }
};

module.exports = { getCharacterByKey };
