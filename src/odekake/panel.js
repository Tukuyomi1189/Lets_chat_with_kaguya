const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageType } = require('discord.js');
const { ATTRIBUTION_LINE } = require('../poi/credits');
const recommend = require('./recommend');

/**
 * おでかけ相談の専用チャンネルに置くパネル（「相談する」ボタン）。
 *
 * この部屋はヤチヨに話しかけて相談するのが主な使い方なので、パネルは小さな1通にしてピン留めし、
 * 会話のたびに一番下へ出し直すことはしない（以前は出し直していて、会話の途中に大きなパネルが何度も割り込んでいた）。
 * 起動時に、ピン留めされたパネルが無ければ投稿してピン留めする。前の形のパネル（説明つきの大きな枠）は書き換える。
 *
 * チャンネルは .env の ODEKAKE_CHANNEL_ID。未設定ならパネルを出さない（機能は無効）
 */

const CHANNEL_ID = () => process.env.ODEKAKE_CHANNEL_ID || '';
const START_ID = 'odk:start';
const COLOR = 0x9B59B6;

const PANEL_TEXT = [
    '🐙 **ヤチヨのおでかけ相談**　この部屋でヤチヨに話しかけて相談してね（例: 「週末、立川から自然を見に行きたい」「立川駅の近くでご飯食べたい」）。',
    'ボタンで条件を選んで、おでかけ先の市区町村を3つ出してもらうこともできるよ。',
    `-# 施設は閉店や移転が反映されていないことがあるので、行く前に確かめてね。${ATTRIBUTION_LINE}`,
].join('\n');

const buildPanel = () => ({
    content: PANEL_TEXT,
    // 以前の大きな枠（embed）を書き換えたときに残らないよう、空にする
    embeds: [],
    components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(START_ID).setLabel('ボタンで相談する').setEmoji('🐙').setStyle(ButtonStyle.Primary),
    )],
    allowedMentions: { parse: [] },
});

const isPanel = (m, client) => m.author?.id === client.user.id
    && m.components?.some((row) => row.components?.some((c) => c.customId === START_ID));

/** 内容が今の形と同じか（同じなら書き換えない） */
const isCurrent = (m) => m.content === PANEL_TEXT && (m.embeds?.length ?? 0) === 0;

/**
 * ピン留めしたときに Discord が出す「〜がメッセージをピン留めしました」の通知を消す。
 * パネルのたびに通知が残ると、それ自体が会話の邪魔になるため
 */
const removePinNotice = async (channel) => {
    const recent = await channel.messages.fetch({ limit: 5 }).catch(() => null);
    const notice = recent && [...recent.values()]
        .find((m) => m.type === MessageType.ChannelPinnedMessage && m.author?.id === channel.client.user.id);
    if (notice) await notice.delete().catch(() => null);
};

/**
 * パネルを1つだけ、ピン留めした状態にする。
 * ピン留めにあればそれを使い、無ければ直近の投稿から探し、それも無ければ新しく投稿する
 * @returns {Promise<'kept'|'updated'|'posted'|'failed'>}
 */
const ensurePanel = async (channel) => {
    const client = channel.client;
    // ピン留めの一覧（fetchPinned は discord.js で非推奨になったので fetchPins を使う。items[].message がメッセージ）
    const pins = await channel.messages.fetchPins().catch(() => null);
    const pinned = (pins?.items ?? []).map((item) => item.message);
    const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
    const panels = new Map();
    for (const m of [...pinned, ...(recent?.values() ?? [])]) {
        if (isPanel(m, client)) panels.set(m.id, m);
    }
    // ピン留めされているものを優先し、残りは消す（パネルは1つだけにする）
    const list = [...panels.values()].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
    const [keep, ...extra] = list;
    for (const m of extra) await m.delete().catch(() => null);

    let panel = keep ?? null;
    let result = 'kept';
    if (panel && !isCurrent(panel)) {
        await panel.edit(buildPanel()).catch(() => null);
        result = 'updated';
    }
    if (!panel) {
        panel = await channel.send(buildPanel()).catch((err) => {
            console.error('[おでかけ相談] パネルを投稿できませんでした:', err.message);
            return null;
        });
        if (!panel) return 'failed';
        result = 'posted';
    }
    if (!panel.pinned) {
        const ok = await panel.pin('おでかけ相談のパネル').then(() => true).catch((err) => {
            console.warn('[おでかけ相談] パネルをピン留めできませんでした:', err.message);
            return false;
        });
        if (ok) await removePinNotice(channel);
    }
    return result;
};

const RESULT_LOG = {
    kept: 'パネルはピン留めのままです。',
    updated: 'パネルを今の形に書き換えました（ピン留め）。',
    posted: 'パネルを投稿してピン留めしました。',
};

const initOdekakePanel = async (client) => {
    if (!CHANNEL_ID()) return;
    const channel = await client.channels.fetch(CHANNEL_ID()).catch(() => null);
    if (!channel) {
        console.warn('[おでかけ相談] ODEKAKE_CHANNEL_ID のチャンネルが見つかりません。');
        return;
    }
    const result = await ensurePanel(channel);
    if (RESULT_LOG[result]) console.log(`[おでかけ相談] ${RESULT_LOG[result]}`);
    try {
        recommend.warmUp();
    } catch (err) {
        console.warn('[おでかけ相談] 施設数の読み込みに失敗しました（相談のときに読み直します）:', err.message);
    }
};

module.exports = { initOdekakePanel, ensurePanel, buildPanel, isCurrent, CHANNEL_ID, START_ID, COLOR, PANEL_TEXT };
