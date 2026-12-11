const search = require('../poi/search');
const master = require('../data/municipalities.json');
const rules = require('../data/odekake_rules.json');

/**
 * ヤチヨのおでかけ相談の点数づけ。
 *
 * 施設データの事前集計（agg_count）から、市区町村ごと・小分類ごとの施設数を読み、
 * 「やりたいこと」に合うジャンルの施設が多く、しかもその町で目立って多い市区町村を上に出す。
 * 施設データの DB は読み取り専用で、search.js と同じ接続を使う。
 * 「目立って多い」（特化度）は、取り込んだ範囲全体（agg_count の nation）の割合と比べる。東京都だけを取り込んだなら東京都の平均と比べる
 *
 * 単位は市区町村。政令市は区ごと（横浜市中区など）に出し、市全体（横浜市）は出さない。
 */

// 特化度（取り込んだ範囲全体の割合の何倍か）の上限。施設が数件しかない町で、1件あるだけで何十倍にもなるのを抑える
const LQ_CAP = 5;
// やりたいことに合う施設がこれより少ない市区町村は候補にしない
const MIN_SPOTS = 3;
// 1回に出す地域の数と、「ほかの候補」で見られる地域の数
const PICK_COUNT = 3;
const MAX_CANDIDATES = 15;
// 日帰り・遠出で、同じ都道府県から出す地域の数の上限（候補が1つの県に偏らないように）
const PER_PREF_LIMIT = 1;

const activityByKey = new Map(rules.activities.map((a) => [a.key, a]));
const companionByKey = new Map(rules.companions.map((c) => [c.key, c]));
const distanceByKey = new Map(rules.distances.map((d) => [d.key, d]));
const muniByCode = new Map(master.municipalities.map((m) => [m.code, m]));
const prefName = new Map(master.prefectures.map((p) => [p.code, p.name]));

/**
 * 相談の内容から、ジャンルごとの重みを作る（やりたいこと別）
 * @param {string[]} activityKeys
 * @param {string} companionKey
 * @returns {{ key: string, label: string, genres: Map<string, number> }[]}
 */
const buildWeights = (activityKeys, companionKey) => {
    const companion = companionByKey.get(companionKey);
    return activityKeys.map((key) => activityByKey.get(key)).filter(Boolean).map((a) => {
        const genres = new Map();
        for (const [genre, w] of Object.entries(a.genres)) {
            genres.set(genre, w * (companion?.weights?.[genre] ?? 1));
        }
        return { key: a.key, label: a.label, genres };
    });
};

/** 出発地と距離感から、候補にする都道府県 */
const prefsFor = (originPref, distanceKey) => {
    const home = search.regionOfPref.get(originPref);
    const all = master.prefectures.map((p) => p.code);
    if (distanceKey === 'near') return new Set([originPref]);
    if (distanceKey === 'day') return new Set(all.filter((p) => search.regionOfPref.get(p) === home));
    return new Set(all.filter((p) => search.regionOfPref.get(p) !== home));
};

/** 提案の単位になる市区町村か（政令市そのものは区に分けて出すので除く） */
const isLeaf = (level, code) => {
    const m = muniByCode.get(code);
    if (!m) return false;
    return level === 'ward' ? Boolean(m.parent) : !m.parent && !m.designated;
};

/** 既定で非表示のジャンル（食品製造・販売）は町の大きさを測るときにも数えない */
const hiddenFilter = () => {
    const hidden = search.hiddenMinorsFor({});
    return { sql: hidden.length > 0 ? ` AND (genre_minor IS NULL OR genre_minor NOT IN (${hidden.map(() => '?').join(',')}))` : '', params: hidden };
};

// 市区町村ごとの施設数（全ジャンルの合計と、ジャンル別）は相談の内容によらないので、まとめて読んで覚えておく。
// 全国を取り込むと agg_count は約10万行になり、毎回読むと 100ms ほど Bot が止まるため。
// 取り込み直すと変わるので、最後に取り込んだ日時を鍵にする
let sizeCache = { key: null };

const sizes = (d, hidden) => {
    const key = [search.lastUpdated(), hidden.params.join(',')].join('|');
    if (sizeCache.key === key && sizeCache.db === d) return sizeCache;
    const nationTotal = d.prepare(`SELECT SUM(count) AS n FROM agg_count WHERE area_level = 'nation'${hidden.sql}`)
        .get(...hidden.params)?.n ?? 0;
    const nationByGenre = new Map(d.prepare(`SELECT genre_minor AS g, SUM(count) AS n FROM agg_count
        WHERE area_level = 'nation' AND genre_minor IS NOT NULL GROUP BY genre_minor`).all().map((r) => [r.g, r.n]));
    const hiddenSet = new Set(hidden.params);
    const areaTotals = new Map();
    const areaGenres = new Map();
    for (const r of d.prepare(`SELECT area_level AS level, area_code AS code, genre_minor AS g, SUM(count) AS n FROM agg_count
        WHERE area_level IN ('city', 'ward') GROUP BY area_level, area_code, genre_minor`).all()) {
        if (!isLeaf(r.level, r.code)) continue;
        const k = `${r.level}:${r.code}`;
        if (!hiddenSet.has(r.g)) areaTotals.set(k, (areaTotals.get(k) ?? 0) + r.n);
        if (r.g == null) continue;
        if (!areaGenres.has(k)) areaGenres.set(k, new Map());
        areaGenres.get(k).set(r.g, r.n);
    }
    sizeCache = { key, db: d, nationTotal, nationByGenre, areaTotals, areaGenres };
    return sizeCache;
};

/** 起動時に市区町村ごとの施設数を読んでおく（最初の相談で 0.5秒ほど待たせないように） */
const warmUp = () => {
    const d = search.getDb();
    if (d) sizes(d, hiddenFilter());
};

/**
 * 候補の市区町村を点数の高い順に返す。
 * 点数 = やりたいことごとに Σ 重み × log(1 + 施設数) × √特化度 を求め、その平均に
 * 「やりたいことのうち、施設が1件以上ある割合」を掛けたもの
 * @param {{ originPref: string, distance: string, activities: string[], companion: string }} q
 * @returns {{ area: { level: string, code: string }, label: string, shortName: string, prefCode: string, score: number, total: number,
 *   reasons: { genre: string, n: number, lq: number, activity: string }[] }[] | null} DB が無ければ null
 */
const rankAreas = (q) => {
    const d = search.getDb();
    if (!d) return null;
    const acts = buildWeights(q.activities, q.companion);
    if (acts.length === 0) return [];
    const genres = [...new Set(acts.flatMap((a) => [...a.genres.keys()]))];
    const prefs = prefsFor(q.originPref, q.distance);
    const hidden = hiddenFilter();

    const { nationTotal, nationByGenre, areaTotals, areaGenres } = sizes(d, hidden);
    if (!nationTotal) return [];

    const ranked = [];
    for (const [key, total] of areaTotals) {
        if (!prefs.has(key.split(':')[1].slice(0, 2))) continue;
        const all = areaGenres.get(key);
        if (!all) continue;
        const byGenre = new Map(genres.filter((g) => all.has(g)).map((g) => [g, all.get(g)]));
        let relevant = 0;
        for (const n of byGenre.values()) relevant += n;
        if (!total || relevant < MIN_SPOTS) continue;

        const reasons = [];
        let sum = 0;
        let covered = 0;
        for (const a of acts) {
            let s = 0;
            let hit = false;
            for (const [g, w] of a.genres) {
                const n = byGenre.get(g) ?? 0;
                if (n === 0) continue;
                hit = true;
                const share = (nationByGenre.get(g) ?? 0) / nationTotal;
                const lq = share > 0 ? (n / total) / share : 1;
                const contribution = w * Math.log1p(n) * Math.sqrt(Math.min(lq, LQ_CAP));
                s += contribution;
                reasons.push({ genre: g, n, lq, activity: a.key, contribution });
            }
            if (hit) covered += 1;
            sum += s;
        }
        const score = (sum / acts.length) * (covered / acts.length);
        const [level, code] = key.split(':');
        reasons.sort((x, y) => y.contribution - x.contribution);
        ranked.push({
            area: { level, code }, label: search.areaLabel({ level, code }), shortName: muniByCode.get(code).name, prefCode: code.slice(0, 2),
            score, total, reasons: reasons.map(({ contribution, ...r }) => r),
        });
    }
    ranked.sort((a, b) => b.score - a.score || a.area.code.localeCompare(b.area.code));

    // 日帰り・遠出は、1つの県に候補が固まらないようにする
    if (q.distance === 'near') return ranked.slice(0, MAX_CANDIDATES);
    const perPref = new Map();
    const out = [];
    for (const r of ranked) {
        const used = perPref.get(r.prefCode) ?? 0;
        if (used >= PER_PREF_LIMIT) continue;
        perPref.set(r.prefCode, used + 1);
        out.push(r);
        if (out.length >= MAX_CANDIDATES) break;
    }
    return out;
};

const LEVEL_COLUMN = { city: 'city_code', ward: 'ward_code' };

/**
 * 地域の中から、おすすめの施設の例を選ぶ。やりたいことを順番に1件ずつ、その地域でいちばん効いているジャンルから選ぶ。
 * チェーン店は後回しにする（その町らしい場所を先に見せたいため）
 * @param {{ area: object, reasons: object[] }} candidate rankAreas の1件
 * @param {string[]} activityKeys
 * @param {number} [limit]
 */
const pickSpots = (candidate, activityKeys, limit = 3) => {
    const d = search.getDb();
    if (!d) return [];
    const col = LEVEL_COLUMN[candidate.area.level];
    const stmt = d.prepare(`SELECT p.id, p.name, p.genre_minor, p.address, p.lat, p.lng
        FROM poi p WHERE p.${col} = ? AND p.genre_minor = ?
        ORDER BY (p.brand IS NOT NULL), RANDOM() LIMIT 6`);

    // やりたいことごとに、その地域で効いている順のジャンル
    const queues = activityKeys.map((key) => candidate.reasons.filter((r) => r.activity === key).map((r) => r.genre))
        .filter((list) => list.length > 0);
    // ジャンルごとに一度だけ読み、取り出すたびに減らす（公園が「自然」と「遊び」の両方に入っていても同じ施設を2回出さない）
    const pools = new Map();
    const seen = new Set();
    const take = (genre) => {
        if (!pools.has(genre)) pools.set(genre, stmt.all(candidate.area.code, genre));
        const rows = pools.get(genre);
        while (rows.length > 0) {
            const row = rows.shift();
            if (!seen.has(row.id)) return row;
        }
        return null;
    };

    const picked = [];
    while (picked.length < limit && queues.some((list) => list.length > 0)) {
        for (const list of queues) {
            if (picked.length >= limit) break;
            while (list.length > 0) {
                const row = take(list[0]);
                if (row) {
                    seen.add(row.id);
                    picked.push(row);
                    // 次の周回では同じやりたいことの別のジャンルから選ぶ
                    list.push(list.shift());
                    break;
                }
                list.shift();
            }
        }
    }
    return picked;
};

/** 相談の内容を人が読める形にする */
const describeQuery = (q) => {
    const dist = distanceByKey.get(q.distance);
    return {
        origin: prefName.get(q.originPref) ?? q.originPref,
        distance: dist ? `${dist.label}（${dist.description}）` : q.distance,
        activities: q.activities.map((k) => activityByKey.get(k)?.label ?? k),
        companion: companionByKey.get(q.companion)?.label ?? q.companion,
    };
};

/**
 * 選んだ理由の1行（例: 温泉・銭湯 42件（平均の8.1倍の割合））。
 * 平均は取り込んだ範囲全体のもの（東京都だけを取り込んだなら東京都の平均）
 */
const reasonText = (r) => (r.lq >= 1.5 ? `${r.genre} ${r.n.toLocaleString()}件（平均の${r.lq.toFixed(1)}倍の割合）` : `${r.genre} ${r.n.toLocaleString()}件`);

module.exports = {
    rankAreas, pickSpots, warmUp, buildWeights, prefsFor, describeQuery, reasonText, isLeaf,
    rules, activityByKey, companionByKey, distanceByKey, PICK_COUNT, MAX_CANDIDATES, MIN_SPOTS, LQ_CAP,
};
