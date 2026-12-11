const { WebhookClient } = require('discord.js');

/**
 * Webhook を使って、キャラの名前とアイコンで送る。Bot は1体のままで、キャラごとに見た目を変えられる。
 *   name      … 送るたびに表示名を上書きする（Webhook を作ったときの名前より優先される）
 *   avatarURL … 空なら、Discord で Webhook を作ったときに設定したアイコンを使う
 * メンションは無効にする。返事の文に @everyone などが混じっても通知が飛ばないように
 */
const sendViaWebhook = async (webhookUrl, content, name, avatarURL) => {
    const client = new WebhookClient({ url: webhookUrl });
    try {
        await client.send({
            content,
            username: name,
            avatarURL: avatarURL || undefined,
            allowedMentions: { parse: [] },
        });
    } finally {
        client.destroy();
    }
};

module.exports = { sendViaWebhook };
