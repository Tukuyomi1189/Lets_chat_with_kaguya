const fs = require('fs');
const path = require('path');
const { PermissionsBitField } = require('discord.js');
const { CHARACTERS_DIR } = require('../utils/characterManager');

/**
 * SillyTavern のキャラカード（PNG）から、キャラの名前と説明を取り出す。
 * カードの中身は PNG の tEXt チャンクに「chara」という名前で、Base64 にした JSON として入っている。
 * PNG は「長さ(4バイト)・種類(4バイト)・データ・CRC(4バイト)」のチャンクが並んだ形なので、先頭の8バイト（PNG の印）の後から順に読む
 * @returns {{ name: string, description: string } | null} カードが見つからなければ null
 */
const extractFromPng = (pngPath) => {
    const buf = fs.readFileSync(pngPath);
    let i = 8;
    while (i + 8 <= buf.length) {
        const len = buf.readUInt32BE(i);
        const type = buf.toString('ascii', i + 4, i + 8);
        if (type === 'tEXt') {
            const data = buf.toString('latin1', i + 8, i + 8 + len);
            const nullIdx = data.indexOf('\x00');
            if (data.slice(0, nullIdx) === 'chara') {
                const card = JSON.parse(Buffer.from(data.slice(nullIdx + 1), 'base64').toString('utf8'));
                return {
                    name: card.data?.name ?? card.name ?? '',
                    description: (card.data?.description ?? card.description ?? '').replace(/\r\n/g, '\n').trim(),
                };
            }
        }
        if (type === 'IEND') break;
        i += 12 + len;
    }
    return null;
};

const reply = (message, content) => message.reply({ content, allowedMentions: { repliedUser: false } }).catch(() => null);

/**
 * !importchar <キャラのキー>
 * characters/<キー>.json の st_png_path に書いたキャラカードを読み、description だけを書き換える。
 * name・examples・avatar_url・st_png_path はそのまま残る。キャラ設定は返事のたびに読むので、再起動しなくても次の返事から効く
 */
module.exports = {
    name: 'importchar',
    description: 'SillyTavern のキャラカードを取り込む。例: !importchar kaguya',
    // キャラ設定を書き換えるので、サーバーの管理者だけが使える
    permission: PermissionsBitField.Flags.Administrator,

    async execute(message, args) {
        const characterKey = args[0];
        if (!characterKey) {
            return reply(message, 'キャラのキーを指定してね！\n例: `!importchar kaguya`');
        }

        // キーはファイル名として使う。「../」などで characters/ の外を読み書きできないようにする
        if (path.basename(characterKey) !== characterKey || characterKey.includes('..')) {
            return reply(message, 'キャラのキーにフォルダの区切りは使えないよ！\n例: `!importchar kaguya`');
        }

        const charJsonPath = path.join(CHARACTERS_DIR, `${characterKey}.json`);
        if (!fs.existsSync(charJsonPath)) {
            return reply(message, `\`characters/${characterKey}.json\` が見つからなかったよ！先にファイルを作って、\`st_png_path\` を書いてね。`);
        }

        let charData;
        try {
            charData = JSON.parse(fs.readFileSync(charJsonPath, 'utf8'));
        } catch {
            return reply(message, `\`characters/${characterKey}.json\` の読み込みに失敗したよ。JSON が壊れていないか確認してね。`);
        }

        const pngPath = charData.st_png_path;
        if (!pngPath) {
            return reply(message, `\`characters/${characterKey}.json\` に \`st_png_path\`（キャラカードの PNG の場所）が書いてないよ！`);
        }
        if (!fs.existsSync(pngPath)) {
            return reply(message, `キャラカードの PNG が見つからなかったよ！\nパス: \`${pngPath}\``);
        }

        let card;
        try {
            card = extractFromPng(pngPath);
        } catch (err) {
            return reply(message, `読み込みに失敗したよ: ${err.message}`);
        }
        if (!card?.description) {
            return reply(message, 'PNG からキャラの説明を取り出せなかったよ。SillyTavern のキャラカードか確認してね。');
        }

        // description だけを書き換える（返答例 examples などは残す）
        charData.description = card.description;
        fs.writeFileSync(charJsonPath, `${JSON.stringify(charData, null, 2)}\n`, 'utf8');

        return reply(message, `✅ **${card.name}**（\`${characterKey}\`）のキャラカードを取り込んだよ！再起動しなくても次の返事から使われるよ。`);
    },

    extractFromPng,
};
