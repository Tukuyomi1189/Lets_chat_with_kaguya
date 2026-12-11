const poiDb = require('./db');
const genres = require('./genres');
const { normalizeName } = require('./normalizer');
const { regions } = require('../data/regions.json');
const master = require('../data/municipalities.json');

/**
 * 施設データ（data/poi.sqlite）の検索。Bot から読み取り専用で使う。
 * おでかけ相談（src/odekake/）が使う、地域・ジャンルの扱いと「近くを探す」をまとめてある。
 */

const PAGE_SIZE = 10;
const KEYWORD_MAX_LENGTH = 50;

// ---------- DB ----------

let db = null;
/** DB を開く（一度開いたら使い回す）。まだ取り込んでいなければ null */
const getDb = () => {
    if (!db) db = poiDb.openForRead();
    return db;
};
/** テスト用: 別の DB を差し込む */
const setDb = (d) => { db = d; };

/** 最後に取り込んだ日時（ISO 形式）。取り込んでいなければ null */
const lastUpdated = () => getDb()?.prepare("SELECT value FROM meta WHERE key = 'updated_at'").get()?.value ?? null;

// ---------- 地域 ----------

const prefByCode = new Map(master.prefectures.map((p) => [p.code, p.name]));
const muniByCode = new Map(master.municipalities.map((m) => [m.code, m]));
const regionByCode = new Map(regions.map((r) => [r.code, r]));
const regionOfPref = new Map(regions.flatMap((r) => r.prefectures.map((p) => [p, r.code])));

/** 地域の表示名（例: 東京都立川市） */
const areaLabel = (area) => {
    if (!area || area.level === 'nation') return '全国';
    if (area.level === 'region') return `${regionByCode.get(area.code)?.name ?? area.code}地方`;
    if (area.level === 'pref') return prefByCode.get(area.code) ?? area.code;
    const m = muniByCode.get(area.code);
    return m ? `${prefByCode.get(m.prefCode)}${m.name}` : area.code;
};

const listRegions = () => regions.map((r) => ({ code: r.code, name: r.name }));
const listPrefectures = (regionCode) => (regionByCode.get(regionCode)?.prefectures ?? [])
    .map((code) => ({ code, name: prefByCode.get(code) }));

/**
 * 市区町村名から候補を探す。「立川」「立川市」「東京都立川市」のどれでも引ける
 * @returns {{ code: string, label: string }[]}
 */
const findMunicipalities = (query, limit = 25) => {
    const q = normalizeName(query);
    if (!q) return [];
    const scored = [];
    for (const m of master.municipalities) {
        const label = `${prefByCode.get(m.prefCode)}${m.name}`;
        const name = normalizeName(m.name);
        const full = normalizeName(label);
        let score = -1;
        if (name === q || full === q) score = 0;
        else if (name.startsWith(q) || full.startsWith(q)) score = 1;
        else if (full.includes(q)) score = 2;
        if (score >= 0) scored.push({ code: m.code, label, score });
    }
    return scored.sort((a, b) => a.score - b.score || a.code.localeCompare(b.code)).slice(0, limit)
        .map(({ code, label }) => ({ code, label }));
};

// ---------- ジャンル ----------

const minorsOf = (major) => genres.minors.filter((m) => m.major === major);

/** ジャンルの候補。値は「major:名前」か「minor:名前」 */
const suggestGenres = (query, limit = 25) => {
    const q = normalizeName(query);
    const out = [];
    for (const m of genres.majors) if (!q || normalizeName(m.name).includes(q)) out.push({ name: `${m.name}（すべて）`, value: `major:${m.name}` });
    for (const m of genres.minors) if (!q || normalizeName(m.name).includes(q)) out.push({ name: `${m.major} › ${m.name}`, value: `minor:${m.name}` });
    return out.slice(0, limit);
};

/** 「major:名前」「minor:名前」→ { major, minor } */
const parseGenre = (value) => {
    const [kind, name] = String(value ?? '').split(/:(.*)/s);
    if (kind === 'major' && genres.majors.some((m) => m.name === name)) return { major: name };
    if (kind === 'minor' && genres.minorByName.has(name)) return { major: genres.minorByName.get(name).major, minor: name };
    return {};
};

const genreLabel = (q) => (q.minor ? `${q.major} › ${q.minor}` : q.major ? `${q.major}（すべて）` : 'すべてのジャンル');

/**
 * 既定で出さない小分類（食品製造・販売）。それ自体を選んだときだけ出す
 * @param {{ major?: string, minor?: string }} q
 */
const hiddenMinorsFor = (q) => {
    if (q.minor) return [];
    if (q.major) {
        if (genres.majors.find((m) => m.name === q.major)?.hidden) return [];
        return genres.minors.filter((m) => m.major === q.major && m.hidden).map((m) => m.name);
    }
    return genres.minors.filter((m) => m.hidden).map((m) => m.name);
};

// ---------- 近くを探す ----------

// 半径の選択肢（メートル）。指定が無ければ 1km
const RADIUS_OPTIONS = [300, 500, 1000, 3000];
const DEFAULT_RADIUS = 1000;
const radiusLabel = (m) => (m >= 1000 ? `${m / 1000}km` : `${m}m`);

/** 2点の距離（メートル。近い距離なので平面で近似する） */
const distanceMeters = (lat1, lng1, lat2, lng2) => {
    const rad = Math.PI / 180;
    const x = (lng2 - lng1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
    const y = (lat2 - lat1) * rad;
    return Math.sqrt(x * x + y * y) * 6371000;
};

// 食品営業許可のデータは住所から座標を付けていて、精度が低い（町の代表点など）ものがある。
// この値以下は実際の場所と数百m〜1kmずれることがあるので、距離に添えて知らせる
const APPROX_GEO_LEVEL = 3;
const isApproxLocation = (r) => r?.geo_level != null && r.geo_level <= APPROX_GEO_LEVEL;

const sanitizeKeyword = (s) => String(s ?? '').replace(/\p{Cc}/gu, '').trim().slice(0, KEYWORD_MAX_LENGTH);
const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** 起点の表示名（同じ名前の駅が各地にあるので市区町村を添える） */
const originLabel = (o) => {
    const code = o.ward_code ?? o.city_code;
    const where = code ? areaLabel({ level: 'city', code }) : (o.pref_code ? areaLabel({ level: 'pref', code: o.pref_code }) : '');
    return where ? `${o.name}（${where}）` : o.name;
};

/**
 * 駅名・施設名から、近くを探す起点の候補を探す。
 * 駅（国土数値情報の駅 n02 を先に）→ ほかの施設の順。名前が完全に一致するものを上にする。
 * 「立川」でも「立川駅」でも引けるよう、駅は末尾の「駅」を外して照合する
 * @returns {{ id: number, name: string, label: string, lat: number, lng: number }[]}
 */
const findOrigins = (text, limit = 25) => {
    const d = getDb();
    if (!d) return [];
    const kw = normalizeName(sanitizeKeyword(text));
    if (!kw) return [];
    const base = kw.replace(/駅$/, '');
    const columns = 'id, name, lat, lng, pref_code, city_code, ward_code';
    const stations = base ? d.prepare(`SELECT ${columns} FROM poi
        WHERE category = 'station' AND name_norm LIKE ? ESCAPE '\\' AND lat IS NOT NULL
        ORDER BY (name_norm IN (?, ?)) DESC, (source = 'n02') DESC, (name_norm LIKE ? ESCAPE '\\') DESC, length(name_norm)
        LIMIT ?`).all(`%${escapeLike(base)}%`, base, `${base}駅`, `${escapeLike(base)}%`, limit) : [];
    // 駅として同じ名前が複数出たら（overture の「〇〇駅ホーム」など）、最初の1つにまとめる
    const seen = new Set();
    const out = [];
    for (const s of stations) {
        const key = `${s.name.replace(/駅$/, '')}|${s.city_code}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(s);
    }
    if (out.length < limit && kw.length >= 2) {
        out.push(...d.prepare(`SELECT ${columns} FROM poi
            WHERE category IS NOT 'station' AND name_norm LIKE ? ESCAPE '\\' AND lat IS NOT NULL
            ORDER BY (name_norm = ?) DESC, length(name_norm) LIMIT ?`).all(`%${escapeLike(kw)}%`, kw, limit - out.length));
    }
    return out.slice(0, limit).map((r) => ({ id: r.id, name: r.name, label: originLabel(r), lat: r.lat, lng: r.lng }));
};

/** 絞り込みの条件（ジャンル・名前のキーワード）の SQL */
const buildWhere = (q) => {
    const where = [];
    const params = [];
    if (q.minor) { where.push('p.genre_minor = ?'); params.push(q.minor); } else if (q.major) { where.push('p.genre_major = ?'); params.push(q.major); }
    const hidden = hiddenMinorsFor(q);
    if (hidden.length > 0) {
        where.push(`(p.genre_minor IS NULL OR p.genre_minor NOT IN (${hidden.map(() => '?').join(',')}))`);
        params.push(...hidden);
    }
    const kw = normalizeName(sanitizeKeyword(q.keyword));
    if (kw) { where.push("p.name_norm LIKE ? ESCAPE '\\'"); params.push(`%${escapeLike(kw)}%`); }
    return { sql: where.length > 0 ? where.join(' AND ') : '1', params };
};

/**
 * 起点から半径内の施設を近い順に返す。空間索引で四角く絞ってから、実際の距離で円に絞る
 * @param {{ near: { id?: number, lat: number, lng: number, radius: number }, major?: string, minor?: string, keyword?: string }} q
 * @param {{ page?: number }} [options]
 * @returns {{ total: number, rows: object[] } | null} DB が無ければ null
 */
const nearby = (q, options = {}) => {
    const d = getDb();
    if (!d) return null;
    const { lat, lng, radius } = q.near;
    const dLat = radius / 111320;
    const dLng = radius / (111320 * Math.cos((lat * Math.PI) / 180));
    const { sql, params } = buildWhere(q);
    const all = d.prepare(`SELECT p.id, p.name, p.genre_major, p.genre_minor, p.address, p.lat, p.lng, p.geo_level
        FROM poi_rtree r JOIN poi p ON p.id = r.id
        WHERE r.min_lat >= ? AND r.max_lat <= ? AND r.min_lng >= ? AND r.max_lng <= ? AND ${sql}`)
        .all(lat - dLat, lat + dLat, lng - dLng, lng + dLng, ...params)
        .filter((r) => r.id !== q.near.id)
        .map((r) => ({ ...r, distance: distanceMeters(lat, lng, r.lat, r.lng) }))
        .filter((r) => r.distance <= radius)
        .sort((a, b) => a.distance - b.distance);
    const page = Math.max(0, options.page ?? 0);
    return { total: all.length, rows: all.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) };
};

module.exports = {
    PAGE_SIZE, getDb, setDb, lastUpdated,
    areaLabel, listRegions, listPrefectures, findMunicipalities, regionOfPref,
    minorsOf, suggestGenres, parseGenre, genreLabel, hiddenMinorsFor,
    RADIUS_OPTIONS, DEFAULT_RADIUS, radiusLabel, distanceMeters, isApproxLocation, findOrigins, nearby,
};
