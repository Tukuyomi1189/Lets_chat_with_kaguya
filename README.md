# かぐやとおしゃべりしよう！ サンプル Bot

同人誌「かぐやとおしゃべりしよう！」「かぐやとおしゃべりしよう！2」で作る Discord Bot（コピーかぐや）のコードです。

## 使い方

```sh
npm install
cp .env.example .env   # BOT_TOKEN を書く
npm start
```

- `src/data/ai_channels.json` に、AI と会話するチャンネルのIDを書きます。
- AI の返事には、同じ PC で動かした KoboldCpp（ポート 5001）を使います。
