// SPDX-License-Identifier: GPL-3.0-or-later
//
// 插件页面在 macOS 上由系统 WebKit（WKWebView）画，最低支持 macOS 11，那里的 WebKit 可能早于 Safari 16.4。
// 正则后行断言（(?<= 与 (?<!）要到 Safari 16.4 才支持：旧版在解析模块时就抛 SyntaxError，import 它的页面整个起不来。
// 页面冒烟只在 Chromium 里跑，测不到这一点，所以这里静态扫一遍 web/ 下的脚本（不需要浏览器）。
// 命名捕获组 (?<name> 在 Safari 11.1 起就支持，不算。
//
// 用法：node web-preview/tests/smoke-webkit-syntax.mjs [仓库根]

import { createRun, repoRoot } from "./lib/harness.mjs";
import { listFiles, readText } from "./lib/files.mjs";

const ROOT = repoRoot();
const run = createRun("旧版 WebKit 语法");

const LOOKBEHIND = /\(\?<[=!]/;

/** 返回含后行断言的行（"行号：内容"）。 */
export function lookbehindLines(text) {
    const out = [];
    text.split(/\r?\n/).forEach((line, i) => {
        if (LOOKBEHIND.test(line)) out.push(`${i + 1}：${line.trim()}`);
    });
    return out;
}

// ① 判读自测：坏样例报出，正例（命名捕获组、前瞻、普通括号）不报
run.eq(lookbehindLines("const a = /(?<=\\d) s/u;"), ["1：const a = /(?<=\\d) s/u;"], "肯定后行断言要报出");
run.eq(lookbehindLines("x\nconst b = /(?<!x)y/;"), ["2：const b = /(?<!x)y/;"], "否定后行断言要报出，行号从 1 数");
run.eq(
    lookbehindLines("const c = /(?<unit>dB)(?=\\s)(?:x)/u;\nconst d = '(?' + '<=';"),
    [],
    "命名捕获组、前瞻、非捕获组与拆开的字符串不报",
);

// ② web/ 下真正随插件发布的脚本里没有后行断言
const files = listFiles(ROOT, ["web"], [".js", ".mjs"]);
run.eq(files.length > 0, true, "web/ 下找到了脚本");
const hits = files.flatMap((rel) => lookbehindLines(readText(ROOT, rel)).map((l) => `${rel}:${l}`));
run.eq(hits, [], "web/ 的脚本里不能有正则后行断言（旧版 WebKit 解析不了）");

run.finish();
