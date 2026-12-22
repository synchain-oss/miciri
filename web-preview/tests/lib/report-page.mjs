// SPDX-License-Identifier: GPL-3.0-or-later
//
// 报告页的两套页面冒烟（smoke-report-page、smoke-report-fit-page）共用的开场：静态服务器、无头浏览器和视口、
// 报告场景的假数据、查界面 iframe 的 q / qa，以及装载预览页、换场景、进报告页的 load / show。

import path from "node:path";
import { pathToFileURL } from "node:url";
import { NO_BROWSER_HINT, findBrowser, launchBrowser } from "./browser.mjs";
import { startStaticServer } from "./static-server.mjs";

export const FD = "document.getElementById('frame').contentDocument";
export const M = "window.__MICIRI_MOCK__";
export const q = (sel) => `${FD}.querySelector(${JSON.stringify(sel)})`;
export const qa = (sel) => `${FD}.querySelectorAll(${JSON.stringify(sel)})`;

/**
 * 开好服务器、浏览器和页面后调 body，跑完或抛错都关掉。没有浏览器时整套跳过（run.skip 直接退出进程）。
 * body 拿到 page、load、show，以及 report-fixtures.js 导出的全部内容。
 */
export async function withReportPage(root, run, body) {
    if (!findBrowser()) run.skip(NO_BROWSER_HINT);
    const fixtures = await import(pathToFileURL(path.join(root, "web-preview/mock/report-fixtures.js")).href);
    const { SCENES } = fixtures;
    const server = await startStaticServer(root);
    const browser = await launchBrowser({ width: 1400, height: 1000 });
    try {
        const page = await browser.newPage();
        await page.send("Emulation.setDeviceMetricsOverride", {
            width: 1400,
            height: 1000,
            deviceScaleFactor: 1,
            mobile: false,
            screenWidth: 1400,
            screenHeight: 1000,
        });
        const load = async (query, scene) => {
            await page.openPreview(`${server.url}/web-preview/index.html${query}`);
            await show(scene, (/lang=(en|fr)/.exec(query) || [])[1] || "zh");
        };
        const show = async (scene, lang = "zh") => {
            const snap = typeof scene === "function" ? scene() : SCENES[scene]();
            // 开窗时落在接通页，界面已经自己开了一轮接通观察：停掉模拟里的那一轮和换场景放在同一拍里。
            // 停掉的那一刻信号还不正常，界面可能已经发出下一轮：等它到了也停掉。场景里信号正常，界面不再开
            await page.eval(
                `${M}.sim.cancel(), ${M}.mutate((s) => Object.assign(s, ${JSON.stringify(snap)}, { lang: ${JSON.stringify(lang)} }))`,
            );
            await page.eval(`new Promise((r) => setTimeout(r, 100))`);
            await page.eval(`${M}.sim.runningStep() === "connect" && ${M}.sim.cancel()`);
            await page.eval(`${q('.step[data-step="report"]')}.click()`);
            await page.waitFor(`!!${q('[data-part="report-page"]')}`, {
                label: `报告页（${typeof scene === "function" ? "自拟快照" : scene}）`,
            });
        };
        await body({ ...fixtures, page, load, show });
    } finally {
        await browser.close();
        server.close();
    }
}
