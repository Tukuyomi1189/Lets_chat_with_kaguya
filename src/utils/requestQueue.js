// LLM へのリクエストを1件ずつ順番に処理するキュー。
// ローカルの KoboldCpp は同時に1つずつしか返事を作れないので、届いた順に並べて待たせる

class RequestQueue {
    constructor() {
        this.queue = [];
        this.processing = false;
    }

    /** fn を順番に実行し、その結果を返す */
    enqueue(fn) {
        return new Promise((resolve, reject) => {
            this.queue.push({ fn, resolve, reject });
            this._process();
        });
    }

    async _process() {
        if (this.processing) return;
        this.processing = true;
        while (this.queue.length > 0) {
            const { fn, resolve, reject } = this.queue.shift();
            try {
                resolve(await fn());
            } catch (err) {
                reject(err);
            }
        }
        this.processing = false;
    }

    /** 順番待ちの数（実行中のものは含まない） */
    get pending() {
        return this.queue.length;
    }

    /** 実行中か順番待ちがあるか */
    get busy() {
        return this.processing || this.queue.length > 0;
    }
}

module.exports = new RequestQueue();
