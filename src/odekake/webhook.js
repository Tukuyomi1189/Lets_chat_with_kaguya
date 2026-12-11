/**
 * おでかけ相談の部屋で、ヤチヨの名前とアイコンで返事するための Webhook。
 *
 * Webhook はチャンネルごとに作るもので、WEBHOOK_YACHIYO は「ヤチヨと話そう」の部屋に固定されている。
 * そこで、この部屋の Webhook は Bot が自分で作る（Bot はサーバーの管理者権限を持つ）。
 * 名前とアイコンは WEBHOOK_YACHIYO のものを写すので、「ヤチヨと話そう」と同じ見た目になる。
 * 作った Webhook は Bot のものなので、次に起動したときは作り直さずに使い回す。
 * .env に WEBHOOK_ODEKAKE を書けば、そちらを使う（手で作った Webhook を使いたいとき）。
 */

const WEBHOOK_NAME = 'おでかけ相談（ヤチヨ）';

let cached = null;

/** WEBHOOK_YACHIYO の名前とアイコン（取れなければ null） */
const sourceLook = async () => {
    const url = process.env.WEBHOOK_YACHIYO;
    if (!url) return null;
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) return null;
        const w = await res.json();
        return {
            name: w.name || 'ヤチヨ',
            avatar: w.avatar ? `https://cdn.discordapp.com/avatars/${w.id}/${w.avatar}.png?size=256` : null,
        };
    } catch {
        return null;
    }
};

/**
 * この部屋の Webhook の URL。無ければ作る。作れなければ null（そのときは Bot として返事する）
 * @param {import('discord.js').TextChannel} channel
 */
const getWebhookUrl = async (channel) => {
    if (process.env.WEBHOOK_ODEKAKE) return process.env.WEBHOOK_ODEKAKE;
    if (cached?.channelId === channel.id) return cached.url;
    try {
        const hooks = await channel.fetchWebhooks();
        let hook = hooks.find((w) => w.owner?.id === channel.client.user.id && w.name === WEBHOOK_NAME);
        if (!hook) {
            const look = await sourceLook();
            hook = await channel.createWebhook({
                name: WEBHOOK_NAME,
                ...(look?.avatar ? { avatar: look.avatar } : {}),
                reason: 'おでかけ相談の部屋で、ヤチヨの名前とアイコンで返事するため',
            });
            console.log('[おでかけ相談] 返事用の Webhook を作りました。');
        }
        cached = { channelId: channel.id, url: hook.url };
        return hook.url;
    } catch (err) {
        console.warn('[おでかけ相談] 返事用の Webhook を用意できませんでした（Bot として返事します）:', err.message);
        return null;
    }
};

module.exports = { getWebhookUrl, WEBHOOK_NAME };
