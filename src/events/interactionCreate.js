const { MessageFlags } = require('discord.js');
const ui = require('../odekake/ui');

/**
 * ボタン・選択メニューの操作。いまは、おでかけ相談（customId が「odk:」で始まるもの）だけ
 */
module.exports = (client) => {
    // 期限（15分）の切れた相談の結果の操作を止める
    ui.startSweeper(client);
    client.on('interactionCreate', async (interaction) => {
        try {
            await ui.handleInteraction(interaction);
        } catch (err) {
            console.error('[おでかけ相談] 操作の処理でエラー:', err);
            const reply = { content: 'おでかけ相談でエラーが起きちゃった。もう一度試してね。', flags: MessageFlags.Ephemeral };
            if (interaction.replied || interaction.deferred) await interaction.followUp(reply).catch(() => null);
            else await interaction.reply(reply).catch(() => null);
        }
    });
};
