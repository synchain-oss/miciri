// SPDX-License-Identifier: GPL-3.0-or-later
//
// 插件页面在 macOS 上由系统 WebKit（WKWebView）画，最低支持 macOS 11，那里的 WebKit 可能早于 Safari 16.4。
// 正则后行断言（(?<= 与 (?<!）要到 Safari 16.4 才支持：旧版在解析模块时就抛 SyntaxError，import 它的页面整个起不来。
// 页面冒烟用的 Chromium 和 WebKit 都是新版，测不到这一点，所以这里静态扫一遍 web/ 下的脚本（不需要浏览器）。
// 命名捕获组 (?<name> 在 Safari 11.1 起就支持，不算。
// 旧版没有的内建方法（Object.hasOwn、数组的 at 等，要 Safari 15.4 或更新）调到才抛错，同样扫一遍。
// 样式里的 overflow: clip 要到 Safari 16 才支持：旧版整条不认，盒子就不裁切了。前面要先写一条 overflow: hidden 兜底。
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

// ③ 旧版 WebKit 没有的内建方法：Safari 15.4 起才有的，和更晚的
const NEW_BUILTINS =
    /\bObject\.(?:hasOwn|groupBy)\(|\bArray\.fromAsync\(|\bstructuredClone\(|\.(?:at|findLast|findLastIndex|toSorted|toReversed|toSpliced)\(/;
/** 返回用到这些方法的行（"行号：内容"）；注释里提到的不算。 */
export function newBuiltinLines(text) {
    const plain = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/(^|\s)\/\/.*$/gm, "$1");
    return plain.split(/\r?\n/).flatMap((line, i) => (NEW_BUILTINS.test(line) ? [`${i + 1}：${line.trim()}`] : []));
}
run.eq(
    newBuiltinLines("const a = b.at(-1);\nif (Object.hasOwn(o, k)) f();\nlist.findLast(g);"),
    ["1：const a = b.at(-1);", "2：if (Object.hasOwn(o, k)) f();", "3：list.findLast(g);"],
    "旧版没有的内建方法要报出",
);
run.eq(
    newBuiltinLines("// 不用 Object.hasOwn(o, k)\n/* x.at(1) */ const c = format(x) + s.charAt(0) + hasOwn(o, k);"),
    [],
    "注释里提到的、名字相近的不报",
);
run.eq(
    files.flatMap((rel) => newBuiltinLines(readText(ROOT, rel)).map((l) => `${rel}:${l}`)),
    [],
    "web/ 的脚本里不能用旧版 WebKit 没有的内建方法",
);

// ④ 样式：overflow: clip 紧跟在同一条规则的 overflow: hidden 后面
/** 返回没有兜底的 overflow: clip 所在的规则（选择器：声明块）。@supports 条件里的不算声明。 */
export function bareClips(css) {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@supports[^{]*/g, "@supports ");
    return [...plain.matchAll(/([^{};]+)\{([^{}]*)\}/g)]
        .filter(([, , body]) => /overflow(-[xy])?:\s*clip/.test(body))
        .filter(([, , body]) => !/overflow:\s*hidden;\s*overflow:\s*clip/.test(body))
        .map(([, sel, body]) => `${sel.trim()}：${body.trim().replace(/\s+/g, " ")}`);
}
run.eq(bareClips(".a { overflow: clip; }"), [".a：overflow: clip;"], "没有兜底的 overflow: clip 要报出");
run.eq(bareClips(".a { overflow: clip; overflow: hidden; }").length, 1, "兜底写在后面会把 clip 盖掉，要报出");
run.eq(
    bareClips(
        ".a { overflow: hidden; /* 注释 */ overflow: clip; }\n@supports not (overflow: clip) { .b { right: 0; } }",
    ),
    [],
    "先 hidden 后 clip 的，和 @supports 条件里的，不报",
);
const sheets = listFiles(ROOT, ["web"], [".css"]);
const clips = sheets.filter((rel) => /overflow:\s*clip;/.test(readText(ROOT, rel)));
run.check(clips.length > 0, "web/ 的样式里有 overflow: clip（没有就测不到什么）");
run.eq(
    sheets.flatMap((rel) => bareClips(readText(ROOT, rel)).map((l) => `${rel}：${l}`)),
    [],
    "web/ 的样式里 overflow: clip 都有 overflow: hidden 兜底",
);

run.finish();
