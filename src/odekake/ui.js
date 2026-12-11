const {
    ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, escapeMarkdown,
} = require('discord.js');
const search = require('../poi/search');
const credits = require('../poi/credits');
const recommend = require('./recommend');
const comment = require('./comment');
const panel = require('./panel');

/**
 * ヤチヨのおでかけ相談の操作。
 *
 * 質問（出発地・距離感・やりたいこと・だれと）は本人にだけ見えるメッセージで選び、
 * 提案はチャンネルに投稿する。ヤチヨのコメントはローカルLLMが作るので、先に「考え中」を出してから差し替える。
 * 「ほかの候補」は相談した本人だけが押せ、15分で期限切れになる。
 *
 * customId:
 *   odk:start   … パネルの「相談する」
 *   odk:w:〜    … 質問
 *   odk:r:〜    … 提案の操作
 */

const COOLDOWN_MS = 30 * 1000;
const RESULT_TTL_MS = 15 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;
const MAX_ACTIVITIES = 3;

const wizards = new Map();   // userId → { region, pref, distance, activities, companion, at }
const results = new Map();   // messageId → { userId, channelId, query, ranked, page, expiresAt }
const lastAt = new Map();
const running = new Set();   // コメントを作っている最中の userId（同じ人の相談を重ねない）

const ephemeral = (payload) => ({ ...payload, flags: MessageFlags.Ephemeral });

const wrongChannel = (interaction) => !panel.CHANNEL_ID() || interaction.channelId !== panel.CHANNEL_ID();
const noDataText = '施設データがまだ取り込まれていないみたい。サーバーの管理者に知らせてね。';

const cooldownUntil = (userId) => {
    const until = (lastAt.get(userId) ?? 0) + COOLDOWN_MS;
    return until > Date.now() ? Math.ceil(until / 1000) : null;
};

// ---------- 質問 ----------

const newWizard = () => ({ region: null, pref: null, distance: 'day', activities: [], companion: 'any', at: Date.now() });

const select = (customId, placeholder, options, extra = {}) => new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).addOptions(options.slice(0, 25))
        .setMinValues(extra.min ?? 1).setMaxValues(extra.max ?? 1),
);

const prefLabel = (code) => search.areaLabel({ level: 'pref', code });

/** 相談の条件の1行（考え中・結果の表示にも使う） */
const conditionText = (q) => {
    const d = recommend.describeQuery(q);
    const dist = recommend.distanceByKey.get(q.distance);
    return `📍 ${d.origin}から${dist ? `${dist.emoji}${dist.label}` : ''}　🎯 ${d.activities.join('・')}　👥 ${d.companion}`;
};

const buildWizard = (w, notice = null) => {
    const ready = Boolean(w.pref && w.distance && w.activities.length > 0 && w.companion);
    const embed = new EmbedBuilder()
        .setColor(panel.COLOR)
        .setTitle('🐙 おでかけ相談の質問')
        .setDescription([
            notice,
            w.pref ? `出発地: ${prefLabel(w.pref)}` : 'まず、出発地の地方と都道府県を選んでね。',
            w.pref ? (w.activities.length > 0 ? '準備ができたら「相談する」を押してね！' : 'やりたいことを1〜3つ選んでね。') : null,
        ].filter(Boolean).join('\n'));

    const rows = [];
    if (!w.pref) {
        rows.push(select('odk:w:region', '出発地の地方', search.listRegions().map((r) => ({
            label: `${r.name}地方`, value: r.code, default: r.code === w.region,
        }))));
        if (w.region) {
            rows.push(select('odk:w:pref', '出発地の都道府県', search.listPrefectures(w.region).map((p) => ({ label: p.name, value: p.code }))));
        }
        rows.push(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('odk:w:reset').setLabel('最初からやり直す').setStyle(ButtonStyle.Secondary),
        ));
        return { embeds: [embed], components: rows };
    }

    rows.push(select('odk:w:dist', 'どのくらい遠くまで？', recommend.rules.distances.map((d) => ({
        label: `${d.label}（${d.description}）`.slice(0, 100), value: d.key, emoji: d.emoji, default: d.key === w.distance,
    }))));
    rows.push(select('odk:w:act', `やりたいこと（${MAX_ACTIVITIES}つまで）`, recommend.rules.activities.map((a) => ({
        label: a.label, value: a.key, emoji: a.emoji, default: w.activities.includes(a.key),
    })), { min: 1, max: MAX_ACTIVITIES }));
    rows.push(select('odk:w:with', 'だれと行く？', recommend.rules.companions.map((c) => ({
        label: c.label, value: c.key, emoji: c.emoji, default: c.key === w.companion,
    }))));
    rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('odk:w:go').setLabel('相談する').setEmoji('🐙').setStyle(ButtonStyle.Primary).setDisabled(!ready),
        new ButtonBuilder().setCustomId('odk:w:origin').setLabel('出発地を変える').setStyle(ButtonStyle.Secondary),
    ));
    return { embeds: [embed], components: rows };
};

const openWizard = async (interaction) => {
    const w = newWizard();
    wizards.set(interaction.user.id, w);
    return interaction.reply(ephemeral(buildWizard(w)));
};

// ---------- 提案の表示 ----------

const mapUrl = (s) => `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`;

const spotLine = (s) => {
    const name = escapeMarkdown(s.name);
    const linked = s.lat != null && s.lng != null ? `[${name}](${mapUrl(s)})` : name;
    return `・${linked}　${s.genre_minor}`;
};

const candidateField = (c, index) => {
    const reasons = c.reasons.slice(0, 2).map(recommend.reasonText).join('\n');
    const spots = (c.spots ?? []).map(spotLine).join('\n');
    let value = [reasons, spots].filter(Boolean).join('\n');
    if (value.length > 1024) value = `${value.slice(0, 1020)}…`;
    return { name: `${index}. ${c.label}`, value: value || '—' };
};

const pagesOf = (ranked) => Math.max(1, Math.ceil(ranked.length / recommend.PICK_COUNT));
const pageSlice = (ranked, page) => ranked.slice(page * recommend.PICK_COUNT, (page + 1) * recommend.PICK_COUNT);

const footerText = (lines) => {
    const at = search.lastUpdated();
    const updated = at ? `（データ更新: ${new Date(at).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' })}）` : '';
    return [...lines, `${credits.ATTRIBUTION_LINE}${updated}`].join('\n');
};

const buildThinking = (query) => ({
    embeds: [new EmbedBuilder()
        .setColor(panel.COLOR)
        .setAuthor({ name: '🐙 月見ヤチヨのおでかけ相談' })
        .setDescription([
            conditionText(query),
            '',
            'うんうん、ちょっと待っててね。行き先を考えてるよ……',
            '（ヤチヨのコメントはローカルAIが考えるので、混んでいると2分くらいかかることがあるよ）',
        ].join('\n'))],
    components: [],
});

/**
 * 提案の表示
 * @param {{ query: object, ranked: object[], page: number, text: string, source: string, disabled?: boolean }} view
 */
const buildResult = ({ query, ranked, page, text, source, disabled = false }) => {
    const picks = pageSlice(ranked, page);
    const embed = new EmbedBuilder()
        .setColor(panel.COLOR)
        .setAuthor({ name: '🐙 月見ヤチヨのおでかけ相談' })
        .setDescription([conditionText(query), '', text].join('\n'));
    picks.forEach((c, i) => embed.addFields(candidateField(c, page * recommend.PICK_COUNT + i + 1)));
    const footer = [];
    if (ranked.length > 0) footer.push(`候補 ${page + 1}/${pagesOf(ranked)}ページ・施設数は「やりたいこと」に合うジャンルの件数`);
    footer.push(source === 'llm' ? 'コメントはローカルAIが作成。施設は閉店・移転していることがあるよ' : '施設は閉店・移転していることがあるよ');
    embed.setFooter({ text: footerText(footer) });

    const buttons = [];
    if (ranked.length > 0) {
        buttons.push(new ButtonBuilder().setCustomId('odk:r:more').setLabel('ほかの候補').setEmoji('🔄').setStyle(ButtonStyle.Primary)
            .setDisabled(disabled || page >= pagesOf(ranked) - 1));
    }
    buttons.push(new ButtonBuilder().setCustomId(panel.START_ID).setLabel(ranked.length > 0 ? '別の条件で相談' : '条件を変えて相談').setStyle(ButtonStyle.Secondary).setDisabled(disabled));
    buttons.push(new ButtonBuilder().setCustomId('odk:r:source').setLabel('出典').setStyle(ButtonStyle.Secondary));
    return { embeds: [embed], components: [new ActionRowBuilder().addComponents(buttons)] };
};

const disableAll = (message) => ({
    embeds: message.embeds,
    components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('odk:r:expired').setLabel('操作の期限（15分）が切れました').setStyle(ButtonStyle.Secondary).setDisabled(true),
        new ButtonBuilder().setCustomId('odk:r:source').setLabel('出典').setStyle(ButtonStyle.Secondary),
    )],
});

/** そのページの候補に施設の例を付け、コメントを作る */
const preparePage = async (query, ranked, page) => {
    const picks = pageSlice(ranked, page);
    for (const c of picks) if (!c.spots) c.spots = recommend.pickSpots(c, query.activities);
    return comment.generate(query, picks);
};

// ---------- 相談の実行 ----------

const runConsult = async (interaction, w) => {
    const userId = interaction.user.id;
    if (running.has(userId)) {
        return interaction.reply(ephemeral({ content: 'いま前の相談の返事を考えてるところだよ。終わるまで待っててね！' }));
    }
    const until = cooldownUntil(userId);
    if (until) return interaction.reply(ephemeral({ content: `続けては相談できないよ。<t:${until}:R>にまた聞いてね！` }));
    if (!search.getDb()) return interaction.reply(ephemeral({ content: noDataText }));

    const query = { originPref: w.pref, distance: w.distance, activities: [...w.activities], companion: w.companion };
    lastAt.set(userId, Date.now());
    running.add(userId);
    let message = null;
    try {
        await interaction.deferUpdate();
        await interaction.editReply({
            embeds: [new EmbedBuilder().setColor(panel.COLOR).setDescription(`相談を受け付けたよ！チャンネルにお返事するね。\n${conditionText(query)}`)],
            components: [],
        }).catch(() => null);
        wizards.delete(userId);

        message = await interaction.followUp(buildThinking(query));
        const ranked = recommend.rankAreas(query) ?? [];
        const { text, source } = await preparePage(query, ranked, 0);
        await interaction.editReply({ ...buildResult({ query, ranked, page: 0, text, source }), message: message.id });
        results.set(message.id, {
            userId, channelId: message.channelId, query, ranked, page: 0, text, source, expiresAt: Date.now() + RESULT_TTL_MS,
        });
        return message;
    } catch (err) {
        // 「考え中」のまま残さない
        if (message) await interaction.editReply({ ...errorView(query), message: message.id }).catch(() => null);
        throw err;
    } finally {
        running.delete(userId);
    }
};

const errorView = (query) => ({
    embeds: [new EmbedBuilder().setColor(panel.COLOR).setAuthor({ name: '🐙 月見ヤチヨのおでかけ相談' })
        .setDescription(`${conditionText(query)}\n\nごめんね、うまく考えられなかったみたい。少し時間をおいてもう一度相談してね。`)],
    components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(panel.START_ID).setLabel('もう一度相談').setStyle(ButtonStyle.Secondary),
    )],
});

const handleWizard = async (interaction) => {
    const id = interaction.customId;
    const userId = interaction.user.id;
    if (id === 'odk:w:reset') {
        const w = newWizard();
        wizards.set(userId, w);
        return interaction.update(buildWizard(w));
    }
    const w = wizards.get(userId);
    if (!w) return interaction.reply(ephemeral({ content: '質問の期限が切れちゃった。もう一度「相談する」から始めてね。' }));
    w.at = Date.now();

    if (id === 'odk:w:region') { w.region = interaction.values[0]; return interaction.update(buildWizard(w)); }
    if (id === 'odk:w:pref') { w.pref = interaction.values[0]; return interaction.update(buildWizard(w)); }
    if (id === 'odk:w:origin') { w.pref = null; return interaction.update(buildWizard(w)); }
    if (id === 'odk:w:dist') { w.distance = interaction.values[0]; return interaction.update(buildWizard(w)); }
    if (id === 'odk:w:act') {
        w.activities = interaction.values.filter((v) => recommend.activityByKey.has(v)).slice(0, MAX_ACTIVITIES);
        return interaction.update(buildWizard(w));
    }
    if (id === 'odk:w:with') { w.companion = interaction.values[0]; return interaction.update(buildWizard(w)); }
    if (id === 'odk:w:go') {
        if (!w.pref || w.activities.length === 0) return interaction.update(buildWizard(w, 'やりたいことを選んでから押してね。'));
        return runConsult(interaction, w);
    }
    return null;
};

const handleResult = async (interaction) => {
    const id = interaction.customId;
    if (id === 'odk:r:source') {
        return interaction.reply(ephemeral({ content: `${credits.ATTRIBUTION_TEXT}\n\nおでかけ先は、上のデータの市区町村ごとの施設数から、このBotが独自に点数を付けて選んでいます。` }));
    }
    if (id !== 'odk:r:more') return null;
    const state = results.get(interaction.message.id);
    if (!state || state.expiresAt < Date.now()) {
        results.delete(interaction.message.id);
        return interaction.update(disableAll(interaction.message));
    }
    if (interaction.user.id !== state.userId) {
        return interaction.reply(ephemeral({ content: '相談した人だけが押せるよ。自分でも「相談する」から聞いてみてね！' }));
    }
    if (running.has(state.userId)) {
        return interaction.reply(ephemeral({ content: 'いま返事を考えてるところだよ。ちょっと待っててね！' }));
    }
    const page = state.page + 1;
    if (page >= pagesOf(state.ranked)) return interaction.reply(ephemeral({ content: 'ほかの候補はもう無いみたい。条件を変えて相談してみてね。' }));

    running.add(state.userId);
    try {
        await interaction.deferUpdate();
        await interaction.editReply(buildThinking(state.query));
        try {
            const { text, source } = await preparePage(state.query, state.ranked, page);
            Object.assign(state, { page, text, source, expiresAt: Date.now() + RESULT_TTL_MS });
        } catch (err) {
            console.error('[おでかけ相談] ほかの候補を出せませんでした:', err);
            // 「考え中」のまま残さず、前の提案に戻す
        }
        return interaction.editReply(buildResult(state));
    } finally {
        running.delete(state.userId);
    }
};

// ---------- 入口 ----------

/** interactionCreate から呼ぶ。おでかけ相談の担当でなければ false を返す */
const handleInteraction = async (interaction) => {
    const id = interaction.customId;
    if (typeof id !== 'string' || !id.startsWith('odk:')) return false;
    if (id === panel.START_ID) {
        if (wrongChannel(interaction)) await interaction.reply(ephemeral({ content: 'おでかけ相談は専用のチャンネルで使ってね！' }));
        else if (!search.getDb()) await interaction.reply(ephemeral({ content: noDataText }));
        else await openWizard(interaction);
        return true;
    }
    if (id.startsWith('odk:w:')) { await handleWizard(interaction); return true; }
    if (id.startsWith('odk:r:')) { await handleResult(interaction); return true; }
    return false;
};

/** 期限切れの提案の操作を止め、古い質問を捨てる */
const sweep = async (client) => {
    const now = Date.now();
    for (const [messageId, state] of results) {
        if (state.expiresAt > now || running.has(state.userId)) continue;
        results.delete(messageId);
        const channel = client.channels.cache.get(state.channelId);
        const message = await channel?.messages.fetch(messageId).catch(() => null);
        if (message) await message.edit(disableAll(message)).catch(() => null);
    }
    for (const [userId, w] of wizards) if (now - w.at > RESULT_TTL_MS) wizards.delete(userId);
};

let sweeper = null;
const startSweeper = (client) => {
    if (sweeper) return;
    sweeper = setInterval(() => { sweep(client).catch(() => null); }, SWEEP_INTERVAL_MS);
    sweeper.unref?.();
};

module.exports = {
    handleInteraction, startSweeper, sweep, buildWizard, buildResult, buildThinking, conditionText, cooldownUntil,
    COOLDOWN_MS, RESULT_TTL_MS, _state: { wizards, results, lastAt, running },
};
