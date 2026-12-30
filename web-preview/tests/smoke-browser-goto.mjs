// SPDX-License-Identifier: GPL-3.0-or-later

import net from "node:net";
import { mock } from "node:test";
import { runInNewContext } from "node:vm";
import {
    GOTO_BACKOFF_MAX_MS,
    GOTO_BACKOFF_START_MS,
    GOTO_BACKOFF_STEP_MS,
    GOTO_MAX_RETRIES,
    Page,
} from "./lib/browser.mjs";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { isUnsafePort, startStaticServer } from "./lib/static-server.mjs";

const run = createRun("browser-goto");
const url = "http://127.0.0.1:8080/web-preview/index.html";
const blank = { url: "about:blank", loaderId: "blank" };
const aborted = { loaderId: "未提交的 loader", errorText: "net::ERR_ABORTED" };

function fakePage(navigate, initialFrame = blank) {
    const ws = new EventTarget();
    const calls = { urls: [], evaluated: [] };
    let frame = initialFrame;
    let nextFrame;
    let sawOldFrame = false;
    ws.send = (message) => {
        const { id, method, params } = JSON.parse(message);
        let result;
        switch (method) {
            case "Page.getFrameTree":
                // 模拟导航应答先到，随后才提交新文档。
                if (nextFrame && sawOldFrame) {
                    frame = nextFrame;
                    nextFrame = undefined;
                }
                sawOldFrame = !!nextFrame;
                result = { frameTree: { frame } };
                break;
            case "Page.navigate": {
                calls.urls.push(params.url);
                const reply = navigate(calls.urls.length);
                if (!reply) return;
                ({ result, nextFrame } = reply);
                frame = reply.frame ?? frame;
                break;
            }
            case "Runtime.evaluate":
                calls.evaluated.push(frame.url);
                result = { result: { value: true } };
                break;
            default:
                throw new Error(`意外的 CDP 命令：${method}`);
        }
        ws.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ id, result }) }));
    };
    return { page: new Page(ws), calls };
}

{
    const { page, calls } = fakePage((attempt) =>
        attempt === 1
            ? { result: aborted }
            : { result: { loaderId: "preview" }, nextFrame: { url, loaderId: "preview" } },
    );
    await page.goto(url);
    run.eq(calls.urls, [url, url], "首次中止且仍在 about:blank 时，应重发同一网址");
    run.eq(calls.evaluated, [url], "收到成功应答后，确认新 loader 再读 readyState");
}

{
    const { page, calls } = fakePage((attempt) =>
        attempt === 1
            ? { result: aborted, frame: { ...blank, loaderId: "initial-document" } }
            : { result: { loaderId: "preview" }, nextFrame: { url, loaderId: "preview" } },
    );
    await page.goto(url);
    run.eq(calls.urls, [url, url], "中止后即使换了 loader，仍在 about:blank 也应重发");
    run.eq(calls.evaluated, [url], "应在重发成功后读取目标文档的 readyState");
}

{
    const redirected = `${url}?redirected=1`;
    const { page, calls } = fakePage(() => ({
        result: aborted,
        frame: { url: redirected, loaderId: "preview" },
    }));
    await page.goto(url);
    run.eq(calls.urls, [url], "中止后若已提交新 loader，应直接等文档就绪");
    run.eq(calls.evaluated, [redirected], "应读取实际提交的文档");
}

{
    const before = { url, loaderId: "preview" };
    const { page, calls } = fakePage(
        () => ({ result: aborted, frame: { ...before, urlFragment: "#details" } }),
        before,
    );
    const target = `${url}#details`;
    await page.goto(target);
    run.eq(calls.urls, [target], "中止后若地址已到目标，即使 loader 相同也应直接等文档就绪");
}

{
    const { page, calls } = fakePage(() => ({ result: aborted }));
    const timer = mock.method(globalThis, "setTimeout");
    try {
        const error = await page.goto(url).catch((e) => e);
        run.eq(calls.urls.length, GOTO_MAX_RETRIES + 1, `持续中止时，首次导航之后最多重发 ${GOTO_MAX_RETRIES} 次`);
        run.check(
            new RegExp(`重发 ${GOTO_MAX_RETRIES} 次.*net::ERR_ABORTED.*about:blank`).test(error?.message),
            `用完重发次数时应报告次数、错误和最后网址，实得 ${error?.message}`,
        );
        // 假 CDP 的应答同步返回，命令定时器用的是长时限，只取短退避定时器。
        const backoffs = timer.mock.calls.map(({ arguments: [, ms] }) => ms).filter((ms) => ms <= GOTO_BACKOFF_MAX_MS);
        run.eq(
            backoffs,
            Array.from({ length: GOTO_MAX_RETRIES + 1 }, (_, retry) =>
                Math.min(GOTO_BACKOFF_START_MS + GOTO_BACKOFF_STEP_MS * retry, GOTO_BACKOFF_MAX_MS),
            ),
            "每次中止后的退避应按步长递增，并受上限约束",
        );
    } finally {
        timer.mock.restore();
    }
}

{
    const { page, calls } = fakePage(() => ({ result: aborted }));
    const start = Date.now();
    const error = await page.goto(url, { timeout: 100 }).catch((e) => e);
    const elapsed = Date.now() - start;
    run.eq(calls.urls, [url], "剩余时限不足以等完退避时，不应重发");
    run.check(elapsed < 500, `退避等待应受总时限约束，实际用时 ${elapsed} ms`);
    run.check(
        /重发 0 次.*net::ERR_ABORTED.*about:blank.*超时/.test(error?.message),
        `超时时应保留中止诊断，实得 ${error?.message}`,
    );
}

{
    const timeout = 100;
    let now = 0;
    const { page, calls } = fakePage(() => {
        now++;
        return { result: aborted };
    });
    const clock = mock.method(Date, "now", () => now);
    const setTimer = globalThis.setTimeout;
    const timer = mock.method(globalThis, "setTimeout", (callback, ms) => {
        // 首次导航耗时 1 ms，模拟随后的退避计时器提前 1 ms 唤醒。
        if (ms !== timeout - 1) return setTimer(callback, ms);
        return setTimer(() => {
            now = timeout - 1;
            callback();
        }, 0);
    });
    try {
        const error = await page.goto(url, { timeout }).catch((e) => e);
        run.eq(calls.urls, [url], "退避提前醒来且只剩 1 ms 时，不应重发");
        run.check(
            /重发 0 次.*net::ERR_ABORTED.*about:blank.*超时/.test(error?.message),
            `提前醒来后按超时报错时应保留中止诊断，实得 ${error?.message}`,
        );
    } finally {
        timer.mock.restore();
        clock.mock.restore();
    }
}

{
    const { page, calls } = fakePage(() => ({ result: { errorText: "net::ERR_CONNECTION_REFUSED" } }));
    const error = await page.goto(url).catch((e) => e);
    run.eq(calls.urls, [url], "其他导航错误应直接抛出");
    run.check(error?.message.includes("net::ERR_CONNECTION_REFUSED"), "应保留浏览器返回的错误");
}

{
    const { page } = fakePage(() => undefined);
    const error = await page.goto(url, { timeout: 100 }).catch((e) => e);
    run.check(
        /重发 0 次.*about:blank.*CDP Page.navigate 超时/.test(error?.message) && page.pending.size === 0,
        "CDP 命令无应答时也应受导航时限约束，并清理待处理命令",
    );
}

{
    const page = new Page(new EventTarget());
    let now = 0;
    let navigationMs = 20000;
    const clock = mock.method(Date, "now", () => now);
    const waitFor = mock.method(page, "waitFor");
    const evalTimeouts = [];
    page.goto = async (_, { timeout }) => {
        run.eq(timeout, 30000, "导航最多可用完整的首屏时限");
        now += navigationMs;
    };
    page.eval = async (_, timeout) => {
        evalTimeouts.push(timeout);
        return true;
    };
    try {
        await page.openPreview(url);
        run.eq(waitFor.mock.calls[0].arguments[1].timeout, 10000, "导航用掉 20 秒后，只剩 10 秒等首个快照");
        run.eq(evalTimeouts, [10000, 10000], "读取快照状态、等字体的 CDP 命令也应受剩余时限约束");

        navigationMs = 30000;
        const error = await page.openPreview(url).catch((e) => e);
        run.check(
            /等待超时.*首个快照.*导航/.test(error?.message) && waitFor.mock.callCount() === 1,
            `导航用完时限应直接按超时报错，实得 ${error?.message}`,
        );
    } finally {
        clock.mock.restore();
    }
}

{
    const page = new Page(new EventTarget());
    const bootError = "首个快照无法读取";
    let reads = 0;
    page.goto = async () => {};
    page.eval = async (expression) =>
        runInNewContext(expression, {
            document: {
                getElementById(id) {
                    if (id !== "frame") throw new Error(`意外的元素 ID：${id}`);
                    // 第二次读取时让页面就绪，方便在实现误入下一轮时立即发现。
                    const dataset = ++reads === 1 ? { bootError } : { ready: "1" };
                    return { contentDocument: { documentElement: { dataset } } };
                },
            },
        });
    const error = await page.openPreview(url).catch((e) => e);
    run.check(
        error?.message.includes(bootError) && reads === 1,
        `读到 bootError 应在首次轮询就报出原文，实得 ${error?.message}`,
    );

    reads = 0;
    await page.openPreview(url, { allowBootError: true });
    run.eq(reads, 1, "允许启动错误时，读到 bootError 即可结束等待");
}

// 快照到了、字体还在加载：等字体落定才算打开，不然紧接着量到的高度会差一两个像素
{
    const page = new Page(new EventTarget());
    let settle;
    const fonts = { ready: new Promise((resolve) => (settle = resolve)) };
    const contentDocument = { documentElement: { dataset: { ready: "1" } }, fonts };
    page.goto = async () => {};
    page.eval = async (expression) =>
        runInNewContext(expression, { document: { getElementById: () => ({ contentDocument }) } });
    let opened = false;
    const done = page.openPreview(url).then(() => (opened = true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    run.eq(opened, false, "字体还在加载时不算打开");
    settle();
    await done;
    run.eq(opened, true, "字体落定后才算打开");
}

// 系统分到浏览器禁用的端口时，静态服务器要换一个
{
    run.eq([5060, 6667, 8080, 50123].map(isUnsafePort), [true, true, false, false], "认得出浏览器禁用的端口");
    const real = net.Server.prototype.address;
    let asked = 0;
    const listen = mock.method(net.Server.prototype, "listen");
    const address = mock.method(net.Server.prototype, "address", function () {
        return asked++ === 0 ? { port: 5060 } : real.call(this);
    });
    const server = await startStaticServer(repoRoot());
    address.mock.restore();
    run.eq(listen.mock.callCount(), 2, "第一次分到 5060：重新监听一次");
    listen.mock.restore();
    run.check(!isUnsafePort(Number(new URL(server.url).port)), "最后用的端口浏览器能打开");
    run.eq((await fetch(`${server.url}/web-preview/index.html`)).status, 200, "换端口后照常提供页面");
    await server.close();
}

run.finish();
