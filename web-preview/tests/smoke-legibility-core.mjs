// SPDX-License-Identifier: GPL-3.0-or-later
//
// 小字可读性判读（不需要浏览器）：smallTextProblems、pillProblems 与 monoWeightProblems 对正例给空表，对坏样例报出那一条；
// 再核对 tokens.css 里真有 --fw-ui，并且比 400 重。页面里的实际采集由 smoke-shell-page、smoke-flow-page
// 与 smoke-report-page 在各个状态下跑。
//
// 用法：node web-preview/tests/smoke-legibility-core.mjs [仓库根]

import { runInNewContext } from "node:vm";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { readText } from "./lib/files.mjs";
import {
    MONO_MEDIUM_MIN_RATIO,
    SMALL_TEXT_MAX_PX,
    checkFontRoles,
    fontRoleProblems,
    monoWeightProblems,
    pillProblems,
    smallTextProblems,
} from "./lib/legibility.mjs";

const ROOT = repoRoot();
const run = createRun("小字可读性判读");

const item = (size, weight, sig = "span.sc-eyebrow") => ({ sig, text: "输入", size, weight });

// ① 小字字重
run.eq(
    smallTextProblems({ token: "500", items: [item(9.5, 500), item(11.5, 600), item(13, 400), item(12, 400)] }),
    [],
    "正例：小字都不低于 --fw-ui，12px 以上的字不受约束",
);
run.eq(
    smallTextProblems({ token: "500", items: [item(9.5, 400), item(13, 400)] }).length,
    1,
    "反例：9.5px、400 的小标应当报，且只报它",
);
run.eq(
    smallTextProblems({ token: "500", items: [item(SMALL_TEXT_MAX_PX, 400)] }).length,
    1,
    "反例：正好在上限的字号也算小字",
);
run.eq(smallTextProblems({ token: "500", items: [item(11.6, 400)] }), [], "正例：比上限大的字号不算小字");
run.check(
    smallTextProblems({ token: "", items: [item(9.5, 500)] })[0]?.includes("--fw-ui"),
    "反例：读不到 --fw-ui（token 被删）要报",
);
run.eq(smallTextProblems({ token: "300", items: [] }).length, 1, "反例：--fw-ui 比 400 还轻也要报，否则判据形同虚设");

// ② 状态药丸
const ink = "color(srgb 0.208824 0.286471 0.261765)";
const slate = "rgba(255, 255, 255, 0.62)";
const pill = (o = {}) => ({ tone: "green", text: "信号正常", color: ink, ink, bg: slate, slate, ...o });
run.eq(pillProblems([pill()]), [], "正例：字色是语气墨、底色垫着 --slate-bg");
run.eq(
    pillProblems([pill({ color: "rgb(78, 122, 97)" })]).length,
    1,
    "反例：字色被按语气的规则盖成 --sem-green-ink 要报",
);
run.eq(pillProblems([pill({ bg: "rgba(120, 176, 142, 0.16)" })]).length, 1, "反例：底色没垫 --slate-bg 要报");
run.eq(
    pillProblems([pill(), pill({ tone: "amber", color: "rgb(94, 75, 33)", bg: "rgba(212, 176, 118, 0.16)" })]).length,
    2,
    "反例：两样都丢的药丸报两条，好的那个不报",
);

// ③ 等宽小字真画成 500：画布按字体栈画同一行字，500 的墨量要比 400 多
const stack = '"Miciri Mono", "Miciri Sans", "Noto Sans SC", ui-monospace, monospace';
run.eq(
    monoWeightProblems({ stack, ink400: 93589, ink500: 111188 }),
    [],
    "正例：500 的墨量是 400 的 1.19 倍（DM Mono 有 Medium 字面时 10px 的实测值）",
);
run.eq(
    monoWeightProblems({ stack, ink400: 93589, ink500: 93589 }).length,
    1,
    "反例：500 与 400 墨量逐像素相同（没有 500 的字面，500 的请求落到了 Regular）要报",
);
run.eq(
    monoWeightProblems({ stack, ink400: 1000, ink500: Math.floor(1000 * MONO_MEDIUM_MIN_RATIO) - 1 }).length,
    1,
    "反例：只比 400 深一点点、低于下限的也要报",
);
run.eq(
    monoWeightProblems({ stack, ink400: 1000, ink500: Math.ceil(1000 * MONO_MEDIUM_MIN_RATIO) }),
    [],
    "正例：刚过下限不报",
);
run.check(
    monoWeightProblems({ stack: '"Rinne Mono", monospace', ink400: 1, ink500: 2 })[0]?.includes("--ff-mono"),
    "反例：字体栈不是以 Miciri Mono 打头（token 被改）要报",
);
run.check(monoWeightProblems({ stack: "", ink400: 1, ink500: 2 }).length === 1, "反例：读不到字体栈要报");
run.check(
    monoWeightProblems({ stack, ink400: 0, ink500: 0 })[0]?.includes("没画出"),
    "反例：画布什么都没画出来（字体没加载好）要报，而不是当成相同",
);
run.check(
    MONO_MEDIUM_MIN_RATIO > 1.02 && MONO_MEDIUM_MIN_RATIO < 1.15,
    "下限应在 1 和实测的 1.19 之间，留出渲染差异的余量",
);

// tokens.css 里要有 --fw-ui，且是 400 以上的数字字重
const css = readText(ROOT, "web/shared/tokens.css").replace(/\/\*[\s\S]*?\*\//g, " ");
const decl = /--fw-ui\s*:\s*([^;]+);/.exec(css);
run.check(
    !!decl && Number(decl[1].trim()) > 400,
    `tokens.css 应声明比 400 重的 --fw-ui（实际 ${decl?.[1] ?? "没有"}）`,
);

const label = {
    lang: "fr",
    text: "Niveau",
    eyebrow: true,
    tracking: 0.025,
    weight: 600,
    transform: "none",
    family: "Miciri Sans",
};
const zh = { ...label, lang: "zh", text: "输入", family: "Miciri Mono", tracking: 0.22, transform: "uppercase" };
// 读数的数字与单位是 .num 里各自的文字节点，中间的空格在 .num__gap 里（见下面单位前空格的正反例）。
const reading = { lang: "en", number: true, text: "−6", family: "Miciri Mono" };
run.eq(
    fontRoleProblems([
        zh,
        label,
        reading,
        { ...reading, text: "dBFS" },
        { ...reading, lang: "fr", text: "15" },
        { ...reading, lang: "fr", text: "demi-tons" },
    ]),
    [],
    "中法小标与带单位的读数",
);
for (const bad of [
    { lang: "en", text: "Buffer 512", family: "Miciri Sans" },
    { lang: "fr", text: "Encore 2 secondes", family: "Miciri Sans" },
    { lang: "fr", text: "Buffer ５１２", family: "Miciri Sans" },
    { lang: "en", text: "T20 0.5 s", family: "Miciri Sans" },
    { lang: "en", text: "−6.0", family: "Space Grotesk" },
    { lang: "en", text: "−6.0", family: "Miciri Sans", large: true },
    { ...zh, transform: "none" },
    { ...zh, tracking: 0.025 },
    { ...label, tracking: 0.22 },
    { ...label, weight: 500 },
    { ...label, lang: "en", transform: "uppercase" },
    { ...label, family: "Space Grotesk" },
    { ...reading, text: "Buffer 512" },
    { ...reading, text: "←" },
    { ...reading, family: "Miciri Sans" },
])
    run.eq(fontRoleProblems([bad]).length, 1, "应查出字体分工错误 " + JSON.stringify(bad));

run.eq(
    fontRoleProblems([
        { lang: "fr", family: "Miciri Sans", text: "Réverb T20" },
        { lang: "en", family: "Miciri Sans", text: "100%", plain: true },
        { lang: "en", family: "Space Grotesk", text: "−6.0", large: true },
        { lang: "zh", family: "Miciri Sans", text: "缓冲 512" },
    ]),
    [],
    "术语、纯文本提示、大数字和中文正文不误报",
);

// .num 与所在元素：字号恒等；中文字重、字体族也恒等；英法字重等于 --fw-ui。
const sans = '"Miciri Sans", sans-serif';
const mono = '"Miciri Mono", sans-serif';
const numZh = {
    lang: "zh",
    number: true,
    text: "15",
    family: "Miciri Sans",
    stack: sans,
    size: 12.5,
    weight: 600,
    fwUi: 500,
    parent: { size: 12.5, weight: 600, stack: sans },
};
const numEn = {
    ...numZh,
    lang: "en",
    family: "Miciri Mono",
    stack: mono,
    weight: 500,
    parent: { size: 12.5, weight: 500, stack: sans },
};
run.eq(
    fontRoleProblems([numZh, numEn, { ...numEn, lang: "fr", weight: 400, fwUi: 400 }]),
    [],
    "正例：中文数字与所在元素一致，英法数字字重等于 --fw-ui（浅玻璃面 500，深色面 400）",
);
for (const bad of [
    { ...numZh, size: 11 },
    { ...numEn, size: 11 },
    { ...numZh, weight: 500 },
    { ...numZh, stack: mono },
    { ...numEn, weight: 400 },
    { ...numEn, fwUi: 400 },
    { ...numEn, weight: 600 },
    { ...numZh, size: NaN },
])
    run.eq(fontRoleProblems([bad]).length, 1, "反例：数字与所在元素不协调 " + JSON.stringify(bad));
// 英法读数里数字与单位之间的空格：单独的 .num__gap 用正文字体画；等宽文字节点里不得留着“数字 空格 单位”。
const gapEn = { lang: "en", gap: true, text: " ", family: "Miciri Sans" };
run.eq(
    fontRoleProblems([
        gapEn,
        { ...gapEn, lang: "fr", text: "\u00a0" },
        { ...gapEn, lang: "zh", family: "Miciri Mono" },
        { lang: "en", family: "Miciri Mono", text: "12" },
        { lang: "en", family: "Miciri Mono", text: "dB" },
        { lang: "fr", family: "Miciri Mono", text: "16\u202f000" },
        { lang: "zh", family: "Miciri Mono", text: "48 kHz" },
        { lang: "en", family: "Miciri Mono", text: "−18..−6" },
        { ...gapEn, text: "." },
        { ...gapEn, lang: "fr", text: "," },
        { lang: "zh", family: "Miciri Mono", number: true, text: "9.0" },
        { lang: "fr", family: "Miciri Mono", text: "−9,6" },
    ]),
    [],
    "正例：单位前的空格和小数点是正文字体、法语分组空格留在数字里、中文和单独的等宽数字不管",
);
for (const bad of [
    { ...gapEn, family: "Miciri Mono" },
    { ...gapEn, lang: "fr", text: ",", family: "Miciri Mono" },
    { lang: "en", family: "Miciri Mono", number: true, text: "9.0" },
    { lang: "fr", family: "Miciri Mono", number: true, text: "7,5" },
    { ...gapEn, lang: "fr", text: "\u00a0", family: "Miciri Mono" },
    { lang: "en", family: "Miciri Mono", text: "48 kHz" },
    { lang: "fr", family: "Miciri Mono", text: "15\u00a0cm" },
    { lang: "en", family: "Miciri Mono", text: "−3.0 dBFS" },
    { ...gapEn, family: "Consolas" },
])
    run.eq(fontRoleProblems([bad]).length, 1, "反例：单位前的空格画成等宽 " + JSON.stringify(bad));
// 空格的父元素是 flex/grid 容器时，数字、空格、单位各成一个弹性项，容器的 gap 加在空格两边：所有语言都报。
for (const bad of [
    { ...gapEn, flexItem: true },
    { ...gapEn, lang: "zh", family: "Miciri Mono", flexItem: true },
])
    run.eq(fontRoleProblems([bad]).length, 1, "反例：单位前的空格成了弹性项 " + JSON.stringify(bad));
run.eq(
    fontRoleProblems([{ ...numZh, size: 11, weight: 500 }]).length,
    2,
    "反例：旧选择器把中文整句里的数字压成 11px、500，字号与字重各报一条",
);

// 执行页面冒烟实际交给浏览器的采集代码，覆盖没有 .num 的整个文字节点。
const visibleText = (
    data,
    {
        lang = "en",
        family = "Miciri Sans",
        selector = "",
        size = 13,
        weight = 400,
        fwUi = 500,
        parent = null,
        display = "inline",
    } = {},
) => {
    const el = {
        display,
        childNodes: [{ nodeType: 3, data }],
        fontFamily: `"${family}", sans-serif`,
        fontSize: `${size}px`,
        fontWeight: String(weight),
        fwUi,
        parentElement: parent,
        getClientRects: () => [{}],
        matches: (query) => query.split(/,\s*/).includes(selector),
        closest: (query) => (query === "[lang]" ? { getAttribute: () => lang } : el.matches(query) ? el : null),
    };
    return el;
};
const collect = async (elements, want, label) => {
    const doc = {
        body: { querySelectorAll: () => elements },
        defaultView: {
            getComputedStyle: ({ fontFamily, fontSize, fontWeight, fwUi, display }) => ({
                visibility: "visible",
                display,
                fontFamily,
                fontSize,
                fontWeight,
                getPropertyValue: (name) => (name === "--fw-ui" ? ` ${fwUi}` : ""),
            }),
        },
        createRange: () => ({
            selectNodeContents() {},
            getBoundingClientRect: () => ({ width: 1 }),
        }),
    };
    const page = { eval: (source) => runInNewContext(source, { doc }) };
    await checkFontRoles({ eq: (got) => run.eq(got, want, label) }, page, "doc", label);
};
for (const lang of ["en", "fr"]) {
    await collect([visibleText("Buffer 512", { lang })], ["读数未用等宽字体：Buffer 512"], lang + "：采集漏包的数字");
    const host = visibleText("Buffer ", { lang });
    await collect(
        [host, visibleText("512", { lang, family: "Miciri Mono", selector: ".num", weight: 500, parent: host })],
        [],
        lang + "：正确拆分的缓冲读数",
    );
}
// 单位前的空格（.num__gap）走同一段采集：纯空白也要采到；父元素是 flex 容器时所有语言都报。
for (const lang of ["en", "fr", "zh"]) {
    const sp = lang === "fr" ? "\u00a0" : " ";
    const chip = (display) => visibleText("48", { lang, family: "Miciri Mono", display });
    const gapIn = (parent, family = lang === "zh" ? "Miciri Mono" : "Miciri Sans") =>
        visibleText(sp, { lang, family, selector: ".num__gap", parent });
    await collect([gapIn(chip("inline"))], [], lang + "：普通行内读数里的单位前空格不报");
    await collect(
        [gapIn(chip("inline-flex"))],
        [`读数里单位前的空格或小数点成了弹性项，父元素是 flex/grid：${JSON.stringify(sp)}`],
        lang + "：单位前空格直接放进 flex 芯片要报",
    );
    if (lang !== "zh")
        await collect(
            [gapIn(chip("inline"), "Miciri Mono")],
            [`读数里单位前的空格或小数点没用正文字体（Miciri Mono）：${JSON.stringify(sp)}`],
            lang + "：单位前空格用了等宽字要报",
        );
}

// .num 与所在元素协调：推荐距离整句（12.5px、600）里嵌着 .num。旧的 .recd span 误伤嵌套的 .num，
// 把它压成 11px、500，这里要用采集到的真实计算样式把它抓出来。
const recSentence = (lang, weight = 600) => visibleText("推荐距离约 ", { lang, size: 12.5, weight });
const recNum = (lang, o) =>
    visibleText("15", { lang, selector: ".num", parent: recSentence(lang, o.parentWeight), ...o });
await collect(
    [recNum("zh", { size: 11, weight: 500 })],
    ["数字字号 11px 与所在元素 12.5px 不同：15", "数字字重 500 应与所在元素 600 相同：15"],
    "中文：旧选择器把整句里的数字压成 11px、500，字号与字重都要报",
);
await collect([recNum("zh", { size: 12.5, weight: 600 })], [], "中文：数字与整句字号、字重、字体族一致，不报");
await collect(
    [recNum("zh", { size: 12.5, weight: 600, family: "Miciri Mono" })],
    ["数字字体族应与所在元素相同：15"],
    "中文：数字换了字体族要报",
);
for (const lang of ["en", "fr"]) {
    await collect(
        [recNum(lang, { size: 11, weight: 500, family: "Miciri Mono", parentWeight: 600 })],
        ["数字字号 11px 与所在元素 12.5px 不同：15"],
        lang + "：旧选择器把整句里的数字压成 11px 要报",
    );
    await collect(
        [recNum(lang, { size: 12.5, weight: 500, family: "Miciri Mono", parentWeight: 500 })],
        [],
        lang + "：浅玻璃面上数字 500、与整句同字号，不报",
    );
    await collect(
        [recNum(lang, { size: 12.5, weight: 400, fwUi: 400, family: "Miciri Mono", parentWeight: 400 })],
        [],
        lang + "：深色面上 --fw-ui 是 400，数字 400 不报",
    );
    await collect(
        [recNum(lang, { size: 12.5, weight: 500, fwUi: 400, family: "Miciri Mono", parentWeight: 400 })],
        ["英法数字字重 500 应等于 --fw-ui 400：15"],
        lang + "：深色面上数字写死 500 要报",
    );
}
await collect(
    [
        visibleText("100%", { selector: ".sc-tip" }),
        visibleText("© 2026", { selector: "[data-part='about-copyright']" }),
        visibleText("Contact 2", { selector: "[data-part='about-contact']" }),
        visibleText("Summary 512", { selector: ".mc-copy__text" }),
        visibleText("Host 2", { selector: ".dg__title > .sc-chip" }),
        visibleText(" secondes", { lang: "fr" }),
        visibleText("−6.0", { selector: ".readout__val", family: "Space Grotesk" }),
        visibleText("Buffer 512", { selector: "[data-tip]" }),
    ],
    ["读数未用等宽字体：Buffer 512"],
    "仅豁免清单中的来源，带悬停提示的触发器仍检查",
);

run.finish();
