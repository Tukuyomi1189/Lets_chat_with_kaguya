const fs = require('fs');
const path = require('path');

const longTermMemory = require('./longTermMemory');

// 会話の履歴は histories/<ユーザーID>_<キャラ>.json に保存する（再起動しても続きから話せる）
const HISTORIES_DIR = path.join(__dirname, '..', '..', 'histories');
// 直近として毎回モデルに渡す往復数。多いと自分の過去の返事を手本にして同じ言い回しを重ねやすいので、
// 話の流れを追える分だけにする。これより前のやり取りは長期記憶から、関係のあるものだけを引く
const MAX_HISTORY = 6;

fs.mkdirSync(HISTORIES_DIR, { recursive: true });

const filePath = (userId, characterKey) =>
    path.join(HISTORIES_DIR, `${userId}_${characterKey}.json`);

/** 直近の履歴（最大 MAX_HISTORY 往復）を [{ role, content }, ...] で返す */
const getHistory = (userId, characterKey) => {
    try {
        const history = JSON.parse(fs.readFileSync(filePath(userId, characterKey), 'utf8')).history ?? [];
        return history.slice(-MAX_HISTORY * 2);
    } catch {
        return [];
    }
};

/** 1往復（利用者の発言と返事）を履歴に足す */
const addExchange = (userId, characterKey, userContent, assistantContent) => {
    const fp = filePath(userId, characterKey);
    let data;
    try { data = JSON.parse(fs.readFileSync(fp, 'utf8')); }
    catch { data = { history: [] }; }

    data.history.push(
        { role: 'user', content: userContent },
        { role: 'assistant', content: assistantContent },
    );

    // 直近の範囲から溢れたぶんだけを長期記憶へ引き継ぐ。
    // 両方に書くと直近のやり取りが二重に保存されるため、ここが唯一の書き込み経路になる
    if (data.history.length > MAX_HISTORY * 2) {
        const overflow = data.history.slice(0, data.history.length - MAX_HISTORY * 2);
        data.history = data.history.slice(-MAX_HISTORY * 2);
        for (let i = 0; i + 1 < overflow.length; i += 2) {
            longTermMemory.add(userId, characterKey, overflow[i].content, overflow[i + 1].content);
        }
    }
    data.updatedAt = new Date().toISOString();

    // 書き終わってから戻る（続けて発言されたとき、書き込みが終わる前の古い履歴を読まないように）。
    // 途中で落ちても壊れたファイルが残らないよう、別名で書いてから入れ替える
    try {
        const tmp = `${fp}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmp, fp);
    } catch (err) {
        console.error('[History] 書き込みエラー:', err);
    }
};

/** 直近の履歴と長期記憶の両方を消す（「忘れて」） */
const clearHistory = (userId, characterKey) => {
    const fp = filePath(userId, characterKey);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
    longTermMemory.clearMemory(userId, characterKey);
};

module.exports = { getHistory, addExchange, clearHistory, MAX_HISTORY };
