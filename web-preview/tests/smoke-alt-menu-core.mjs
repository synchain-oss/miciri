// SPDX-License-Identifier: GPL-3.0-or-later
//
// 单独按 Alt 的拦截判据（web/shared/alt-menu.js），不用浏览器：
//   ① isBareAlt 只认单独的 Alt：同时按着 Ctrl、Shift、Cmd 的放行，AltGr（key 是 AltGraph）放行，
//     组合键里的 Alt（key 是那个字母或 F4）放行，null 与 undefined 不抛错；
//   ② guardBareAlt 在捕获阶段挂上按下与松开两个监听，被拦的调 preventDefault、放行的不调；
//     解除后两个监听都摘掉；没有文档时什么也不做。
// 真源外壳上的派发核对在 smoke-shell-page.mjs；拦截的效果只能在真实宿主里看。
//
// 用法：node web-preview/tests/smoke-alt-menu-core.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";

const ROOT = repoRoot();
const run = createRun("单独按 Alt 的拦截判据");
const { isBareAlt, guardBareAlt } = await import(pathToFileURL(path.join(ROOT, "web/shared/alt-menu.js")).href);

// ---- ① 判据 ----
run.eq(isBareAlt({ key: "Alt", altKey: true }), true, "单独按下 Alt：拦");
run.eq(isBareAlt({ key: "Alt" }), true, "单独松开 Alt（松开时 altKey 已是 false）：拦");
run.eq(isBareAlt({ key: "Alt", ctrlKey: true }), false, "Ctrl + Alt：放行");
run.eq(isBareAlt({ key: "Alt", shiftKey: true }), false, "Shift + Alt：放行");
run.eq(isBareAlt({ key: "Alt", metaKey: true }), false, "Cmd + Alt：放行");
run.eq(isBareAlt({ key: "AltGraph", altKey: true, ctrlKey: true }), false, "AltGr（key 是 AltGraph）：放行");
run.eq(isBareAlt({ key: "AltGraph" }), false, "单独的 AltGraph：放行（不是菜单键）");
run.eq(isBareAlt({ key: "F4", altKey: true }), false, "Alt + F4：放行");
run.eq(isBareAlt({ key: "f", altKey: true }), false, "Alt + F：放行");
run.eq(isBareAlt({ key: "a" }), false, "普通键：放行");
run.eq(isBareAlt(null), false, "null：放行、不抛错");
run.eq(isBareAlt(undefined), false, "undefined：放行、不抛错");
run.eq(isBareAlt({}), false, "没有 key：放行");

// ---- ② 挂载 ----
const fakeDoc = () => {
    const added = [];
    const removed = [];
    return {
        added,
        removed,
        addEventListener: (type, fn, capture) => added.push({ type, fn, capture }),
        removeEventListener: (type, fn, capture) => removed.push({ type, fn, capture }),
    };
};
const ev = (init) => {
    const e = { ...init, prevented: false };
    e.preventDefault = () => {
        e.prevented = true;
    };
    return e;
};

const doc = fakeDoc();
const off = guardBareAlt(doc);
run.eq(
    doc.added.map((a) => `${a.type}:${a.capture}`),
    ["keydown:true", "keyup:true"],
    "按下与松开都挂在捕获阶段",
);
for (const { type, fn } of doc.added) {
    const bare = ev({ key: "Alt" });
    fn(bare);
    run.eq(bare.prevented, true, `${type}：单独的 Alt 被拦`);
    const combo = ev({ key: "Alt", ctrlKey: true });
    fn(combo);
    run.eq(combo.prevented, false, `${type}：Ctrl + Alt 不拦`);
    const other = ev({ key: "x" });
    fn(other);
    run.eq(other.prevented, false, `${type}：普通键不拦`);
}
off();
run.eq(
    doc.removed.map((r) => `${r.type}:${r.capture}`),
    ["keydown:true", "keyup:true"],
    "解除后两个监听都摘掉",
);
run.check(
    doc.removed.every((r, i) => r.fn === doc.added[i].fn),
    "摘掉的是挂上的那两个监听",
);
run.eq(typeof guardBareAlt(null), "function", "没有文档时返回空的解除函数、不抛错");

run.finish();
