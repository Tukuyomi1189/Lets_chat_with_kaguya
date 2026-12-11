/**
 * 施設データを OpenPOI API（https://docs.openpoiapi.com/）から取り込み、data/poi.sqlite に入れる。
 *
 * 使い方:
 *   node scripts/poi-import.js 東京都            … 都道府県ごと（東京都で30分〜1時間ほど）
 *   node scripts/poi-import.js 立川市 国立市     … 市区町村を選んで（試すときはこちらが早い）
 *   node scripts/poi-import.js 東京都府中市      … 同じ名前の市区町村があるときは都道府県から書く
 * 取り込み直すと、その市区町村の施設を入れ替える（ほかの市区町村の施設は残る）。
 *
 * OpenPOI API には都道府県やジャンルで絞る指定が無く、1回に返るのは200件まで（続きを取る方法も無い）。
 * そこで市区町村ごとの範囲（src/data/municipality_bbox.json）を四角く区切って問い合わせ、
 * 200件ちょうど返ってきた四角は、取りこぼしがあるかもしれないので4つに分けて取り直す。
 * 施設には ID が無いので、四角の境目で2回返った施設は名前と座標で1件にまとめる。
 *
 * API キーは要らない。サーバーに負担をかけないよう、問い合わせは1つずつ間をあけて送る（POI_IMPORT_INTERVAL_MS）。
 * 取り込んだ施設には出典とライセンス（attributions・licenses）をそのまま残す（OpenPOI の利用条件）。
 */

const poiDb = require('../src/poi/db');
const genres = require('../src/poi/genres');
const { normalizeName } = require('../src/poi/normalizer');
const master = require('../src/data/municipalities.json');
const { bbox: MUNI_BBOX } = require('../src/data/municipality_bbox.json');

const API = 'https://api.openpoiapi.com/v1/search';
const LIMIT = 200;
// 問い合わせの間隔（ミリ秒）。既定は 1秒に4回まで
const INTERVAL_MS = Number(process.env.POI_IMPORT_INTERVAL_MS) || 250;
// これより小さい四角は分けない（約50m。1つの建物に200件以上あるときなど）
const MIN_TILE_DEG = 0.0005;
const MAX_RETRIES = 4;

const prefByCode = new Map(master.prefectures.map((p) => [p.code, p]));
const muniByCode = new Map(master.municipalities.map((m) => [m.code, m]));

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// ---------- 何を取り込むか ----------

/** 「東京都」「東京」「13」→ 都道府県 */
const findPrefecture = (text) => master.prefectures.find((p) => p.code === text || p.name === text || p.name.replace(/[都府県]$/, '') === text);

/** 範囲を持つ市区町村（政令市は区に分ける） */
const leavesOf = (m) => (m.designated ? master.municipalities.filter((w) => w.parent === m.code) : [m]).filter((x) => MUNI_BBOX[x.code]);

/** コマンドの引数 → 取り込む市区町村の一覧 */
const resolveTargets = (args) => {
    const targets = new Map();
    for (const arg of args) {
        const pref = findPrefecture(arg);
        if (pref) {
            for (const m of master.municipalities) if (m.prefCode === pref.code && !m.parent) for (const x of leavesOf(m)) targets.set(x.code, x);
            continue;
        }
        const hits = master.municipalities.filter((m) => m.code === arg || m.name === arg || `${prefByCode.get(m.prefCode).name}${m.name}` === arg);
        if (hits.length === 0) throw new Error(`「${arg}」という都道府県・市区町村が見つかりません`);
        if (hits.length > 1) {
            throw new Error(`「${arg}」は複数あります。都道府県から書いてください: ${hits.map((m) => `${prefByCode.get(m.prefCode).name}${m.name}`).join('、')}`);
        }
        const leaves = leavesOf(hits[0]);
        if (leaves.length === 0) throw new Error(`「${arg}」は範囲のデータが無いので取り込めません`);
        for (const x of leaves) targets.set(x.code, x);
    }
    return [...targets.values()];
};

// ---------- 市区町村コードを付ける ----------

/**
 * OpenPOI の都道府県・市区町村・住所 → 市区町村（municipalities.json の1件）。分からなければ null。
 * 市区町村の書き方はそろっていない。「立川市」のほかに「立川市曙町」（町名まで）、「西多摩郡瑞穂町」（郡から）、
 * 「横浜市」だけで区は住所にある、市区町村が空で住所にだけある、などがある。
 * そこで、市区町村の欄と住所（都道府県を除いたもの）の先頭に来ている、いちばん長い市区町村名を探す
 */
const namesByPref = new Map();
for (const m of master.municipalities) {
    const pref = prefByCode.get(m.prefCode).name;
    if (!namesByPref.has(pref)) namesByPref.set(pref, []);
    namesByPref.get(pref).push({ text: m.name, m });
    if (m.county) namesByPref.get(pref).push({ text: `${m.county}${m.name}`, m });
}
for (const list of namesByPref.values()) list.sort((a, b) => b.text.length - a.text.length);

const municipalityOf = (row) => {
    const pref = master.prefectures.find((p) => p.name === row.prefecture || String(row.address ?? '').startsWith(p.name))?.name;
    if (!pref) return null;
    const texts = [String(row.city ?? ''), String(row.address ?? '').replace(pref, '')].filter(Boolean);
    const hit = namesByPref.get(pref).find(({ text }) => texts.some((t) => t.startsWith(text)));
    if (!hit) return null;
    if (!hit.m.designated) return hit.m;
    // 政令市まで分かって区が分からないときは、住所から区を探す
    return master.municipalities.find((w) => w.parent === hit.m.code && texts.some((t) => t.startsWith(w.name))) ?? null;
};

// ---------- API ----------

let lastRequestAt = 0;
let requestCount = 0;

/** 四角の中の施設を問い合わせる（間隔をあけ、混んでいる・失敗したときは待って送り直す） */
const fetchBox = async ([minLng, minLat, maxLng, maxLat]) => {
    const params = new URLSearchParams({ bbox: [minLng, minLat, maxLng, maxLat].map((v) => v.toFixed(6)).join(','), limit: String(LIMIT) });
    for (let attempt = 0; ; attempt += 1) {
        const wait = lastRequestAt + INTERVAL_MS - Date.now();
        if (wait > 0) await sleep(wait);
        lastRequestAt = Date.now();
        requestCount += 1;
        try {
            const res = await fetch(`${API}?${params}`, {
                headers: { 'User-Agent': 'kaguya-chat-bot poi-import' },
                signal: AbortSignal.timeout(30_000),
            });
            if (res.ok) return (await res.json()).results ?? [];
            // 429（混んでいる）と 5xx は待って送り直す。それ以外（400 など）は送り直しても同じなのでやめる
            if (res.status !== 429 && res.status < 500) throw Object.assign(new Error(`OpenPOI API が ${res.status} を返しました`), { fatal: true });
            if (attempt >= MAX_RETRIES) throw new Error(`OpenPOI API が ${res.status} を返しました（${MAX_RETRIES}回送り直してもだめでした）`);
        } catch (err) {
            if (err.fatal || attempt >= MAX_RETRIES) throw err;
        }
        await sleep(2000 * 2 ** attempt);
    }
};

/**
 * 四角の中の施設をすべて取る。200件返ったら4つに分けて取り直す
 * @param {(rows: object[]) => void} onRows
 * @param {{ truncated: number }} stats
 */
const crawl = async (box, onRows, stats) => {
    const rows = await fetchBox(box);
    const [minLng, minLat, maxLng, maxLat] = box;
    const full = rows.length >= LIMIT;
    if (full && maxLng - minLng > MIN_TILE_DEG && maxLat - minLat > MIN_TILE_DEG) {
        const midLng = (minLng + maxLng) / 2;
        const midLat = (minLat + maxLat) / 2;
        for (const child of [
            [minLng, minLat, midLng, midLat], [midLng, minLat, maxLng, midLat],
            [minLng, midLat, midLng, maxLat], [midLng, midLat, maxLng, maxLat],
        ]) await crawl(child, onRows, stats);
        return;
    }
    if (full) stats.truncated += 1;
    onRows(rows);
};

// ---------- DB へ ----------

const toNumber = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

const INSERT = `INSERT INTO poi (name, name_norm, category, genre_major, genre_minor, pref_code, city_code, ward_code,
    address, lat, lng, geo_level, source, brand, licenses, attributions, source_updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** 1つの市区町村を取り込む（その市区町村の施設を入れ替える） */
const importMunicipality = async (db, muni) => {
    const label = `${prefByCode.get(muni.prefCode).name}${muni.name}`;
    const started = Date.now();
    const requestsBefore = requestCount;
    const kept = new Map();
    const stats = { truncated: 0, outside: 0, unknownCity: 0 };

    await crawl(MUNI_BBOX[muni.code], (rows) => {
        for (const r of rows) {
            const lat = toNumber(r.lat);
            const lng = toNumber(r.lng);
            if (lat === null || lng === null || !r.name) continue;
            const m = municipalityOf(r);
            if (!m) { if (r.prefecture === prefByCode.get(muni.prefCode).name) stats.unknownCity += 1; continue; }
            // 範囲は四角なので、隣の市区町村の施設も返る。それはその市区町村を取り込むときに入れる
            if (m.code !== muni.code) { stats.outside += 1; continue; }
            kept.set(`${r.name}|${lat.toFixed(6)}|${lng.toFixed(6)}|${r.source}`, { ...r, lat, lng, m });
        }
    }, stats);

    const insert = db.prepare(INSERT);
    poiDb.transaction(db, () => {
        db.prepare('DELETE FROM poi WHERE COALESCE(ward_code, city_code) = ?').run(muni.code);
        for (const r of kept.values()) {
            const g = genres.classify(r);
            const isWard = Boolean(r.m.parent);
            insert.run(
                r.name, normalizeName(r.name), r.category || null, g.major, g.minor,
                r.m.prefCode, isWard ? r.m.parent : r.m.code, isWard ? r.m.code : null,
                r.address || null, r.lat, r.lng, toNumber(r.level), r.source || null, r.brand || null,
                JSON.stringify(r.licenses ?? []), JSON.stringify(r.attributions ?? []), r.source_updated_at || null,
            );
        }
    });

    const seconds = ((Date.now() - started) / 1000).toFixed(0);
    const notes = [
        stats.truncated > 0 ? `200件を超えて取り切れなかった場所 ${stats.truncated}か所` : null,
        stats.unknownCity > 0 ? `市区町村が分からず除いた ${stats.unknownCity}件` : null,
    ].filter(Boolean);
    console.log(`  ${label}: ${kept.size.toLocaleString()}件（問い合わせ ${requestCount - requestsBefore}回・${seconds}秒）${notes.length > 0 ? `　※${notes.join('・')}` : ''}`);
    return kept.size;
};

/** 空間索引と地域×ジャンルの件数を作り直す */
const rebuildIndexes = (db) => poiDb.transaction(db, () => {
    db.exec('DELETE FROM poi_rtree');
    db.exec('INSERT INTO poi_rtree (id, min_lat, max_lat, min_lng, max_lng) SELECT id, lat, lat, lng, lng FROM poi WHERE lat IS NOT NULL');
    db.exec('DELETE FROM agg_count');
    db.exec(`INSERT INTO agg_count (area_level, area_code, genre_major, genre_minor, count)
        SELECT 'nation', 'JP', genre_major, genre_minor, COUNT(*) FROM poi GROUP BY genre_major, genre_minor
        UNION ALL SELECT 'pref', pref_code, genre_major, genre_minor, COUNT(*) FROM poi GROUP BY pref_code, genre_major, genre_minor
        UNION ALL SELECT 'city', city_code, genre_major, genre_minor, COUNT(*) FROM poi GROUP BY city_code, genre_major, genre_minor
        UNION ALL SELECT 'ward', ward_code, genre_major, genre_minor, COUNT(*) FROM poi WHERE ward_code IS NOT NULL GROUP BY ward_code, genre_major, genre_minor`);
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('updated_at', ?)").run(new Date().toISOString());
});

const main = async () => {
    const args = process.argv.slice(2);
    if (args.length === 0) {
        console.log('使い方: node scripts/poi-import.js <都道府県か市区町村> ...（例: 東京都、立川市 国立市）');
        process.exitCode = 1;
        return;
    }
    const targets = resolveTargets(args);
    console.log(`[poi-import] ${targets.length}市区町村を OpenPOI API から取り込みます（問い合わせの間隔 ${INTERVAL_MS}ms）`);
    const db = poiDb.openForWrite();
    const started = Date.now();
    let total = 0;
    for (const muni of targets) total += await importMunicipality(db, muni);
    rebuildIndexes(db);
    const all = db.prepare('SELECT COUNT(*) AS n FROM poi').get().n;
    db.close();
    const minutes = ((Date.now() - started) / 60000).toFixed(1);
    console.log(`[poi-import] 完了: 今回 ${total.toLocaleString()}件（DB 全体 ${all.toLocaleString()}件）・問い合わせ ${requestCount}回・${minutes}分 → ${poiDb.DB_PATH}`);
    console.log('[poi-import] 出典: OpenPOI API（https://openpoiapi.com/attribution.html）');
};

if (require.main === module) {
    main().catch((err) => {
        console.error('[poi-import] 失敗:', err.message);
        process.exitCode = 1;
    });
}

module.exports = { resolveTargets, municipalityOf, crawl, importMunicipality, rebuildIndexes };
