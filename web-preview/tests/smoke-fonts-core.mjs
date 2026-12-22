// SPDX-License-Identifier: GPL-3.0-or-later
//
// 字体加载判读（不需要浏览器）：fontProblems 对正常样例给空表，对缺字面、加载失败、状态未定、Miciri Mono 少一档字重的样例都要报问题；
// 再核对 tokens.css 里的每个本地字体地址都指向 web/fonts 里真实存在的文件，Miciri Mono 的两个字面各声明恰好一档（400、500），
// 以及 Miciri Sans 真是 400 到 600 的可变字重、Miciri Mono 的 Medium 真是 wght=500 的静态字体。
// 页面里的实际加载由 smoke-shell-page 与 smoke-flow-page 经 document.fonts 核对。
//
// 用法：node web-preview/tests/smoke-fonts-core.mjs [仓库根]

import fs from "node:fs";
import path from "node:path";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { readText } from "./lib/files.mjs";
import { FONT_SAMPLES, fontProblems } from "./lib/fonts.mjs";
import { readFont } from "../../scripts/checks.d/fonts.mjs";

import { el, fmtNodes, makeT, unitGap } from "../../web/shared/dom.js";
import { format, installDicts } from "../../web/shared/i18n.js";
import shell from "../../web/app/shell/shell-strings.js";
import flow from "../../web/app/flow/flow-strings.js";
import report from "../../web/app/report/report-strings.js";

const ROOT = repoRoot();
const run = createRun("字体加载判读");

const families = FONT_SAMPLES.map((s) => s.family);
const good = FONT_SAMPLES.flatMap((s) =>
    (s.weights ?? ["400"]).map((weight) => ({ family: s.family, weight, status: "loaded" })),
);
const without = (family, weight) => good.filter((f) => !(f.family === family && f.weight === weight));
run.eq(fontProblems(good), [], "正例：所有字面都是 loaded、Miciri Mono 的 400 与 500 都在时没有问题");

run.check(
    fontProblems(good.map((f) => (f.family === "Miciri Mono" ? { ...f, status: "error" } : f))).some((p) =>
        p.startsWith("Miciri Mono："),
    ),
    "反例：一个字面加载失败（error）应当报它",
);
run.check(
    fontProblems(good.map((f) => (f.family === "Noto Sans SC" ? { ...f, status: "unloaded" } : f))).length === 1,
    "反例：一个字面没有加载（unloaded）应当报且只报它",
);
run.check(
    fontProblems(good.filter((f) => f.family !== "Space Grotesk")).some((p) => p.startsWith("Space Grotesk：")),
    "反例：少一个族（@font-face 缺失或族名不对）应当报它",
);
run.check(fontProblems([]).length === new Set(families).size, "反例：一个字面也没有时每个族都报");
run.check(
    fontProblems(without("Miciri Mono", "500")).some((p) => p.startsWith("Miciri Mono：") && p.includes("500")),
    "反例：Miciri Mono 的 500 字面缺失（Medium 的 @font-face 被删）要报",
);
run.check(
    fontProblems(without("Miciri Mono", "400")).some((p) => p.startsWith("Miciri Mono：") && p.includes("400")),
    "反例：Miciri Mono 的 400 字面缺失要报",
);
run.check(
    fontProblems(good.map((f) => (f.family === "Miciri Mono" && f.weight === "400" ? { ...f, weight: "400 500" } : f)))
        .length === 1,
    "反例：Regular 的声明写回 400 到 500（与 Medium 重叠）要报，且只报它",
);
run.eq(
    fontProblems([...good, { family: "Miciri Mono", weight: "500", status: "error" }]).length,
    1,
    "反例：Medium 字面加载失败时只报那一条",
);

// tokens.css 的本地字体地址必须指向真实存在的文件（相对 tokens.css 所在目录解析），并且恰好覆盖五个字面（四个族，Miciri Mono 两个）
const css = readText(ROOT, "web/shared/tokens.css").replace(/\/\*[\s\S]*?\*\//g, " ");
const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => ({
    family: /font-family\s*:\s*"([^"]+)"/.exec(m[1])?.[1] ?? null,
    url: /url\(\s*"([^"]+)"\s*\)/.exec(m[1])?.[1] ?? null,
    weight: /font-weight\s*:\s*([\d ]+?)\s*;/.exec(m[1])?.[1] ?? null,
}));
run.eq(
    faces.map((f) => f.family).sort(),
    [...families, "Miciri Mono"].sort(),
    "tokens.css 的 @font-face 应恰好声明四个族的五个字面（Miciri Mono 有 Regular 与 Medium 两个）",
);
for (const f of faces) {
    const file = f.url ? path.resolve(ROOT, "web/shared", f.url) : null;
    run.check(!!file && fs.existsSync(file), `${f.family}：字体地址 ${f.url} 应指向存在的文件`);
}
// Miciri Mono 的两个静态文件各声明恰好自己的那一档：Regular 若写成 400 到 500，请求 500 时落到谁取决于声明顺序；
// Medium 的声明被删，500 的请求就落到 Regular（font-synthesis 关着，不合成）。
const declared = (file) => faces.find((f) => f.url?.endsWith(`/${file}`))?.weight;
run.eq(declared("MiciriMono.woff2"), "400", "MiciriMono.woff2 的 @font-face 应只声明 font-weight: 400");
run.eq(declared("MiciriMono-Medium.woff2"), "500", "MiciriMono-Medium.woff2 的 @font-face 应声明 font-weight: 500");

// Miciri Sans 内嵌 400 到 600 的 wght 轴：英文的小字（--fw-ui）与强调靠它画出真的 500、600。字体门禁只核对 @font-face
// 声明的区间盖住内嵌字重，重跑 fetch_fonts.py 退回只有 400 的静态字体时它照样通过，页面也只是悄悄画回 400，所以在这里钉住。
const sans = readFont(fs.readFileSync(path.join(ROOT, "web/fonts/MiciriSans.woff2")));
run.eq(sans.weight, [400, 600], "MiciriSans.woff2 应是 wght 400 到 600 的可变字体（fvar 的字重轴）");

// Miciri Mono 的 Medium：静态 500，name 表是 Miciri Mono 的 Medium 样式（不留上游名字），字符集与 Regular 相同。
// 门禁只核对族名与 PostScript 名，Medium 文件被换成 Regular 的拷贝时它读到的字重也是对的那一档才算数，所以字重在这里钉住。
const monoRegular = readFont(fs.readFileSync(path.join(ROOT, "web/fonts/MiciriMono.woff2")));
const monoMedium = readFont(fs.readFileSync(path.join(ROOT, "web/fonts/MiciriMono-Medium.woff2")));
const nameOf = (info, id) => [...new Set(info.names.filter((r) => r.id === id).map((r) => r.value))];
run.eq(monoRegular.weight, [400, 400], "MiciriMono.woff2 应是 wght=400 的静态字体（OS/2 usWeightClass）");
run.eq(monoMedium.weight, [500, 500], "MiciriMono-Medium.woff2 应是 wght=500 的静态字体（OS/2 usWeightClass）");
run.eq(nameOf(monoMedium, 16), ["Miciri Mono"], "Medium 的排版族名（nameID 16）应是 Miciri Mono");
run.eq(nameOf(monoMedium, 17), ["Medium"], "Medium 的排版子族名（nameID 17）应是 Medium");
run.eq(nameOf(monoMedium, 1), ["Miciri Mono Medium"], "Medium 的族名（nameID 1）应是 Miciri Mono Medium");
run.eq(nameOf(monoMedium, 4), ["Miciri Mono Medium"], "Medium 的全名（nameID 4）应是 Miciri Mono Medium");
run.eq(nameOf(monoMedium, 6), ["MiciriMono-Medium"], "Medium 的 PostScript 名（nameID 6）应是 MiciriMono-Medium");
run.check(
    sans.names.every((r) => [0, 7, 13, 14].includes(r.id) || !/source/i.test(r.value)),
    "Miciri Sans 的 name 表在署名记录（0、7、13、14）之外不得出现保留字体名 Source",
);
run.eq(
    nameOf(monoMedium, 0),
    nameOf(monoRegular, 0),
    "Medium 与 Regular 的版权行（nameID 0）应逐字相同（都是上游 DM Mono 的那一行）",
);
run.eq(
    [...monoMedium.cmap].sort((a, b) => a - b),
    [...monoRegular.cmap].sort((a, b) => a - b),
    "Medium 与 Regular 的字符集应相同（同一套子集字符）",
);

// 纯 Node 里只模拟建节点和追加文字，能区分 SVG、HTML 与文本，保留节点身份。
class TestNode {
    constructor(tag, ns) {
        this.tag = tag;
        this.ns = ns;
        this.textContent = "";
    }
    setAttribute(name, value) {
        this[name] = value;
    }
    cloneNode(deep) {
        const copy = new TestNode(this.tag, this.ns);
        if (deep) copy.textContent = this.textContent;
        return copy;
    }
    append(child) {
        this.textContent += child.textContent;
    }
}
globalThis.Node = TestNode;
globalThis.document = {
    createElement: (tag) => new TestNode(tag),
    createElementNS: (ns, tag) => new TestNode(tag, ns),
    createTextNode: (textContent) => ({ textContent }),
};
try {
    const node = new TestNode("span");
    const parts = fmtNodes("A{n}/{x}{word}", { n: node, word: "<b>" });
    run.check(parts[1] === node, "占位符插入原节点");
    run.eq(parts.slice(2), ["/", "{x}", "<b>"], "缺值保留占位符，字符串保持文本");
    installDicts(shell, flow, report);
    const t = makeT("en");
    const rendered = (text, vals) => el("span", null, fmtNodes(text, vals, "nodes")).textContent;
    for (const x of [false, null, undefined, 0, "", ["a", "b"], Symbol("s")]) {
        const want = String(x);
        run.eq([rendered("{x}", { x }), format("{x}", { x })], [want, want], "节点保留纯文本值 " + want);
    }
    run.eq([rendered("{x}", null), format("{x}", null)], ["{x}", "{x}"], "空参数表保留占位符");
    run.eq(rendered(null, {}), format(null, {}), "非字符串模板按纯文本转换");
    run.eq(t(0, {}), "0", "非字符串的缺失词条键沿用纯文本转换");
    const hidden = Object.defineProperty({}, "v", { value: 7 });
    run.eq(rendered("{v}", hidden), "7", "节点读取不可枚举的自有属性");
    run.eq(t("shell.version", hidden), "Synchain 7", "纯文本词条读取不可枚举的自有属性");
    run.eq(
        el("span", null, t("shell.version", hidden, "nodes")).textContent,
        "Synchain 7",
        "显示词条读取不可枚举的自有属性",
    );
    run.eq(rendered("{x}", Object.create({ x: 1 })), "{x}", "忽略原型链里的同名属性");
    // 单位前的空格、小数点和小数逗号各自包在 .num__gap 里；连着的两个点、分组空格、句末的点不包，文字不变
    const gaps = (text) => {
        const kids = unitGap(text);
        run.eq(kids.map((k) => (typeof k === "string" ? k : k.textContent)).join(""), text, "拆分后文字不变 " + text);
        return kids.filter((k) => typeof k !== "string").map((k) => k.textContent);
    };
    for (const [text, want] of [
        ["9,0\u202fdB", [",", "\u202f"]],
        ["7.5 kHz", [".", " "]],
        ["+12.5", ["."]],
        ["1.2.3", [".", "."]],
        ["1,000 Hz", [",", " "]],
        ["−12..−6 dBTP", [" "]],
        ["16\u202f000", []],
        ["1 / 5", []],
        ["18.", []],
        ["—", []],
    ])
        run.eq(gaps(text), want, "读数里改用正文字体的字符 " + text);
    const seven = el("span", null, "7");
    for (const text of ["{x}/{x}", "{x}/{y}"]) {
        const nodes = fmtNodes(text, { x: seven, y: seven }, "nodes");
        run.check(
            nodes[0] === seven && nodes[2] !== seven && nodes[2] instanceof Node && nodes[2].textContent === "7",
            "重复引用节点时深克隆 " + text,
        );
        run.eq(el("span", null, nodes).textContent, "7/7", "两个位置都有节点文字 " + text);
    }
    let n = 0;
    run.eq(
        rendered("{x}/{x}", {
            get x() {
                return ++n;
            },
        }),
        "1/2",
        "区间中的每个占位符只读一次",
    );
    run.eq(t("shell.about.aria", { v: "0.1.0" }), "Synchain 0.1.0, about Miciri", "关于按钮的无障碍名称仍是纯文本");
    const prev = t("report.prev", { a: "−1", b: "2" }, "nodes");
    run.eq(
        prev.map((x) => (typeof x === "string" ? x : [x.class, x.textContent])),
        ["Before ", ["num", "−1"], " → Now ", ["num", "2"]],
        "箭头在两个数值之外",
    );
    const label = makeT("fr")("flow.bw.approx", { khz: "1,5" }, "svg").at(-1);
    run.eq(
        [label.ns, label.tag, label.class, label.textContent],
        ["http://www.w3.org/2000/svg", "tspan", "num", "1,5\u00a0kHz"],
        "频谱图用 tspan 包住读数与单位",
    );
    const ratio = t("report.dist.s.closer", { n: 2 }, "nodes")[0];
    run.eq([ratio.tag, ratio.class, ratio.textContent], ["span", "num", "2/3"], "同意项数和总数共用一个等宽节点");
    const override = Object.defineProperty({ n: 2 }, "agreementTotal", { value: undefined });
    run.check(t("report.dist.s.closer", override).startsWith("2/undefined "), "自有属性 undefined 优先于固定值");
    run.eq(
        el("span", null, t("report.dist.s.closer", override, "nodes")).textContent,
        t("report.dist.s.closer", override),
        "节点词条与纯文本词条读取相同的覆盖值",
    );
} finally {
    delete globalThis.document;
    delete globalThis.Node;
}

run.finish();
