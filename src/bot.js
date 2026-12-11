require('dotenv').config();
const { Client, GatewayIntentBits } = require('discord.js');
const { initOdekakePanel } = require('./odekake/panel');

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
    ],
});

require('./events/messageCreate')(client);
require('./events/interactionCreate')(client);

client.once('clientReady', async () => {
    console.log(`ログイン成功: ${client.user.tag}`);
    // おでかけ相談の部屋（.env の ODEKAKE_CHANNEL_ID）に「相談する」ボタンのパネルを置く
    await initOdekakePanel(client);
});

client.login(process.env.BOT_TOKEN);
