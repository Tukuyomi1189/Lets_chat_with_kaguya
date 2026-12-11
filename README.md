# かぐやとおしゃべりしよう！ サンプル Bot

同人誌「かぐやとおしゃべりしよう！」「かぐやとおしゃべりしよう！2」で作る Discord Bot（コピーかぐや）のコードです。

## Discord アプリ（Bot）を用意する

1. [Discord Developer Portal](https://discord.com/developers/applications) で「New Application」を押し、アプリを作ります。
2. 「Bot」のページで「Reset Token」を押してトークンを発行し、`.env` の `BOT_TOKEN` に書きます。
   同じページの「Privileged Gateway Intents」で「MESSAGE CONTENT INTENT」をオンにします（発言の中身を読むため）。
3. 「OAuth2」→「URL Generator」で SCOPES の `bot` にチェックを入れ、BOT PERMISSIONS で次を選びます。
   - View Channels / Send Messages / Read Message History / Embed Links
4. 一番下にできた URL をブラウザで開き、Bot を入れるサーバーを選んで「認証」します。

## 使い方

```sh
npm install
cp .env.example .env   # BOT_TOKEN を書く
npm start
```

- `src/data/channel_map.json` に、AI と会話するチャンネルのIDと、そこで話すキャラを書きます（ch3 までは `src/data/ai_channels.json`）。
- AI の返事には KoboldCpp を使います。`scripts/start-koboldcpp.bat` の `KOBOLDCPP` を koboldcpp.exe の場所に、
  `models/*.kcpps` の `model` / `model_param` をモデルファイル（.gguf）の場所に書き換えてから起動してください。
- 常駐させるときは PM2 を使います（`npm install -g pm2` のあと `npm run pm2:start`）。

## モデル

| 設定ファイル | モデル | 目安の VRAM |
|---|---|---|
| `models/qwen38-27b-q3.kcpps` | Qwen3.8-27B-UD-Q3_K_XL（約13.1GB） | 16GB |
| `models/qwen3-14b-q4.kcpps` | Qwen3-14B-Q4_K_M（約8.5GB。前作で使ったモデル） | 12GB |

使うモデルは `.env` の `LLM_CHAT_MODEL` で選びます。

## 章ごとの状態

本の各章の終わりの状態にタグを付けています（`git checkout ch3` など）。

| タグ | 内容 |
|---|---|
| `v1` | 前作「かぐやとおしゃべりしよう！」の終わり |
| `ch2` | 酒寄家の今は…／前作のおさらい！コピーかぐやの仕組み（前作からの変更点：モデルの指定、KoboldCpp のルーターモード、PM2） |
| `ch3` | かぐやのまねっこ～／かぐやともっと自然に話そう（会話の履歴、長期記憶、プロンプトの組み立て、言い回しの重複を抑える設定、評価スクリプト） |
| `ch4` | 彩葉とおしゃべりしよう！（キャラ設定の切り出し、キャラカードの取り込み、チャンネルとキャラの対応表、Webhook） |

## 会話の評価（第3章）

同じ台本で会話させて、書き出し・締め・言い回しの重複率を数えます。結果は `data/chat-eval/` に出ます。

```sh
npm run eval -- --label current           # 今の方式
npm run eval -- --legacy --label legacy   # 前作の方式（プロンプトと今の発言だけ）
```

評価の台本（`scripts/chat-eval-cases.json`）には、かぐや・彩葉・ヤチヨの3人分があります。`--character` でキャラを選べます。

```sh
npm run eval -- --character iroha,yachiyo --label ch4
```

## キャラを増やす（第4章）

1. `characters/<キー>.json` を作ります（キーは英小文字。例：`iroha`）。

   | 項目 | 内容 |
   |---|---|
   | `name` | 表示名 |
   | `description` | キャラ設定（システムプロンプトの先頭になる） |
   | `examples` | 返答例（`input` と `response` の組） |
   | `avatar_url` | Webhook で使うアイコンの URL。空なら Webhook を作ったときのアイコン |
   | `st_png_path` | SillyTavern のキャラカード（PNG）の場所。`!importchar` で使う |

2. `src/data/channel_map.json` に、チャンネルIDとキーを書きます。書き換えると再起動しなくても読み直します。

   ```json
   { "123456789012345678": { "character": "iroha" } }
   ```

3. キャラの名前とアイコンで返事させるときは、そのチャンネルに Webhook を作り、`.env` の `WEBHOOK_<キーの大文字>`（例：`WEBHOOK_IROHA`）に URL を書きます。

SillyTavern でキャラカードを作ったら、サーバーの管理者が `!importchar <キー>` を送ると、カードの説明が `description` に入ります（`examples` などはそのまま残ります）。
