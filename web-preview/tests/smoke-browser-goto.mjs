// SPDX-License-Identifier: GPL-3.0-or-later

import { Page } from "./lib/browser.mjs";
import { createRun } from "./lib/harness.mjs";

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
    const error = await page.goto(url).catch((e) => e);
    run.eq(calls.urls.length, 5, "持续中止时，首次导航之后最多重发 4 次");
    run.check(
        /重发 4 次.*net::ERR_ABORTED.*about:blank/.test(error?.message),
        `用完重发次数时应报告次数、错误和最后网址，实得 ${error?.message}`,
    );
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

run.finish();
