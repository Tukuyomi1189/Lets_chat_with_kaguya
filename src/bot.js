require('dotenv').config();
const { Client, GatewayIntentBits } = require('discord.js');

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
    ],
});

require('./events/messageCreate')(client);

client.once('ready', () => {
    console.log(`ログイン成功: ${client.user.tag}`);
});

client.login(process.env.BOT_TOKEN);
