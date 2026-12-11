// PM2 で Bot を常駐させる設定（npm run pm2:start）
module.exports = {
    apps: [
        {
            name: 'kaguya-bot',
            script: 'src/bot.js',
            // ログの各行に時刻を付ける（いつ落ちたかをたどれるように）
            time: true,
            // 続けて落ちたときは、再起動までの間隔を 0.1秒から少しずつ延ばす
            exp_backoff_restart_delay: 100,
        },
    ],
};
