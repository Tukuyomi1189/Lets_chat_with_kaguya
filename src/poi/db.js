const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

/**
 * 施設データの DB（data/poi.sqlite）。Node.js に付いている SQLite（node:sqlite）を使う。
 *
 * 書き込むのは取り込みのスクリプト（scripts/poi-import.js）だけで、Bot は読み取り専用で開く。
 * WAL モードにしてあるので、Bot を動かしたまま取り込んでも検索は止まらない。
 */

const DB_PATH = process.env.POI_DB_PATH || path.join(__dirname, '..', '..', 'data', 'poi.sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

-- 施設1件が1行。OpenPOI API の施設に、地域コードとジャンルを付けたもの
CREATE TABLE IF NOT EXISTS poi (
    id            INTEGER PRIMARY KEY,
    name          TEXT NOT NULL,
    name_norm     TEXT NOT NULL,   -- 名前の照合用（normalizer.js）
    category      TEXT,            -- OpenPOI のカテゴリ（restaurant など）
    genre_major   TEXT,            -- 大分類（飲食 など。genres.js）
    genre_minor   TEXT,            -- 小分類（ラーメン など）
    pref_code     TEXT,            -- 都道府県コード（2桁）
    city_code     TEXT,            -- 市区町村コード（6桁。政令市の区の施設は市のコード）
    ward_code     TEXT,            -- 政令市の区のコード（区でなければ NULL）
    address       TEXT,
    lat           REAL,
    lng           REAL,
    geo_level     INTEGER,         -- 住所から座標を付けた精度（食品営業許可のデータだけ。小さいほど大まか）
    source        TEXT,            -- 元のデータ（overture / jff / n02 など）
    brand         TEXT,
    licenses      TEXT,            -- ライセンス（JSON の配列。OpenPOI の求めにより、そのまま残す）
    attributions  TEXT,            -- 出典（JSON の配列。同上）
    source_updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_poi_city ON poi (city_code, genre_minor);
CREATE INDEX IF NOT EXISTS idx_poi_ward ON poi (ward_code, genre_minor);
CREATE INDEX IF NOT EXISTS idx_poi_category ON poi (category, name_norm);

-- 近くの施設を探すための空間索引（緯度・経度の四角で絞る）
CREATE VIRTUAL TABLE IF NOT EXISTS poi_rtree USING rtree(id, min_lat, max_lat, min_lng, max_lng);

-- 地域 × 小分類ごとの施設数（おでかけ相談の点数づけで使う。取り込みのたびに作り直す）
--   area_level: nation（取り込んだ全体）/ pref / city / ward
CREATE TABLE IF NOT EXISTS agg_count (
    area_level TEXT NOT NULL, area_code TEXT NOT NULL, genre_major TEXT, genre_minor TEXT, count INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agg ON agg_count (area_level, area_code);
`;

/**
 * 書き込み用に開く（取り込みのスクリプト）。無ければ作る
 * @param {string} [file]
 */
const openForWrite = (file = DB_PATH) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec(SCHEMA);
    return db;
};

/**
 * 読み取り用に開く（Bot）。まだ取り込んでいなければ null
 * @param {string} [file]
 */
const openForRead = (file = DB_PATH) => {
    if (!fs.existsSync(file)) return null;
    const db = new DatabaseSync(file, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 5000');
    return db;
};

/** まとめて書き込む（1件ずつ確定すると数十万件で何十分もかかる） */
const transaction = (db, fn) => {
    db.exec('BEGIN');
    try {
        const result = fn();
        db.exec('COMMIT');
        return result;
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
};

module.exports = { DB_PATH, openForWrite, openForRead, transaction };
