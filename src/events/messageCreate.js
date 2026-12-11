const { getResponseForMessage } = require('../utils/replies');
const { handleAiChat } = require('../utils/aiChat');
const { isAiChannel } = require('../utils/characterManager');
const importchar = require('../commands/importchar');

// 「!」で始まる発言はコマンドとして扱う
const PREFIX = '!';
const COMMANDS = new Map([[importchar.name, importchar]]);

/** コマンドを実行する。コマンドとして扱ったら true */
const runCommand = async (message, content) => {
    const [name, ...args] = content.slice(PREFIX.length).trim().split(/\s+/);
    const command = COMMANDS.get(name?.toLowerCase());
    if (!command) return false;

    if (command.permission && !message.member?.permissions.has(command.permission)) {
        await message.reply({ content: 'このコマンドはサーバーの管理者だけが使えるよ！', allowedMentions: { repliedUser: false } })
            .catch(() => null);
        return true;
    }
    try {
        await command.execute(message, args);
    } catch (err) {
        console.error(`[Command] ${name} でエラー:`, err);
    }
    return true;
};

module.exports = (client) => {
    client.on('messageCreate', async (message) => {
        // Bot と Webhook の発言には反応しない（キャラの返事に別のキャラが答え続けないように）
        if (message.author.bot) return;

        const content = message.content.trim();

        if (content.startsWith(PREFIX) && await runCommand(message, content)) return;

        if (isAiChannel(message.channelId)) {
            await handleAiChat(message, content);
            return;
        }

        const directReply = getResponseForMessage(content);
        if (directReply) {
            message.reply({ content: directReply, allowedMentions: { parse: [] } }).catch(() => null);
        }
    });
};
