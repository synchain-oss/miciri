// SPDX-License-Identifier: GPL-3.0-or-later
//
// 左栏信号药丸的版面（无头浏览器）：窗口按设计盒大小（1120×700），中、英、法三种语言各把药丸的每种状态翻一遍，核对
//   ① 药丸的右缘不超过左栏卡头的内容区（药丸是不换行的行内弹性盒，字一长就直接顶出去、悬在卡片外；
//      通用的版面判读只管裁切、溢出自己的盒子与相互压住，管不到这一种）；
//   ② 药丸的左缘与卡头标签（“输入”）的文字之间留得出空隙，不压住；
//   ③ 药丸的字高不超过一行（不折行）；
//   ④ 页上每个药丸（左栏的、连接页右侧“请出声测试麦克风”那种）都在所在面板的内容区里，不顶进面板的内边距。
// 状态：等待（idle）、没收到音频、全零、极低噪声、信号正常（单声道）、立体声只有左或右一个声道有声音、两个声道相位相反。
// 没有浏览器时整套跳过（退出码 2），不是通过。
//
// 用法：node web-preview/tests/smoke-pill-page.mjs [仓库根]

import { createRun, repoRoot } from "./lib/harness.mjs";
import { NO_BROWSER_HINT, findBrowser, launchBrowser } from "./lib/browser.mjs";
import { startStaticServer } from "./lib/static-server.mjs";

const ROOT = repoRoot();
const run = createRun("左栏药丸版面");
if (!findBrowser()) run.skip(NO_BROWSER_HINT);

const FD = "document.getElementById('frame').contentDocument";
const M = "window.__MICIRI_MOCK__";
const WIN = { width: 1120, height: 700 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 药丸的几何：右缘、卡头内容区的右缘、卡头标签文字的右缘、药丸的左缘与高度，都是设计盒里的 px。 */
export function pillGeometry(page) {
    return page.eval(`(() => {
        const d = ${FD};
        const pill = d.querySelector('[data-part="signal-pill"]');
        const head = pill.parentElement;
        const cs = d.defaultView.getComputedStyle(head);
        const hr = head.getBoundingClientRect();
        const pr = pill.getBoundingClientRect();
        const label = head.firstElementChild;
        const range = d.createRange();
        range.selectNodeContents(label);
        const labelRight = Math.max(...[...range.getClientRects()].map((r) => r.right), -1e9);
        const lineH = parseFloat(d.defaultView.getComputedStyle(pill).lineHeight) || 0;
        return {
            text: pill.textContent.trim(),
            left: pr.left,
            right: pr.right,
            height: pr.height,
            limit: hr.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth),
            labelRight,
            lineH,
        };
    })()`);
}

/**
 * 页面上每个可见的药丸（.sc-pill）相对它所在面板内容区（往上数第一个有左右内边距的祖先，扣掉内边距与边框）的左右缘。
 * 不换行的药丸字一长就会顶进面板的内边距、贴到面板边上，通用版面判读（裁切、溢出自己的盒子、压住别的字）看不出来。
 */
export function pillBoxes(page) {
    return page.eval(`(() => {
        const d = ${FD};
        const w = d.defaultView;
        const out = [];
        for (const pill of d.querySelectorAll(".sc-pill")) {
            if (pill.closest("[hidden], .sr")) continue;
            const pr = pill.getBoundingClientRect();
            if (pr.width < 1) continue;
            let box = null;
            for (let a = pill.parentElement; a && !box; a = a.parentElement) {
                const cs = w.getComputedStyle(a);
                const pl = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
                const pr2 = parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth);
                if (pl + pr2 > 0) {
                    const r = a.getBoundingClientRect();
                    box = { boxLeft: r.left + pl, boxRight: r.right - pr2 };
                }
            }
            if (box) out.push({ text: pill.textContent.trim(), left: pr.left, right: pr.right, ...box });
        }
        return out;
    })()`);
}

/** 判读：药丸伸出面板内容区的，每个一行；空表是通过。 */
export function pillBoxProblems(list, tol = 0.5) {
    return list
        .filter((g) => g.left < g.boxLeft - tol || g.right > g.boxRight + tol)
        .map(
            (g) =>
                `“${g.text}” ${g.left.toFixed(1)}–${g.right.toFixed(1)} 伸出内容区 ${g.boxLeft.toFixed(1)}–${g.boxRight.toFixed(1)}`,
        );
}

/** 判读（纯函数，下面用坏样例与正例自测）：返回问题列表，空表是通过。 */
export function pillProblems(g, tol = 0.5) {
    const out = [];
    if (g.right > g.limit + tol) out.push(`右缘 ${g.right.toFixed(1)} 超出卡头内容区 ${g.limit.toFixed(1)}`);
    if (g.left < g.labelRight + 4)
        out.push(`药丸左缘 ${g.left.toFixed(1)} 离标签文字右缘 ${g.labelRight.toFixed(1)} 不到 4 px`);
    if (g.lineH > 0 && g.height > g.lineH * 2) out.push(`药丸高 ${g.height.toFixed(1)}，折成了多行`);
    return out;
}

const ok = { text: "x", left: 100, right: 260, height: 20, limit: 260, labelRight: 60, lineH: 12 };
run.check(pillProblems(ok).length === 0, "正例：右缘贴着内容区的右缘不报");
run.check(pillProblems({ ...ok, right: 266 }).length > 0, "反例：右缘超出内容区应当被查出");
run.check(pillProblems({ ...ok, left: 62 }).length > 0, "反例：药丸压到标签应当被查出");
run.check(pillProblems({ ...ok, height: 40 }).length > 0, "反例：折成两行应当被查出");
const bx = { text: "x", left: 780.9, right: 1079.1, boxLeft: 798, boxRight: 1062 };
run.check(pillBoxProblems([bx]).length === 1, "反例：药丸顶进面板内边距应当被查出");
run.check(pillBoxProblems([{ ...bx, left: 798, right: 1062 }]).length === 0, "正例：药丸正好放满内容区不报");

const STATES = [
    ["waiting", `s.connect.signalState = "waiting";`],
    ["no-callback", `s.connect.signalState = "no-callback"; s.connect.callbackAgeSec = 3;`],
    ["all-zero", `s.connect.signalState = "all-zero-from-start"; s.connect.callbackAgeSec = 3;`],
    ["very-low-noise", `s.connect.signalState = "very-low-noise"; s.connect.callbackAgeSec = 3;`],
    ["ok-mono", `s.connect.signalState = "ok"; s.device.layout = "mono"; s.connect.channelPrompt = "none";`],
    [
        "one-left",
        `s.connect.signalState = "ok"; s.device.layout = "stereo"; s.connect.analysedChannel = "left"; s.connect.channelStatusL = "signal"; s.connect.channelStatusR = "silent"; s.connect.channelPrompt = "one-silent";`,
    ],
    [
        "one-right",
        `s.connect.signalState = "ok"; s.device.layout = "stereo"; s.connect.analysedChannel = "right"; s.connect.channelStatusL = "silent"; s.connect.channelStatusR = "signal"; s.connect.channelPrompt = "one-silent";`,
    ],
    [
        "antiphase",
        `s.connect.signalState = "ok"; s.device.layout = "stereo"; s.connect.analysedChannel = "left"; s.connect.channelStatusL = "signal"; s.connect.channelStatusR = "signal"; s.connect.channelPrompt = "antiphase";`,
    ],
];

const server = await startStaticServer(ROOT);
const browser = await launchBrowser({ width: WIN.width, height: WIN.height });
try {
    const page = await browser.newPage();
    await page.send("Emulation.setDeviceMetricsOverride", {
        width: WIN.width,
        height: WIN.height,
        deviceScaleFactor: 1,
        mobile: false,
        screenWidth: 1400,
        screenHeight: 1000,
    });
    const mutate = (js) => page.eval(`${M}.mutate((s) => { ${js} })`);
    for (const lang of ["zh", "en", "fr"]) {
        await page.goto(`${server.url}/web-preview/index.html?lang=${lang}`);
        await page.waitFor(
            `${FD}?.documentElement.dataset.ready === "1" || !!${FD}?.documentElement.dataset.bootError`,
            {
                label: `${lang}：ready`,
            },
        );
        await page.eval(`${FD}.fonts.ready.then(() => 1)`);
        for (const [name, js] of STATES) {
            await mutate(js);
            await sleep(450);
            const g = await pillGeometry(page);
            run.eq(pillProblems(g), [], `${lang} ${name}：药丸“${g.text}”在卡头内容区里放得下`);
            run.eq(pillBoxProblems(await pillBoxes(page)), [], `${lang} ${name}：页上每个药丸都在所在面板的内容区里`);
        }
    }
    run.eq(page.errors, [], "不应有页面异常或 console.error");
} finally {
    await browser.close();
    await server.close();
}
run.finish();
