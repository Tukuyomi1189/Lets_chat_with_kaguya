const { getResponseForMessage } = require('../utils/replies');
const { handleAiChat, isAiChannel } = require('../utils/aiChat');

module.exports = (client) => {
    client.on('messageCreate', async (message) => {
        if (message.author.bot) return;

        const content = message.content.trim();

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
