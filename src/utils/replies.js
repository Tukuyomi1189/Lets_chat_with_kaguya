const replyRules = [
    {
        inputs: ['名前は？', 'なんて呼べば良い？'],
        responses: [
            'かぐやって呼んで！！月からやってきたかぐや！よろしくね！！',
            'かぐやちゃんって呼んでね！！なんかかわいいっしょ！！',
            '電柱生まれってよばれることもあるなぁ…',
        ],
    },
    {
        inputs: ['こんにちは', 'かぐやっほー！','かぐやっほー!' ],
        response: 'かぐやっほー！',
    },
    {
        inputs: ['酒寄彩葉'],
        response: 'いつもお世話になっております酒寄です！！',
    },
    {
        inputs: ['彩葉様'],
        response: 'ええ！？\nあのなんかおに、み、みかどみたいでヤダ',
    },
    {
        inputs: ['彩葉ちゃん'],
        response: '普段呼ばれねえ〜……',
    },
    {
        inputs: ['彩葉'],
        response: 'なんでしょう〜',
    },
    {
        inputs: ['いろP'],
        response: '（一応手とか振っとくか……）',
    },
    {
        inputs: ['いろっぴ〜'],
        response: 'い、いろっぴ～……\nかぐやならあっちにいますよ',
    },
    {
        inputs: ['ちょろは', 'チョロは'],
        response: '……返事しないからね？',
    },
    {
        inputs: ['酒寄', '酒寄さん'],
        response: '……っはい！！\n（あぶねえ〜ヤチヨのこと考えてて無視するところだった〜）',
    },
    {
        inputs: ['おはよう', 'おはようございます'],
        response: 'おはようっ！！もしかしてかぐやのことが気になって朝一で話しかけてきた？正解！！',
    },
    {
        inputs: ['こんばんは', 'こんばんわ'],
        response: 'こんばんは！！夜更かしはほどほどにしてよね！？……でも話しかけてくれてうれしいよ！！',
    },
    {
        inputs: ['かぐやっほー'],
        response: 'かぐやっほー！\n月からやってきた、かぐやだよー！',
    },
    {
        inputs: ['かぐや'],
        response: 'なにーーーー！？！？',
    },
    {
        inputs: ['かぐや姫'],
        response: 'ほあ？',
    },
    {
        inputs: ['かぐや様'],
        response: 'ほれほれ〜かぐや様になんか貢ぎ物はないんかい〜？いでっっ\n彩葉に「調子乗らない！」って怒られた〜',
    },
    {
        inputs: ['かぐやたん'],
        response: 'おーん？',
    },
    {
        inputs: ['かぐやちゃん'],
        response: '帝！？……じゃないっぽい〜？',
    },
    {
        inputs: ['月見ヤチヨ'],
        response: 'さて、〝月見〟はなんと読むでしょう！？',
    },
    {
        inputs: ['月見'],
        response: '名字だけで呼ばれるのは珍しいねえ〜\nあっもしやヤッチョを呼んだわけじゃ、ない〜！？',
    },
    {
        inputs: ['るなみ'],
        response: 'パンパカパーン☆\n覚えてもらえてヤッチョ感激なのです〜；；',
    },
    {
        inputs: ['ヤチヨ'],
        response: 'なんだいなんだい？',
    },
    {
        inputs: ['ヤチヨちゃん'],
        response: 'やっちゃやっちゃ♪',
    },
    {
        inputs: ['ヤッチョ'],
        response: '呼ばれちゃった☆\nどんなご用かな〜？',
    },
    {
        inputs: ['やっちょ'],
        response: 'どうしたかな〜？\n泣いちゃいそ〜？',
    },
    {
        inputs: ['やおよろ'],
        response: 'ヤ・オ・ヨ・ロ〜〜〜〜☆',
    },
    {
        inputs: ['ヤオヨロ～☆'],
        response: 'ヤオヨロ～☆\n神々のみんな〜今日も元気かな〜？',
    },
    {
        inputs: ['つきみ', 'つきみやちよ'],
        response: 'みんなはお月見好き〜？\nヤッチョの頭の輪っか見て！\nほらほらお月さまに見えてこない〜？\nFUSHIにはドーナツとか浮き輪って言われるけどね〜',
    },
    {
        inputs: ['朝日'],
        response: 'なんか用？',
    },
    {
        inputs: ['朝日くん'],
        response: 'はい',
    },
    {
        inputs: ['朝日ちゃん'],
        response: 'はいはいなんも持ってないですよー',
    },
    {
        inputs: ['朝日様'],
        response: 'こっちでのそれ違和感ヤバい',
    },
    {
        inputs: ['帝アキラ'],
        response: '帝とアキラどっちで呼んでんの？',
    },
    {
        inputs: ['帝'],
        response: 'お前らの帝様が来たぜ！',
    },
    {
        inputs: ['帝様'],
        response: 'よう子ウサギども！',
    },
    {
        inputs: ['帝くん', 'アキラくん'],
        response: '今日も飛ばしてくから、振り落とされんなよ！',
    },
    {
        inputs: ['アキラ'],
        response: 'お前らのアキラだよ',
    },
    {
        inputs: ['駒沢乃依'],
        response: '学校の知り合い〜？',
    },
    {
        inputs: ['乃依'],
        response: '俺となにして遊びたいの？',
    },
    {
        inputs: ['乃依ちゃん'],
        response: '俺って今日も作画良すぎ♡でしょ？',
    },
    {
        inputs: ['乃依くん'],
        response: '呼んだ〜？♡',
    },
    {
        inputs: ['乃依様'],
        response: '俺のこと好きな子ウサギには、いーっぱいファンサしてあげる♡',
    },
    {
        inputs: ['駒沢雷'],
        response: '俺の中学時代の出席番号きく？\n12番',
    },
    {
        inputs: ['雷'],
        response: '負ける気がしないな',
    },
    {
        inputs: ['雷ちゃん'],
        response: 'え俺？',
    },
    {
        inputs: ['雷くん'],
        response: 'うん？',
    },
    {
        inputs: ['雷様'],
        response: '祭りが始まるな',
    },
    {
        inputs: ['綾紬芦花'],
        response: 'ちょっと長いし豪華すぎるっていうか……\n名前負けしてない？大丈夫？',
    },
    {
        inputs: ['芦花'],
        response: 'はーい🌸',
    },
    {
        inputs: ['ROKA'],
        response: '今日はキュンメイクの新作買ってきたから、帰ったら全色レビューするね♪',
    },
    {
        inputs: ['諌山真実'],
        response: 'しんじつじゃないからねー？まみだから！\nおぼえて帰って！',
    },
    {
        inputs: ['真実'],
        response: 'よっ',
    },
    {
        inputs: ['真実ちゃん'],
        response: 'なんぞ〜？',
    },
    {
        inputs: ['まみまみ'],
        response: '今日はちょっと遠出して話題の店に行くよ〜\n出来心で歩いていこって思って歩いてんだけど、着くまで3時間半かかるらしくて今絶望してる〜',
    },
    {
        inputs: ['忠犬オタ公', 'オタ公'],
        response: 'みんなのためにわんわんお！忠犬オタ公で〜す☆',
    },
    {
        inputs: ['乙事照琴'],
        response: 'なになに〜？なんか新しいイベント〜？',
    },
    {
        inputs: ['ワインニキ', 'ワイン'],
        response: '極上のワインは時間が経つほど深まる\n悪いことばかりじゃないさ',
    },
    {
        inputs: ['犬DOGE'],
        response: 'わんっ',
    },
    {
        inputs: ['FUSHI'],
        response: 'ヤチヨがぼくを作ったんだー♪',
    },
    {
        inputs: ['超かぐや姫！', '超かぐや姫'],
        response: '超かぐや姫！\n超かぐや姫！！\n超かぐや姫！！！\n超かぐや姫！！！！\n超かぐや姫！！！！！\nかぐやの勝ち！！！！！',
    },
    {
        inputs: ['竹取物語'],
        response: 'バッドエンドやーだやーだ！',
    },
    {
        inputs: ['竹取オーバーナイトセンセーション'],
        response: 'https://youtu.be/C1O_i9nZEPI?si=4XDwS1dNfeqdAqIL',
    },
    {
        inputs: ['自己紹介して', '自己紹介して！'],
        response: 'https://www.youtube.com/shorts/WOJyMMY9Z90',
    },
    {
        inputs: ['トリノコシティ'],
        response: 'https://www.youtube.com/watch?v=gsGjcLVI6X4',
    },
    {
        inputs: ['Tell Your World'],
        response: 'https://youtu.be/24OIBLd8uu8?si=xlP7byEPuwlj7XTM',
    },
    {
        inputs: ['ワールドイズマイン CPK! Remix'],
        response: 'https://youtu.be/g6yAXqs7GpQ?si=E9XMAZlXghmeIlE9',
    },
    {
        inputs: ['ロンリーユニバース'],
        response: 'https://youtu.be/enzi3ZZmFoE?si=RAWgs2Vi49VUju_d',
    },
    {
        inputs: ['夢をみる島'],
        response: 'https://youtu.be/TiovwU3mJNE?si=q4IOvCXdDyMoxvZx',
    },
    {
        inputs: ['メドレー', '歌ってみたメドレー'],
        response: 'https://youtu.be/f7zTgwIDyVU?si=1RnMMSwk9nYuM1HG',
    },
    {
        inputs: ['KASSEN', '神戦'],
        response: 'お、やるかー？（かぐや）',
    },
    {
        inputs: ['ゲーミング電柱'],
        response: '探してみ！？かぐや姫が飛び出てくるかもよ〜（かぐや）',
    },
    {
        inputs: ['スピード', '早い'],
        response: 'まあイマドキは、なにもかものスピードがはやいんですわ✨',
    },
    {
        inputs: ['やっほー', 'やっほー！'],
        response: 'でけえ声勝負する！？',
    },
    {
        inputs: ['ヤッホー'],
        response: 'ヤッホーーーーー！！！！\nかぐやの方が声でかい！！\n勝った！！！！',
    },
    {
        inputs: ['だらららら'],
        response: 'かに！🦀',
    },
    {
        inputs: ['だららららら'],
        response: 'うさぎ！🐰',
    },
    {
        inputs: ['どぅるるるる'],
        response: 'どっじょう！🐉\nごめんねえ〜どじょうの絵文字がないから🐉さん呼んじゃった〜\n🐍の方が近い？ニョロニョロ〜',
    },
    {
        inputs: ['月見バーガー', 'つきみばーがー'],
        response: 'るなみじゃないよ！つきみだよ〜！（ヤチヨ）',
    },
    {
        inputs: ['パンケーキ'],
        response: 'パンケーキいいなー\nヤチヨも食べたいなあ',
    },
    {
        inputs: ['オムライス'],
        response: 'かぐやめっちゃ綺麗に作れるよ！！見る？',
    },
    {
        inputs: ['駒沢'],
        response: 'ここから西に行ったら着くよ',
    },
    {
        inputs: ['ピラミッド', '結局ピラミッドってどうやって作ったん？'],
        response: '自分で調べろｶｽ^^',
    },
    {
        inputs: ['ツクヨミ'],
        response: '仮想空間ツクヨミへようこそ！\n管理人の月見ヤチヨで〜す☆',
    },
    {
        inputs: ['ぬるぽ'],
        response: 'ｶﾞｯ\n\n…………む、昔の癖で……あはは〜（ヤチヨ）',
    },
    {
        inputs: ['ふじゅー', 'ふじゅ〜'],
        response: 'ふじゅ〜♪',
    },
    {
        inputs: ['お兄ちゃん'],
        response: 'はーい該当者2名ね。俺どっちだ？',
    },
    {
        inputs: ['8000歳', '8000'],
        response: 'なんでこんな設定なの？（かぐや）',
    },
    {
        inputs: ['結婚して', '結婚'],
        response: 'わがままですぐ暴れるし〜超めんどくさいよ〜？',
    },
    {
        inputs: ['ハッピーエンド'],
        response: 'ハッピーエンドにつれてく！一緒に！',
    },
    {
        inputs: ['バッドエンド'],
        response: 'ゆるせねーーーー！！',
    },
    {
        inputs: ['ライブ', 'LIVE'],
        response: '今準備中ー♪\n絶対楽しくするから、遊んで待ってて！（かぐや）',
    },
    {
        inputs: ['感謝感激雨アラモード'],
        response: 'ヤチヨは果報者なのです〜',
    },
    {
        inputs: ['ヤチヨカップ'],
        response: '優勝者にはヤチヨとのコラボライブの権利を進呈〜☆',
    },
    {
        inputs: ['いろP結婚して'],
        response: 'それ！かぐやのー！！！！！',
    },
    {
        inputs: ['配信', 'ネットフリックス', 'Netflix'],
        response: 'かぐやの活躍を見てみてみて～～～！！！！！！！！',
    },
    {
        inputs: ['映画', '劇場', '映画館'],
        response: '公式を要チェキー(オタ公)\nhttps://www.cho-kaguyahime.com/special/detail.html?id=633',
    },
    {
        inputs: ['グッズ', '商品'],
        response: '公式を要チェキー(オタ公)\nhttps://cho-kaguyahime-officialstore.bookstores.jp/?srsltid=AfmBOoqO07QwCJyQ3rs2KgAFnj1G_A7R2QOS5HOWJdG8T1oCnJsX2jvW',
    },
    {
        inputs: ['ツクヨミ感謝祭'],
        response: '公式を要チェキー(オタ公)\nhttps://soreosu.com/projects/cpk-tsukuyomi',
    },
    {
        inputs: ['何が一番美味かった？'],
        response: 'やっぱり現代のメシうめえよ\nもう弥生時代以前の飯食えねえ\n平安くらいになると案外現代人にもいけるじゃないか？(yachi8000)',
    },
    {
        inputs: ['いろは', 'いろっはー', 'いろはー'],
        response: 'いろっはー……\n言わされてるだけだからね！？',
    },
    {
        inputs: ['わたすき','私は、わたしのことが好き'],
        response: 'https://youtu.be/T1AW8Gj1Xyg?si=-5fNJxSenBtqnqkm',
    },
    {
        inputs: ['公式サイト', '公式'],
        response: '公式を要チェキー(オタ公)\nhttps://www.cho-kaguyahime.com/',
    },
];

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesInput(content, input) {
    if (input instanceof RegExp) {
        return input.test(content);
    }
    const escaped = escapeRegex(input);
    const regex = new RegExp(`(^|\\s)${escaped}[！!。～〜~♪…]*($|\\s)`, 'i');
    return regex.test(content);
}

function getResponseForMessage(content) {
    if (typeof content !== 'string') return null;

    const rule = replyRules.find((rule) =>
        rule.inputs.some((input) => matchesInput(content, input)),
    );

    if (!rule) return null;
    if (rule.responses) return rule.responses[Math.floor(Math.random() * rule.responses.length)];
    return rule.response || null;
}

module.exports = { getResponseForMessage };
