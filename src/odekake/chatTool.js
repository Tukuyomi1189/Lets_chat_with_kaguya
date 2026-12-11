const recommend = require('./recommend');
const search = require('../poi/search');
const master = require('../data/municipalities.json');

/**
 * おでかけ相談の部屋で、ヤチヨの会話の AI が呼べる道具（ツール）。
 *
 * 部屋で「週末、立川から自然を見に行きたい」のように話しかけると、会話の AI がこのツールを呼び、
 * パネルの相談と同じ点数づけ（recommend.js）で候補の地域と施設の例を受け取って、会話で答える。
 * AI は表記がぶれる（「温泉」「onsen」「神奈川」「横浜」など）ので、ここで読み替える。
 * 読み替えられないものは、何が足りないかを結果に書いて返し、AI に聞き返させる。
 */

const DEFAULT_DISTANCE = 'day';
const DEFAULT_COMPANION = 'any';
// 1回に話す地域の数と、地域ごとの施設の例の数（多いと AI への入力が長くなり、返事も長くなる）
const AREA_COUNT = 3;
const SPOTS_PER_AREA = 2;

const prefectures = master.prefectures;

// 人ごとの前回の条件と結果。会話の履歴にはヤチヨの返事の文章しか残らないので、
// 「15分だと？」（範囲だけ変える）や「他の候補は？」（続き）に答えるには、ツールの側で覚えておく必要がある
const MEMORY_TTL_MS = 30 * 60 * 1000;
const lastByUser = new Map();
const recall = (userId, kind) => {
    const entry = userId ? lastByUser.get(`${userId}:${kind}`) : null;
    if (!entry || Date.now() - entry.at > MEMORY_TTL_MS) return null;
    return entry;
};
const remember = (userId, kind, value) => {
    if (!userId) return;
    lastByUser.set(`${userId}:${kind}`, { ...value, at: Date.now() });
    lastByUser.set(`${userId}:last`, { kind, at: Date.now() });
};
/** 最後に使った道具（'nearby' か 'outing'）。覚えていなければ null */
const lastKind = (userId) => recall(userId, 'last')?.kind ?? null;
/** 「続きを見せて」の指定か（AI は true のほかに "true" や "はい" で渡すことがある） */
const wantsMore = (value) => value === true || /^(true|yes|はい|1)$/i.test(String(value ?? '').trim());
/** 値が指定されているか（空文字・空配列は指定なし） */
const given = (value) => (Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && String(value).trim() !== '');

/** 「神奈川」「神奈川県」「東京」→ 都道府県コード */
const prefFromName = (text) => {
    const t = String(text ?? '').trim();
    if (!t) return null;
    const exact = prefectures.find((p) => p.name === t || p.name.replace(/[都府県]$/, '') === t);
    if (exact) return exact.code;
    return prefectures.find((p) => t.startsWith(p.name) || t.startsWith(p.name.replace(/[都府県]$/, '')))?.code ?? null;
};

/**
 * 出発地を都道府県コードにする。都道府県名でも市区町村名でもよい。
 * 市区町村名が複数に当たるとき（「横浜」→ 横浜市・青森県横浜町）は、市を先にする
 */
const resolveOrigin = (text) => {
    const pref = prefFromName(text);
    if (pref) return { prefCode: pref, label: prefectures.find((p) => p.code === pref).name };
    const found = search.findMunicipalities(String(text ?? ''), 10);
    if (found.length === 0) return null;
    const city = found.find((m) => /市/.test(m.label)) ?? found[0];
    return { prefCode: city.code.slice(0, 2), label: city.label };
};

/** 選択肢（key と label）から、key・label・label の一部のどれかで探す */
const matchOption = (options, value) => {
    const v = String(value ?? '').trim().toLowerCase();
    if (!v) return null;
    return options.find((o) => o.key === v)
        ?? options.find((o) => o.label === value)
        ?? options.find((o) => o.label.split('・').some((part) => part && (v.includes(part) || part.includes(v))))
        ?? null;
};

const toList = (value) => (Array.isArray(value) ? value : String(value ?? '').split(/[,、，\s]+/)).filter(Boolean);

/**
 * AI が渡した引数を、相談の条件にする
 * @returns {{ ok: true, query: object, origin: string } | { ok: false, missing: string[], hint: object }}
 */
const parseArgs = (args = {}) => {
    const { rules } = recommend;
    const origin = resolveOrigin(args.from ?? args.origin);
    const activities = [...new Set(toList(args.activities ?? args.activity)
        .map((a) => matchOption(rules.activities, a)?.key).filter(Boolean))];
    const missing = [];
    if (!origin) missing.push('出発地（都道府県か市区町村）');
    if (activities.length === 0) missing.push('やりたいこと');
    if (missing.length > 0) {
        return {
            ok: false,
            missing,
            hint: { やりたいことの選択肢: rules.activities.map((a) => a.label), 距離感の選択肢: rules.distances.map((d) => d.label) },
        };
    }
    const distance = matchOption(rules.distances, args.distance)?.key ?? DEFAULT_DISTANCE;
    const companion = matchOption(rules.companions, args.companion ?? args.with)?.key ?? DEFAULT_COMPANION;
    return { ok: true, origin: origin.label, query: { originPref: origin.prefCode, distance, activities, companion } };
};

/** 候補の地域を、AI に渡す形にする */
const describeAreas = (list, activities) => list.map((c) => ({
    地域: c.label,
    選んだ理由: c.reasons.slice(0, 2).map(recommend.reasonText),
    施設の例: recommend.pickSpots(c, activities, SPOTS_PER_AREA).map((x) => `${x.name}（${x.genre_minor}）`),
}));

/**
 * ツールの本体。会話の AI に渡す結果（短い JSON）を返す。
 * 省いた条件は前回のものを使う（「遠出だと？」なら距離感だけ変える）。more: true なら前回の続き（次の3地域）
 * @param {object} args AI が渡した引数
 * @param {{ userId?: string }} [ctx]
 */
const suggestOuting = (args = {}, ctx = {}) => {
    const prev = recall(ctx.userId, 'outing');
    if (wantsMore(args.more)) {
        if (!prev) return { 結果: '前に探した候補が無い。出発地とやりたいことを聞いてから探す' };
        const next = prev.ranked.slice(prev.shown, prev.shown + AREA_COUNT);
        if (next.length === 0) return { 結果: 'この条件の候補はもう無い。距離感ややりたいことを変えると、ほかの地域が出る', 条件: prev.condition };
        remember(ctx.userId, 'outing', { ...prev, shown: prev.shown + next.length });
        return {
            結果: '前回の続きの候補の地域',
            条件: prev.condition,
            候補: describeAreas(next, prev.query.activities),
            残りの候補: Math.max(prev.ranked.length - prev.shown - next.length, 0),
        };
    }

    // 指定されなかった条件は前回のものを使う
    const keys = ['from', 'activities', 'distance', 'companion'];
    const merged = Object.fromEntries(keys.map((k) => [k, given(args[k]) ? args[k] : prev?.args?.[k]]));
    const parsed = parseArgs(merged);
    if (!parsed.ok) {
        return { 結果: '条件が足りないので、まだ候補を出せない', 足りないもの: parsed.missing, ...parsed.hint };
    }
    const ranked = recommend.rankAreas(parsed.query);
    if (ranked === null) return { 結果: '施設のデータが用意されていないので、候補を出せない' };
    const d = recommend.describeQuery(parsed.query);
    const condition = {
        出発地: parsed.origin, 距離感: d.distance, やりたいこと: d.activities, だれと: d.companion,
    };
    if (ranked.length === 0) return { 結果: '条件に合う地域が見つからなかった', 条件: condition };
    const first = ranked.slice(0, AREA_COUNT);
    remember(ctx.userId, 'outing', { args: merged, query: parsed.query, condition, ranked, shown: first.length });
    return {
        結果: '候補の地域（施設の数の多さと、その町で目立って多いかで選んだ）',
        条件: condition,
        候補: describeAreas(first, parsed.query.activities),
        残りの候補: ranked.length - first.length,
    };
};

const activityNames = () => recommend.rules.activities.map((a) => a.label).join('・');

// ---------- 駅・施設の近くを探す（施設検索の「近くを探す」と同じ） ----------

// 近い順に話す施設の数（多いと AI への入力が長くなる）
const NEARBY_COUNT = 8;
// 一度に探すジャンルの数（「ラーメンかカフェ」のように複数を言われたとき）
const MAX_GENRES = 3;

// 身近な言い方 → 施設検索のジャンル。上から順に見る（「中華そば」はラーメン、「ステーキ」は肉料理など）。
// 施設検索のジャンル名そのもの（「焼肉」「カフェ」）は、この表に無くても search.suggestGenres で当たる
const GENRE_WORDS = [
    [/ラーメン|らーめん|拉麺|つけ麺|中華そば|担々麺/, { major: '飲食', minor: 'ラーメン' }],
    [/肉|ステーキ|ハンバーグ|焼き?鳥|とんかつ|唐揚|から揚|からあげ|ジンギスカン|しゃぶしゃぶ|すき焼|ホルモン|BBQ|バーベキュー/i, { major: '飲食', minor: '焼肉・肉料理' }],
    [/寿司|すし|鮨|海鮮|魚|刺身|お造り|海の幸|牡蠣/, { major: '飲食', minor: '寿司・海鮮' }],
    [/そば|蕎麦|うどん/, { major: '飲食', minor: 'そば・うどん' }],
    [/イタリアン|フレンチ|パスタ|ピザ|ピッツァ|スペイン|洋食|ビストロ|オムライス|カレー|メキシカン/, { major: '飲食', minor: '洋食・各国料理' }],
    [/中華|餃子|韓国|タイ料理|ベトナム|インド|ネパール|エスニック|アジア|台湾/, { major: '飲食', minor: '中華・アジア料理' }],
    [/和食|定食|天ぷら|天丼|丼|割烹|懐石|お好み焼|もんじゃ|鉄板焼|おでん/, { major: '飲食', minor: '和食・定食' }],
    // 「ハンバーガー」の「バー」を居酒屋・バーに取らないよう、ファストフードを先に見る
    [/ファストフード|ハンバーガー|バーガー|軽食|たこ焼|ホットドッグ/, { major: '飲食', minor: 'ファストフード・軽食' }],
    [/居酒屋|バー|お?酒|飲み|ビール|ワイン|日本酒|ハイボール/, { major: '飲食', minor: '居酒屋・バー' }],
    [/カフェ|喫茶|コーヒー|珈琲|紅茶/, { major: '飲食', minor: 'カフェ・喫茶' }],
    [/スイーツ|ケーキ|パン|甘い|デザート|和菓子|パフェ|クレープ|ドーナツ|アイス/, { major: '飲食', minor: 'スイーツ・パン' }],
    [/ご飯|ごはん|飯|食事|ランチ|ディナー|グルメ|食べ|レストラン|飲食/, { major: '飲食' }],
    [/泊ま|宿/, { major: '宿泊' }],
    [/遊|レジャー/, { major: '観光・レジャー' }],
    [/ショッピング/, { major: '買い物' }],
];

/** 1つの言葉をジャンルにする。表 → 施設検索のジャンル名の順に見る。当たらなければ null */
const genreOfWord = (word) => {
    for (const [re, genre] of GENRE_WORDS) if (re.test(word)) return genre;
    const hit = search.suggestGenres(word, 1)[0];
    return hit ? search.parseGenre(hit.value) : null;
};

/**
 * 探すジャンルを読む。AI は「ステーキ・焼肉・肉料理」「ラーメンかカフェ」のように言葉をつないで渡してくるので、
 * まず全体で、次に区切った言葉ごとに読む。小分類が1つでも当たれば、大分類だけの当たり（「ご飯」）は捨てる
 * @returns {{ genres: { major?: string, minor?: string }[], unknown: string | null }}
 *          genres が空で unknown が文字列なら、どのジャンルにも当たらなかった（施設の名前で探す）。
 *          どちらも空ならジャンルの指定なし（すべてのジャンル）
 */
const resolveGenres = (text) => {
    const t = String(text ?? '').trim();
    if (!t) return { genres: [], unknown: null };
    // 「や」「か」「と」は、両側に2文字以上あるときだけ区切る（「とんかつ」を「ん」「つ」に分けないように）。
    // 1文字の切れ端は、別のジャンルに当たってしまうので読まない
    const parts = t.split(/[・、,，/／\s]+|または|もしくは|あるいは|(?<=[^・、,，/／\s]{2})[やかと](?=[^・、,，/／\s]{2})/)
        .map((w) => w.trim()).filter((w) => w.length >= 2);
    const found = [];
    const seen = new Set();
    for (const word of [t, ...parts]) {
        const g = genreOfWord(word);
        const key = g && `${g.major}|${g.minor ?? ''}`;
        if (g && !seen.has(key)) { seen.add(key); found.push(g); }
    }
    const minors = found.filter((g) => g.minor);
    const genres = (minors.length > 0 ? minors : found).slice(0, MAX_GENRES);
    return { genres, unknown: genres.length > 0 ? null : t };
};

/** これまでの形（1つだけ）。テストと互換のため */
const resolveGenre = (text) => {
    const { genres, unknown } = resolveGenres(text);
    if (unknown) return null;
    return genres[0] ?? {};
};

// ---------- こだわり（店名で絞る） ----------

// 施設データには味や系統（豚骨・味噌・家系など）の情報が無いので、店名から探す。
// 書き方の違い（漢字・ひらがな）と、関連する言葉（豚骨なら家系・博多）もまとめて探す。
// genre … そのこだわりが普通どのジャンルの話か（ジャンルを言われなかったときに使う）
const PREFERENCES = [
    { re: /豚骨|とんこつ|トンコツ/, label: '豚骨', words: ['豚骨', 'とんこつ', '家系', '博多', '長浜', '久留米'], genre: 'ラーメン' },
    { re: /家系/, label: '家系', words: ['家系'], genre: 'ラーメン' },
    { re: /味噌|みそ|ミソ/, label: '味噌', words: ['味噌', 'みそ', '札幌'], genre: 'ラーメン' },
    { re: /醤油|しょうゆ|しょう油/, label: '醤油', words: ['醤油', 'しょうゆ', 'しょう油', '中華そば'], genre: 'ラーメン' },
    { re: /塩/, label: '塩', words: ['塩', 'しお'], genre: 'ラーメン' },
    { re: /二郎|ジロー/, label: '二郎系', words: ['二郎', 'ジロー', '豚山', '自家製麺'], genre: 'ラーメン' },
    { re: /つけ麺|つけめん/, label: 'つけ麺', words: ['つけ麺', 'つけめん'], genre: 'ラーメン' },
    { re: /担々|坦々|担担|タンタン/, label: '担々麺', words: ['担々', '坦々', '担担', 'タンタン'], genre: 'ラーメン' },
    { re: /鶏白湯|鶏そば|鶏ラーメン/, label: '鶏', words: ['鶏白湯', '鶏そば', '鶏'], genre: 'ラーメン' },
    { re: /魚介|煮干|にぼし/, label: '魚介', words: ['魚介', '煮干', 'にぼし', 'ニボシ'], genre: 'ラーメン' },
    { re: /油そば|まぜそば|まぜ麺|汁なし/, label: '油そば・まぜそば', words: ['油そば', 'まぜそば', 'まぜ麺', '汁なし'], genre: 'ラーメン' },
    { re: /食べ放題|放題|バイキング|ビュッフェ/, label: '食べ放題', words: ['食べ放題', '放題', 'バイキング', 'ビュッフェ'] },
    { re: /ホルモン/, label: 'ホルモン', words: ['ホルモン'], genre: '焼肉・肉料理' },
    { re: /ステーキ/, label: 'ステーキ', words: ['ステーキ', 'Steak'], genre: '焼肉・肉料理' },
    { re: /回転寿司|回転ずし|回転すし/, label: '回転寿司', words: ['回転', 'スシロー', 'くら寿司', 'はま寿司', 'かっぱ寿司'], genre: '寿司・海鮮' },
    // 料理の名前。ジャンル（洋食・各国料理など）より狭いので店名で探す。どのジャンルに分かれているか店ごとに違う
    // （ピザの店が「その他の飲食店」、焼き鳥が「居酒屋・バー」など）ので、飲食すべての中から探す（anyFood）
    { re: /ピザ|ピッツァ|pizza/i, label: 'ピザ', words: ['ピザ', 'ピッツァ', 'pizza', 'ピッツェリア', 'pizzeria'], anyFood: true },
    { re: /パスタ|スパゲッ?ティ|pasta/i, label: 'パスタ', words: ['パスタ', 'スパゲッティ', 'スパゲティ', 'pasta', 'spaghetti'], anyFood: true },
    // 「カリー」だけだと「ベーカリー」に当たるので、「スープカリー」に限る
    { re: /カレー|スープカリー|curry/i, label: 'カレー', words: ['カレー', 'スープカリー', 'curry'], anyFood: true },
    { re: /ハンバーガー|バーガー|burger/i, label: 'ハンバーガー', words: ['バーガー', 'burger'], anyFood: true },
    { re: /餃子|ぎょうざ|ギョー?ウ?ザ/, label: '餃子', words: ['餃子', 'ぎょうざ', 'ギョーザ', 'ギョウザ'], anyFood: true },
    { re: /とんかつ|トンカツ|豚カツ|豚かつ/, label: 'とんかつ', words: ['とんかつ', 'トンカツ', '豚カツ', '豚かつ'], anyFood: true },
    { re: /天ぷら|天麩羅|てんぷら|天丼/, label: '天ぷら', words: ['天ぷら', '天麩羅', 'てんぷら', '天丼'], anyFood: true },
    { re: /お好み焼/, label: 'お好み焼き', words: ['お好み'], anyFood: true },
    { re: /もんじゃ/, label: 'もんじゃ', words: ['もんじゃ'], anyFood: true },
    { re: /たこ焼|たこやき|タコ焼/, label: 'たこ焼き', words: ['たこ焼', 'たこやき', 'タコ焼'], anyFood: true },
    { re: /オムライス/, label: 'オムライス', words: ['オムライス'], anyFood: true },
    { re: /焼き?鳥|やきとり/, label: '焼き鳥', words: ['焼鳥', '焼き鳥', 'やきとり', '鳥貴族'], anyFood: true },
];
// こだわりを外すときの言い方
const NO_PREFERENCE = /^(なし|無し|指定なし|こだわらない|こだわりなし|なんでも|何でも|全部|すべて)$/;

/** 言葉からこだわりを探す（無ければ null） */
const preferenceOf = (text) => PREFERENCES.find((p) => p.re.test(String(text ?? ''))) ?? null;

/** こだわりの小分類のジャンル（{ major, minor }） */
const genreOfPreference = (pref) => {
    if (!pref?.genre) return null;
    const minor = search.minorsOf('飲食').find((m) => m.name === pref.genre);
    return minor ? { major: '飲食', minor: minor.name } : null;
};

/**
 * こだわりの言葉を含む店を、ジャンルの中から全部集める（店名で探すので件数は少ない）。
 * 1つの言葉につき5ページ（50件）まで
 */
const collectByPreference = async (near, genre, pref) => {
    const byId = new Map();
    for (const word of pref.words) {
        for (let page = 0; page < 5; page += 1) {
            const res = await search.nearby({ near, ...genre, keyword: word }, { page });
            for (const row of res?.rows ?? []) byId.set(row.id, row);
            if (!res || (page + 1) * search.PAGE_SIZE >= res.total) break;
        }
    }
    return [...byId.values()].sort((a, b) => a.distance - b.distance);
};

/** 飲食のジャンルの一覧（当たらなかったときに、AI が言い換えを提案できるように渡す） */
const foodGenreNames = () => search.minorsOf('飲食').filter((m) => !m.hidden).map((m) => m.name);

// 歩く速さ（1分あたりのメートル。不動産の表示と同じ 80m）
const WALK_METERS_PER_MIN = 80;

/**
 * 「500」「500m」「1km」「1.5キロ」「徒歩5分」「15分」→ 施設検索の半径の選択肢のうち、いちばん近いもの。
 * 2つの選択肢のちょうど間なら広いほうにする（徒歩5分＝約400m は 500m）
 */
const resolveRadius = (value) => {
    const text = String(value ?? '');
    const minutes = text.match(/([0-9.]+)\s*分/);
    let meters;
    if (minutes) {
        meters = Number(minutes[1]) * WALK_METERS_PER_MIN;
    } else {
        const m = text.match(/([0-9.]+)\s*(km|キロ)?/i);
        if (!m) return search.DEFAULT_RADIUS;
        meters = Number(m[1]) * (m[2] || Number(m[1]) < 10 ? 1000 : 1);
    }
    if (!Number.isFinite(meters) || meters <= 0) return search.DEFAULT_RADIUS;
    return search.RADIUS_OPTIONS.reduce((best, r) => (Math.abs(r - meters) <= Math.abs(best - meters) ? r : best));
};

/** 半径の表示（例: 500m（徒歩約6分）） */
const radiusText = (radius) => `${search.radiusLabel(radius)}（徒歩約${Math.round(radius / WALK_METERS_PER_MIN)}分）`;

/**
 * 近い順に count 件を取る。ジャンルごとに順番に取り（「ラーメンかカフェ」が近いカフェだけで埋まらないように）、
 * 手元の分を使い切ったジャンルは次のページを読む。取ったあとで近い順に並べ直す
 */
const takeRows = async (runs, count) => {
    const picked = [];
    const refill = async (run) => {
        if (run.queue.length > 0 || run.exhausted) return;
        run.page += 1;
        const res = await search.nearby(run.query, { page: run.page });
        const rows = res?.rows ?? [];
        run.queue.push(...rows);
        if (rows.length === 0 || (run.page + 1) * search.PAGE_SIZE >= run.total) run.exhausted = true;
    };
    while (picked.length < count) {
        let progressed = false;
        for (const run of runs) {
            if (picked.length >= count) break;
            await refill(run);
            if (run.queue.length > 0) { picked.push(run.queue.shift()); progressed = true; }
        }
        if (!progressed) break;
    }
    return picked.sort((x, y) => x.distance - y.distance);
};

// 位置がおおよそ（町の代表点）の施設は、そのことを AI にも伝える
const formatRow = (r) => {
    const note = search.isApproxLocation(r) ? '位置はおおよそ' : null;
    return `${r.name}（${[r.genre_minor, `約${Math.round(r.distance / 10) * 10}m`, note].filter(Boolean).join('・')}）`;
};

/**
 * ツールの本体。起点（駅名・施設名）から半径内の施設を近い順に返す。
 * 場所・ジャンル・半径のうち省いたものは前回のものを使う（「15分だと？」なら半径だけ変える）。
 * more: true なら前回の続き（まだ出していない施設）
 * @param {object} args AI が渡した引数
 * @param {{ userId?: string }} [ctx]
 */
const searchNearby = async (args = {}, ctx = {}) => {
    const prev = recall(ctx.userId, 'nearby');
    if (wantsMore(args.more)) {
        if (!prev) return { 結果: '前に探した結果が無い。どこの近くで何を探すかを聞いてから探す' };
        // 前の返事で紹介しなかった施設（held）を先に出し、足りない分を次から取る
        const held = (prev.held ?? []).slice(0, NEARBY_COUNT);
        const rows = [...held, ...await takeRows(prev.runs, NEARBY_COUNT - held.length)];
        const shown = prev.shown + rows.length;
        remember(ctx.userId, 'nearby', { ...prev, shown, held: (prev.held ?? []).slice(held.length), lastRows: rows });
        return {
            結果: rows.length > 0 ? '前回の続き（近い順・直線距離）' : 'この条件の施設はもう無い。範囲を広げるか、探すものを変えると、ほかの施設が出る',
            起点: prev.originLabel,
            半径: radiusText(prev.searchedRadius ?? prev.radius),
            ジャンル: prev.genreLabel,
            見つかった数: prev.total,
            続き: rows.map(formatRow),
            残り: Math.max(prev.total - shown, 0),
        };
    }

    const place = String(given(args.place) ? args.place : (args.from ?? args.origin ?? prev?.place ?? '')).trim();
    if (!place) return { 結果: '場所が分からないので探せない', 足りないもの: ['どこの近くか（駅名か施設名）'] };
    const origins = search.findOrigins(place, 3);
    if (origins.length === 0) return { 結果: `「${place}」という駅・施設が見つからなかった。駅名か施設名で聞き直す` };
    const origin = origins[0];
    const radius = given(args.radius) ? resolveRadius(args.radius) : (prev?.radius ?? search.DEFAULT_RADIUS);
    const genreGiven = given(args.genre) || given(args.category);
    let genreText = given(args.genre) ? String(args.genre) : (given(args.category) ? String(args.category) : (prev?.genreText ?? ''));

    // こだわり: keyword で渡されたもの → ジャンルの言葉に混ざっていたもの（「豚骨ラーメン」）→ 前回のもの。
    // ジャンルを言い直したときは、前回のこだわりは引き継がない（「カフェは？」で豚骨が残らないように）
    let pref = null;
    if (given(args.keyword) && !NO_PREFERENCE.test(String(args.keyword).trim())) {
        pref = preferenceOf(args.keyword) ?? { label: String(args.keyword).trim(), words: [String(args.keyword).trim()] };
    } else if (!given(args.keyword)) {
        pref = preferenceOf(genreText) ?? (genreGiven ? null : (prev?.pref ?? null));
    }
    // こだわりだけで、ジャンルが分からないとき（「豚骨」だけ）は、こだわりの普通のジャンル（ラーメン）で探す
    let { genres, unknown } = resolveGenres(genreText);
    if (pref && (unknown || genres.length === 0)) {
        const g = genreOfPreference(pref);
        genres = g ? [g] : [];
        unknown = null;
        if (g) genreText = g.minor;
    }
    // 料理の名前（「ピザ」「カレー」）は、ジャンルを1つに決めずに飲食すべての中から店名で探す
    // （「ピザ」を洋食・各国料理の全部に広げると、近い順の上のほうはピザの店でなくなる）
    if (pref?.anyFood && genres.length <= 1 && genres.every((g) => g.major === '飲食')) {
        genres = [{ major: '飲食' }];
        genreText = pref.label;
    }

    const buildRuns = async (near) => {
        const built = [];
        if (pref) {
            // こだわりは店名で探す。ジャンルごとに全部集めて、近い順に並べる
            for (const g of (genres.length > 0 ? genres : [{}])) {
                const rows = await collectByPreference(near, g, pref);
                built.push({ label: `${search.genreLabel(g)}（こだわり: ${pref.label}）`, page: 0, total: rows.length, queue: rows, exhausted: true });
            }
            return built;
        }
        const queries = unknown
            // どのジャンルにも当たらない言葉は、施設の名前に含まれる言葉として探す（「スターバックス」など）
            ? [{ label: `名前に「${unknown}」を含む施設`, query: { near, keyword: unknown } }]
            : (genres.length > 0 ? genres : [{}]).map((g) => ({ label: search.genreLabel(g), query: { near, ...g } }));
        for (const q of queries) {
            const res = await search.nearby(q.query);
            if (!res) return null;
            built.push({
                ...q, page: 0, total: res.total, queue: [...res.rows],
                exhausted: res.rows.length === 0 || search.PAGE_SIZE >= res.total,
            });
        }
        return built;
    };
    const countOf = (list) => list.reduce((sum, r) => sum + r.total, 0);

    let runs = await buildRuns({ ...origin, radius });
    if (!runs) return { 結果: '施設のデータが用意されていないので、探せない' };
    // 見つからなければ、範囲を1段ずつ広げて探し直す（「広げようか？」と聞き返すより先に、広げた結果を見せる）
    const askedRadius = radius;
    let usedRadius = radius;
    for (const wider of search.RADIUS_OPTIONS.filter((r) => r > radius)) {
        if (countOf(runs) > 0) break;
        const widened = await buildRuns({ ...origin, radius: wider });
        if (!widened) break;
        runs = widened;
        usedRadius = wider;
    }
    const total = countOf(runs);
    const rows = await takeRows(runs, NEARBY_COUNT);
    const genreLabel = runs.map((r) => r.label).join('／');
    // 次に省かれたときに使う範囲は、言われた範囲のまま（広げたのはこの条件で無かったから）。
    // 続き・要約には、実際に探した範囲（searchedRadius）を使う
    remember(ctx.userId, 'nearby', {
        place, radius: askedRadius, searchedRadius: usedRadius, genreText, pref, runs, total, shown: rows.length, originLabel: origin.label, genreLabel,
        held: [], lastRows: rows,
    });
    const widenedNote = usedRadius !== askedRadius
        ? { 範囲を広げた: `${radiusText(askedRadius)}には無かったので、${radiusText(usedRadius)}まで広げて探した${total > 0 ? '' : '（それでも無かった）'}` }
        : {};

    return {
        結果: total > 0 ? '起点から半径内の施設（近い順・直線距離）' : '半径内に当てはまる施設が見つからなかった',
        起点: origin.label,
        半径: radiusText(usedRadius),
        ...widenedNote,
        ジャンル: genreLabel,
        見つかった数: total,
        近い順: rows.map(formatRow),
        残り: Math.max(total - rows.length, 0),
        ...(pref ? {
            こだわりの探し方: `味や系統のデータは無いので、店名に「${pref.words.join('・')}」のどれかを含む店を探した。`
                + '店名に出ていない店は入っていないので、言い切らずに「店名から分かる範囲で」と伝える',
        } : {}),
        // 名前でも見つからなかったら、ジャンルの言い方を提案できるようにする
        ...(unknown && total === 0 ? { 探せるジャンル: foodGenreNames() } : {}),
        ...(origins.length > 1 ? { 同じ名前のほかの場所: origins.slice(1).map((o) => o.label) } : {}),
    };
};

// ---------- 続けて聞かれたとき ----------

// 返事の中に施設の名前が出たか。空白・記号と大文字・小文字の違いは見ない。
// AI は長い名前を縮めることがあるので、名前の頭の6文字が出ていれば話したとみなす
const squash = (text) => String(text ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
const mentions = (reply, name) => {
    const key = squash(name).slice(0, 6);
    return key.length > 0 && reply.includes(key);
};

/**
 * 近くを探した直後の返事を見て、ヤチヨが話さなかった施設を「まだ伝えていない」に戻す。
 * 8件を渡しても返事では2〜3件にしぼるので、そのままだと残りの施設が「伝えた」扱いになり、
 * 「他の候補は？」で一度も紹介していない施設を飛ばしてしまう。戻した施設は続きの最初に出す
 * @param {string} userId
 * @param {string} reply ヤチヨの返事
 */
const noteReply = (userId, reply) => {
    const key = `${userId}:nearby`;
    const prev = userId ? lastByUser.get(key) : null;
    if (!prev?.lastRows) return;
    const text = squash(reply);
    const untold = prev.lastRows.filter((r) => !mentions(text, r.name));
    // 道具を呼んだときの「最後に使った道具」や時刻は変えない
    lastByUser.set(key, {
        ...prev,
        lastRows: null,
        held: [...untold, ...(prev.held ?? [])].sort((a, b) => a.distance - b.distance),
        shown: prev.shown - untold.length,
    });
};

/**
 * 前回調べたことの要約。毎回ヤチヨのプロンプトに入れる（会話の履歴には返事の文章しか残らず、
 * 何をどこまで調べたかが見えないと、調べ直さずに前の返事から答えてしまうため）
 * @returns {string} 覚えていなければ空文字
 */
const describeMemory = (userId) => {
    const lines = [];
    const nearby = recall(userId, 'nearby');
    if (nearby) {
        const rest = Math.max(nearby.total - nearby.shown, 0);
        lines.push(`- 近くを探した: ${nearby.originLabel}・${radiusText(nearby.searchedRadius ?? nearby.radius)}・${nearby.genreLabel}。`
            + `${nearby.total}件のうち${nearby.shown}件を伝えた（まだ伝えていないのが${rest}件）`);
    }
    const outing = recall(userId, 'outing');
    if (outing) {
        const c = outing.condition;
        lines.push(`- おでかけ先を探した: ${c.出発地}から・${c.距離感}・${c.やりたいこと.join('・')}。`
            + `${outing.ranked.length}地域のうち${outing.shown}地域を伝えた`);
    }
    if (lines.length === 0) return '';
    return [
        '【この相手と直前に調べたこと】',
        ...lines,
        '伝えていない施設や地域のことは知らない。続き・範囲・好みを聞かれたら、前の返事から答えずにツールで調べ直す（変わらない条件は省く。続きは {"more": true}）',
    ].join('\n');
};

// 「続きを見せて」の言い方
const MORE_RE = /(他|ほか)の(候補|店|お店|ところ|場所|地域)|残り|続き|もっと(見|教|知|出|ほか|他)|次の(候補|店|お店)|まだある/;
// 範囲だけの言い方（「5分くらいだと？」「500mだと」「もう少し広く」は含まない）
const RANGE_RE = /([0-9０-９.]+)\s*(分|km|ｋｍ|キロ|m|ｍ|メートル)/i;
const toHalfWidth = (t) => String(t).replace(/[０-９ｍｋ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));

/**
 * はっきりした続けての質問なら、AI の判断を待たずに呼ぶ道具と引数を返す（調べ直さずに答えてしまうのを防ぐ）。
 * 前回調べたことを覚えているときだけ。迷う言い方なら null（AI に任せる）
 *   - 「他の候補は？」「残りも見て」→ 前回の続き
 *   - 近くを探したあとの「5分くらいだと？」（範囲だけ）→ 範囲を変えて調べ直す
 *   - 近くを探したあとの「豚骨が良いな」（こだわりだけ）→ こだわりで絞る
 * @returns {{ name: string, arguments: object } | null}
 */
const planFollowUp = (userId, content) => {
    const kind = lastKind(userId);
    if (!kind) return null;
    const text = toHalfWidth(String(content ?? '').trim());
    // 長い発言は新しい相談のことが多いので、AI に任せる
    if (!text || text.length > 30) return null;
    const toolName = kind === 'nearby' ? NEARBY_TOOL.name : TOOL.name;
    if (MORE_RE.test(text)) return { name: toolName, arguments: { more: true } };
    if (kind !== 'nearby') return null;

    // 別の場所（「国立駅だと？」）や別のジャンル（「カフェは？」）を言っているなら、AI に任せる
    const otherPlace = text.match(/([^\s、。！？!?]{1,10})駅/);
    if (otherPlace && otherPlace[1] !== '') {
        const prev = recall(userId, 'nearby');
        if (!prev || !String(prev.place).includes(otherPlace[1])) return null;
    }
    const pref = preferenceOf(text);
    const { genres } = resolveGenres(text);
    const otherGenre = genres.some((g) => g.minor && g.minor !== genreOfPreference(pref)?.minor);
    if (otherGenre && !pref) return null;

    const range = text.match(RANGE_RE);
    if (range && !pref) return { name: toolName, arguments: { radius: `${range[1]}${range[2]}` } };
    if (pref && !range) return { name: toolName, arguments: { keyword: pref.label } };
    if (pref && range) return { name: toolName, arguments: { keyword: pref.label, radius: `${range[1]}${range[2]}` } };
    return null;
};

/** aiTools の形のツール */
const TOOL = {
    name: 'suggest_outing',
    description: 'おでかけ先の候補（地域と施設の例）を、施設データから探す',
    arguments: '{"from": "出発地の都道府県か市区町村", "activities": ["やりたいこと"], "distance": "近場・日帰り・遠出", "companion": "ひとり・友だち・家族・恋人", "more": false}'
        + `（やりたいことは ${activityNames()} から選ぶ。変わらない条件は省いてよい（前回の条件を使う）。`
        + '前回の続きの候補を見せるときは {"more": true} だけでよい）',
    execute: (args, ctx) => suggestOuting(args, ctx),
};

const NEARBY_TOOL = {
    name: 'search_nearby',
    description: '駅や施設の近く（半径300m〜3km）にある施設を、近い順に探す',
    arguments: '{"place": "駅名か施設名（例: 立川駅）", "genre": "探すもの（例: ご飯・焼肉・ラーメン・カフェ・ホテル・観光。3つまで並べてよい）", "keyword": "ジャンルより細かい好み（例: 豚骨・家系・味噌・つけ麺・食べ放題。外すときは なし）", "radius": "範囲（例: 500m・1km・徒歩5分）", "more": false}'
        + '（変わらない条件は省いてよい（前回の条件を使う。初めてなら半径1km・すべてのジャンル）。'
        + '前回の続きの施設を見せるときは {"more": true} だけでよい）',
    execute: (args, ctx) => searchNearby(args, ctx),
};

/** この部屋のヤチヨに足す決まり（キャラ設定のあとに入る） */
const ROOM_PROMPT = [
    '【この部屋について】',
    'ここは「おでかけ相談」の部屋。相手はおでかけ先の相談をしに来ている。',
    '- 「〜駅の近く」「〜の周辺」のように、特定の場所のまわりでお店や施設を聞かれたら、search_nearby ツールで調べてから答える',
    '- どの地域へ出かけるかを相談されたら、出発地とやりたいことを会話で聞く。距離感（近場・日帰り・遠出）とだれと行くかも分かれば聞く',
    '- 出発地とやりたいことが分かったら、suggest_outing ツールで候補を調べてから答える。聞くのは一度に1つか2つまで',
    '- 地域や施設の名前は、ツールの結果に出たものだけを話す。結果に無い名前・営業時間・料金・評判は作らない（分からないと言う）',
    '- 候補を話すときは2〜3か所にしぼり、なぜそこなのか（近さ・ジャンル・その町で多いこと）を一言ずつ添える',
    '- search_nearby の genre には、相手の言ったこと（「お肉」「ラーメンかカフェ」など）をそのまま渡してよい。radius も「徒歩5分」のようにそのまま渡してよい',
    '- 範囲（「5分くらい」「もっと広く」）・探すもの・場所が変わったときや、「他の候補」「もっと」と言われたときは、前の返事から答えず、必ずもう一度ツールを呼ぶ。変わらない条件は省く。続きは {"more": true}',
    '- ツールの結果の「残り」が0なら、ほかの候補は無いと伝え、範囲を広げるか探すものを変えることを提案する',
    '- 「豚骨」「家系」「味噌」「食べ放題」のようなジャンルより細かい好みは、search_nearby の keyword に入れる。施設のデータに味の情報は無く店名から探すので、結果は「店名から分かる範囲で」と伝える',
    '- 「ピザ」「カレー」のような料理の名前は、genre にそのまま渡す（店名から探す）。結果に出た店の名前から答え、前の返事の候補だけを見て「無い」と言わない',
    '- 施設のデータは名前・ジャンル・場所だけ。デリバリー・窯焼き・営業時間・席・値段のような、データで分からない条件で絞ろうと提案しない',
    '- 結果に「範囲を広げた」があれば、最初の範囲には無かったことと、どこまで広げたかを伝える',
    '- ツールの仕組みや探し方（名前で探した・ジャンルの指定など）は話さない。見つからなかったときは、結果の「探せるジャンル」から近いものを1〜2個提案して聞き返す',
    '- 相談でない雑談には、いつもどおり話してよい',
].join('\n');

module.exports = {
    TOOL, NEARBY_TOOL, ROOM_PROMPT, suggestOuting, searchNearby, parseArgs, resolveOrigin, matchOption, resolveGenre, resolveGenres, resolveRadius,
    describeMemory, planFollowUp, noteReply, preferenceOf, PREFERENCES,
    _forget: () => lastByUser.clear(),
};
