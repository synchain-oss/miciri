// SPDX-License-Identifier: GPL-3.0-or-later
//
// 词条检查：zh、en、fr 三种语言的键完全一致、占位符一致、en 与 fr 里没有汉字、没有 emoji 或字符图标；
// fr 的排版（冒号等标点前与书名号内侧是窄不换行空格，数字与单位之间是不换行空格，撇号是弯的）；
// 合并时键不重名；源码里用到的词条键都存在。再用坏样例证明这些检查会变红。
//
// 用法：node web-preview/tests/smoke-i18n.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { listFiles, readText } from "./lib/files.mjs";
import { NBSP, NNBSP, frenchTypographyProblems, renderedFrenchProblems } from "./lib/french.mjs";

const ROOT = repoRoot();
const run = createRun("词条（zh、en 与 fr）");
const load = async (rel) => (await import(pathToFileURL(path.join(ROOT, rel)).href)).default;

// 汉字之外还要拦全角标点（：，（ 等）：en 词条里混进一个全角冒号，肉眼在等宽字体里很难发现
const FULLWIDTH_PUNCT = /[\u3000-\u303f\uff00-\uffef]/;
const HAN = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u;
const PICTO = /[\p{Extended_Pictographic}✓✔⚠]/u;
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

/** 返回错误列表；空表表示通过。fr 缺省（旧调用方式）时只比 zh 与 en。 */
export function checkDict(zh, en, fr = null) {
    const errors = [];
    const zk = Object.keys(zh);
    const ek = Object.keys(en);
    for (const k of zk) if (!(k in en)) errors.push(`en 缺键 ${k}`);
    for (const k of ek) if (!(k in zh)) errors.push(`zh 缺键 ${k}`);
    if (fr) {
        const fk = Object.keys(fr);
        for (const k of zk) if (!(k in fr)) errors.push(`fr 缺键 ${k}`);
        for (const k of fk) if (!(k in zh)) errors.push(`zh 缺键 ${k}（fr 里有）`);
    }
    for (const k of zk.filter((x) => x in en)) {
        if (typeof zh[k] !== "string" || typeof en[k] !== "string" || !zh[k] || !en[k])
            errors.push(`${k} 必须是非空字符串`);
        if (placeholders(zh[k]).join() !== placeholders(en[k]).join()) errors.push(`${k} 两种语言的占位符不一致`);
        if (HAN.test(en[k])) errors.push(`${k} 的 en 里有汉字`);
        if (PICTO.test(zh[k]) || PICTO.test(en[k])) errors.push(`${k} 里有 emoji 或字符图标，图标一律用描边 SVG`);
        if (fr && k in fr) {
            if (typeof fr[k] !== "string" || !fr[k]) {
                errors.push(`${k} 的 fr 必须是非空字符串`);
                continue;
            }
            if (placeholders(zh[k]).join() !== placeholders(fr[k]).join()) errors.push(`${k} 的 fr 占位符与 zh 不一致`);
            if (HAN.test(fr[k])) errors.push(`${k} 的 fr 里有汉字`);
            if (PICTO.test(fr[k])) errors.push(`${k} 的 fr 里有 emoji 或字符图标`);
            for (const p of frenchTypographyProblems(fr[k])) errors.push(`${k} 的 fr 排版：${p}`);
        }
    }
    return errors;
}

/** 去掉行尾的 // 注释；引号里的 // 不算注释（按引号配对逐字符扫，认反斜杠转义）。 */
export function stripLineComment(line) {
    let quote = null;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quote) {
            if (c === "\\") i++;
            else if (c === quote) quote = null;
        } else if (c === '"' || c === "'" || c === "`") {
            quote = c;
        } else if (c === "/" && line[i + 1] === "/") {
            return line.slice(0, i);
        }
    }
    return line;
}

/**
 * 页面层源码（非词条文件）里，字符串字面量不得夹全角标点：面向用户的标点要随语言走，必须在词条里。
 * 先去掉整行注释与行尾注释再扫；只用在外壳页面层，开发者向的报错文案不在此列。
 * @returns {string[]} 命中的行
 */
export function findFullwidthLiterals(src) {
    const hits = [];
    for (const raw of src.split("\n")) {
        const line = stripLineComment(raw);
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
        for (const m of line.matchAll(/"[^"\n]*"|`[^`\n]*`|'[^'\n]*'/g)) {
            if (FULLWIDTH_PUNCT.test(m[0])) hits.push(raw.trim());
        }
    }
    return hits;
}

/**
 * 维护者审阅后定下的用语：词条里不再出现旧说法。返回违反的规则列表（每条带键与规则名）。
 * 中文：左右两个声道一律叫“声道”，不用“路”“通道”；界面不预设用户在唱歌；步骤名是“连接”与“底噪”，不再是“接通”与“安静”；
 *   峰值不写“真峰值”（detail.r.tp 与采样峰值同表对照，要区分，是唯一例外）。
 * 英文与法语：不再有步骤名 Quiet 与 Silence，不再让人 sing 与 chanter，法语的左右两个声道写 canal，不写 voie。
 * 三种语言都管：左栏信号药丸（meter.sig.*）里不写省略号字符 …（U+2026）。药丸用 10 px 的等宽字、字距 1 px，1× 下 … 糊成一条
 *   6 px 的实线，读成下划线；维护者写的就是三个句点，在 1× 下是清楚的三个点。
 * allow：规则的 allow 列出允许的键；keys 限定规则只管哪些键。“保持安静”“安静下来”是形容词，“已接通”是动词，都不算步骤名。
 */
const PILL_ELLIPSIS = {
    name: "药丸里的省略号写三个句点（… 在 1× 的等宽小字里糊成下划线）",
    re: /…/,
    keys: /^meter\.sig\./,
};
export const TERM_RULES = {
    zh: [
        PILL_ELLIPSIS,
        { name: "左路、右路、两路、一路、每路、{ch}路（应写声道）", re: /[左右两一每]路|\}路/ },
        { name: "通道（应写声道）", re: /通道/ },
        { name: "真峰值（应写峰值）", re: /真峰值/, allow: ["detail.r.tp"] },
        { name: "步骤名接通（应写连接）", re: /(?<!已)接通/ },
        { name: "步骤名安静（应写底噪）", re: /(?<!保持)安静(?!下来)/ },
        { name: "唱（不预设用户在唱歌，应写发声或录音）", re: /唱/ },
    ],
    en: [
        PILL_ELLIPSIS,
        {
            name: "步骤名 Quiet（应写 Noise floor）",
            re: /\bQuiet\b|\bquiet (?:re-?)?test\b|(?:[Tt]est|[Gg]ain,?(?: and)?|\band) quiet\b/,
        },
        { name: "sing（不预设用户在唱歌）", re: /\bsing(?:s|ing)?\b|\bsang\b/i },
    ],
    fr: [
        PILL_ELLIPSIS,
        { name: "步骤名 silence（应写 bruit de fond）", re: /\bsilence\b/i },
        { name: "voie（应写 canal）", re: /\bvoies?\b/i },
        { name: "chanter（不预设用户在唱歌）", re: /\bchant(?:e|ez|ons|er|ent|ant)?\b/i },
    ],
};
/** @returns {string[]} 违反的规则，每条形如 “键：规则名” */
export function termProblems(dict, rules = TERM_RULES) {
    const out = [];
    for (const lang of Object.keys(rules)) {
        for (const [k, v] of Object.entries(dict[lang] || {})) {
            for (const r of rules[lang])
                if (r.re.test(v) && !(r.allow || []).includes(k) && (!r.keys || r.keys.test(k)))
                    out.push(`${lang} ${k}：${r.name}`);
        }
    }
    return out;
}

/**
 * 中文文档里的用语也跟界面一致：左右两个声道不写“两路”“一路”“每路”“通道”，步骤名是“连接”，不是“接通”（“已接通”是动词）。
 * 只管面向读者的用语；算法文档里作为技术术语的“真峰值”与标定数据来源“唱歌位置”不在这里。CHANGELOG 记着旧说法的改名，不扫。
 * @returns {string[]} 命中的行，每条形如 “行号：规则名”
 */
export const DOC_TERM_RULES = [
    { name: "声道写“声道”，不写“两路”“一路”“每路”“通道”", re: /[左右两一每哪]一?路|\}路|通道/ },
    { name: "步骤名是“连接”，不是“接通”", re: /(?<!已)接通/ },
];
export const DOC_TERM_FILES = [
    "README.zh-CN.md",
    "docs/USER_GUIDE.zh-CN.md",
    "docs/KNOWN_ISSUES.md",
    "docs/DAW_COMPATIBILITY.md",
    "docs/HOST_PROBE.md",
    "docs/ARCHITECTURE.md",
    "docs/ALGORITHMS.md",
    "tests/host/README.md",
];
export function docTermProblems(text, rules = DOC_TERM_RULES) {
    const out = [];
    text.split("\n").forEach((line, i) => {
        for (const r of rules) if (r.re.test(line)) out.push(`${i + 1}：${r.name}`);
    });
    return out;
}

const DICT_FILES = [
    "web/shared/strings-common.js",
    "web/app/shell/shell-strings.js",
    "web/app/flow/flow-strings.js",
    "web/app/meter/meter-strings.js",
    "web/app/report/report-strings.js",
    "web/app/detail/detail-strings.js",
    "web/app/guide/guide-strings.js",
];
const parts = [];
for (const f of DICT_FILES) {
    const d = await load(f);
    parts.push(d);
    run.eq(checkDict(d.zh, d.en, d.fr), [], `${f}：三种语言的词条应一致，fr 排版正确`);
    run.eq(termProblems(d), [], `${f}：词条里不应再有维护者审阅后淘汰的旧说法`);
}

for (const f of DOC_TERM_FILES)
    run.eq(docTermProblems(readText(ROOT, f)), [], `${f}：中文文档里不应再有“两路”“一路”“通道”“接通”这些旧说法`);

// 合并：键重名要抛错
const { mergeDicts } = await import(pathToFileURL(path.join(ROOT, "web/shared/i18n.js")).href);
let merged = null;
try {
    merged = mergeDicts(...parts);
} catch (e) {
    run.check(false, `共享与外壳的词条合并失败：${e.message}`);
}
run.check(merged !== null, "词条合并成功");
let threw = false;
try {
    mergeDicts(parts[0], parts[0]);
} catch {
    threw = true;
}
run.check(threw, "同一个键出现在两份里，mergeDicts 应当抛错");
let missingFr = false;
try {
    mergeDicts({ zh: { a: "好" }, en: { a: "ok" } });
} catch {
    missingFr = true;
}
run.check(missingFr, "某一份缺 fr，mergeDicts 应当抛错");

// 源码里的词条键必须存在：外壳与共享件用 common.、shell.、about.，流程页用 flow.，左栏输入卡用 meter.
if (merged) {
    const files = listFiles(ROOT, ["web/shared", "web/app"], [".js"]).filter((f) => !DICT_FILES.includes(f));
    const used = new Set();
    for (const f of files) {
        for (const m of readText(ROOT, f).matchAll(
            /"((?:common|shell|about|flow|meter|report|detail|guide)\.[A-Za-z0-9.-]+)"/g,
        ))
            used.add(m[1]);
    }
    run.check(used.size > 0, "应当能在源码里找到词条键");
    for (const k of used) run.check(k in merged.zh, `源码用到的词条键 ${k} 不在词条表里`);
    run.eq(Object.keys(merged.fr).sort(), Object.keys(merged.zh).sort(), "合并后 fr 与 zh 的键集合相同");
    run.eq(Object.keys(merged.en).sort(), Object.keys(merged.zh).sort(), "合并后 en 与 zh 的键集合相同");
}

// 页面层源码里不夹全角标点（联系行的全角冒号就是这样漏进去的）
for (const f of [
    "web/app/shell/shell-app.js",
    "web/app/shell/shell-main.js",
    "web/app/flow/flow-ui.js",
    "web/app/flow/flow-main.js",
    "web/app/flow/remote-ui.js",
    "web/app/flow/flow-core.js",
    "web/app/meter/meter-ui.js",
    "web/app/meter/meter-core.js",
    "web/app/report/report-ui.js",
    "web/app/report/report-core.js",
    "web/app/report/report-copy.js",
    "web/app/detail/detail-ui.js",
    "web/app/detail/detail-core.js",
    "web/app/detail/evidence-canvas.js",
    "web/app/detail/evidence-core.js",
    "web/app/guide/guide-ui.js",
    "web/app/guide/guide-core.js",
]) {
    run.eq(findFullwidthLiterals(readText(ROOT, f)), [], `${f}：字符串字面量里不应有全角标点，标点放进词条`);
}

// 源码里不放字面的不可见空格（不换行空格、窄不换行空格、数字空格、细空格、零宽空格）：肉眼看和普通空格一样，
// 编辑器一旦把它们规整成普通空格，法语排版的断言会悄悄变味。一律写转义（U+00A0、U+202F）或用常量。
const INVISIBLE = new RegExp(
    `[${NBSP}${NNBSP}${String.fromCodePoint(0x2007)}${String.fromCodePoint(0x2009)}${String.fromCodePoint(0x200b)}]`,
);
/** @returns {number[]} 含字面不可见空格的行号（从 1 起） */
export function findInvisibleSpaces(src) {
    return src.split("\n").flatMap((line, i) => (INVISIBLE.test(line) ? [i + 1] : []));
}
for (const f of listFiles(ROOT, ["web", "web-preview"], [".js", ".mjs", ".css", ".html"])) {
    run.eq(findInvisibleSpaces(readText(ROOT, f)), [], `${f}：源码里不应有字面的不可见空格，写转义`);
}

// 开窗前（还没有快照）按浏览器语言选界面语言：zh 开头中文，fr 开头法语（含地区后缀与大小写），其余英文
const { defaultLang } = await import(pathToFileURL(path.join(ROOT, "web/app/shell/shell-app.js")).href);
const langOf = (language) => defaultLang({ navigator: { language } });
run.eq(langOf("fr-FR"), "fr", "浏览器语言 fr-FR 选法语");
run.eq(langOf("fr-CA"), "fr", "浏览器语言 fr-CA 选法语");
run.eq(langOf("FR"), "fr", "浏览器语言 FR（大写）选法语");
run.eq(langOf("zh-CN"), "zh", "浏览器语言 zh-CN 选中文");
run.eq(langOf("en-US"), "en", "浏览器语言 en-US 选英文");
run.eq(langOf("de-DE"), "en", "浏览器语言 de-DE 不是支持的语言，选英文");
run.eq(langOf(""), "en", "没有语言时选英文");
run.eq(defaultLang(undefined), "en", "没有 window 时选英文");

// 反例：检查要能变红
run.check(findInvisibleSpaces(`const a = "x${NBSP}y";`).length > 0, "反例：源码里字面的不换行空格应当被查出");
run.check(findInvisibleSpaces(`const a = "x${NNBSP}y";`).length > 0, "反例：源码里字面的窄不换行空格应当被查出");
run.check(findInvisibleSpaces('const a = "x y";\nconst b = "\\u202f";').length === 0, "正例：普通空格与转义不算");
run.check(checkDict({ a: "你好" }, {}).length > 0, "反例：en 缺键应当被查出");
run.check(checkDict({ a: "共 {n} 项" }, { a: "items" }).length > 0, "反例：占位符不一致应当被查出");
run.check(checkDict({ a: "好" }, { a: "好 ok" }).length > 0, "反例：en 里有汉字应当被查出");
run.check(checkDict({ a: "好" }, { a: "Contact：x" }).length > 0, "反例：en 里有全角冒号应当被查出");
run.check(findFullwidthLiterals('el("span", { text: `：${C}` });').length > 0, "反例：字面量里的全角冒号应当被查出");
run.check(findFullwidthLiterals('const a = "a // b：c";').length > 0, "反例：字符串里带 // 的字面量不能被当成注释截掉");
run.check(
    findFullwidthLiterals('// 注释里的，没关系\nconst a = "ok"; // 行尾，也没关系').length === 0,
    "正例：注释里的全角标点不算",
);
run.check(checkDict({ a: "好 ✓" }, { a: "ok" }).length > 0, "反例：字符图标应当被查出");
run.check(checkDict({ a: "好" }, { a: "ok" }).length === 0, "正例：干净的词条不应报错");

// fr 的反例：每条规则都要能变红
const OK = { zh: { a: "共 {n} 项", b: "好" }, en: { a: "{n} items", b: "ok" } };
const fr = (a, b = "bon") => checkDict(OK.zh, OK.en, { a, b });
run.check(fr("{n} éléments").length === 0, "正例：干净的 fr 词条不应报错");
run.check(checkDict(OK.zh, OK.en, { a: "{n} éléments" }).length > 0, "反例：fr 缺键应当被查出");
run.check(fr("éléments").length > 0, "反例：fr 占位符缺失应当被查出");
run.check(fr("{x} éléments").length > 0, "反例：fr 占位符写错应当被查出");
run.check(fr("{n} 个").length > 0, "反例：fr 里有汉字应当被查出");
run.check(fr(`Attention : {n}`).length > 0, "反例：冒号前是普通空格应当被查出");
run.check(fr(`Attention: {n}`).length > 0, "反例：冒号前没有空格应当被查出");
run.check(fr(`Vraiment{n}?`).length > 0, "反例：问号前没有空格应当被查出");
run.check(fr(`Attention${NNBSP}: {n}`).length === 0, "正例：冒号前是窄不换行空格");
run.check(fr(`« bon${NNBSP}» {n}`).length > 0, "反例：书名号内侧是普通空格应当被查出");
run.check(fr(`«${NNBSP}bon${NNBSP}» {n}`).length === 0, "正例：书名号内侧是窄不换行空格");
run.check(fr("{n} dB").length > 0, "反例：占位符与单位之间是普通空格应当被查出");
run.check(fr("{n} s").length > 0, "反例：数字与秒之间是普通空格应当被查出");
run.check(fr(`{n}${NBSP}dB`).length === 0, "正例：占位符与单位之间是不换行空格");
run.check(fr("{n} secondes").length === 0, "正例：secondes 不是单位缩写，不要求不换行空格");
run.check(fr("l'écho {n}").length > 0, "反例：直撇号应当被查出");
run.check(fr("l’écho {n}").length === 0, "正例：弯撇号");
run.check(fr("deux  espaces {n}").length > 0, "反例：连续空格应当被查出");

// 旧说法的反例：每条规则都要能变红，形容词与动词的正当用法不能误报
const tp = (zh, en = "ok", fr = "bon", key = "a") =>
    termProblems({ zh: { [key]: zh }, en: { [key]: en }, fr: { [key]: fr } });
run.check(tp("只有左路有声音").length > 0, "反例：左路应当被查出");
run.check(tp("两路相位相反").length > 0, "反例：两路应当被查出");
run.check(tp("只有一路有声音").length > 0, "反例：一路应当被查出");
run.check(tp("每路一根").length > 0, "反例：每路应当被查出");
run.check(tp("{ch}路有声音，{other}路是空的").length > 0, "反例：{ch}路与{other}路应当被查出");
run.check(tp("两个通道是同一个声音").length > 0, "反例：通道应当被查出");
run.check(tp("真峰值").length > 0, "反例：真峰值应当被查出");
run.check(
    tp("真峰值，最响处", "ok", "bon", "detail.r.tp").length === 0,
    "正例：detail.r.tp 与采样峰值对照，保留真峰值",
);
run.check(tp("回到接通页").length > 0, "反例：步骤名接通应当被查出");
run.check(tp("已接通，但电平几乎不动").length === 0, "正例：已接通是动词，不是步骤名");
run.check(tp("下一步：安静").length > 0, "反例：步骤名安静应当被查出");
run.check(tp("安静：保持安静 {sec} 秒").length > 0, "反例：开头的步骤名安静应当被查出");
run.check(tp("保持安静").length === 0, "正例：保持安静是指令，不是步骤名");
run.check(tp("等周围安静下来再拍").length === 0, "正例：安静下来是形容词，不是步骤名");
run.check(tp("用最大音量唱").length > 0, "反例：唱应当被查出");
run.check(tp("左声道和右声道，峰值，连接，底噪，发声").length === 0, "正例：新用语不报");
run.check(tp("好", "Next: Quiet").length > 0, "反例：en 步骤名 Quiet 应当被查出");
run.check(tp("好", "Re-test quiet").length > 0, "反例：en 的 re-test quiet 应当被查出");
run.check(tp("好", "Re-test gain and quiet").length > 0, "反例：en 的 gain and quiet 应当被查出");
run.check(tp("好", "Gain, quiet and room are in range").length > 0, "反例：en 的 Gain, quiet 应当被查出");
run.check(tp("好", "Sing at your loudest").length > 0, "反例：en 的 sing 应当被查出");
run.check(
    tp("好", "Wait until the surroundings are quiet; the sound is too quiet; using the mic").length === 0,
    "正例：en 里 quiet 作形容词不报",
);
run.check(tp("好", "ok", "Suivant : Silence").length > 0, "反例：fr 步骤名 silence 应当被查出");
run.check(tp("好", "ok", "La voie gauche").length > 0, "反例：fr 的 voie 应当被查出");
run.check(tp("好", "ok", "Chantez à pleine voix").length > 0, "反例：fr 的 chanter 应当被查出");
run.check(tp("好", "ok", "Le canal gauche, le bruit de fond, votre voix").length === 0, "正例：fr 的新用语不报");

// 药丸里的省略号：只管 meter.sig.*，别处的省略号不报
const tpk = (k, zh) => termProblems({ zh: { [k]: zh }, en: { [k]: "ok" }, fr: { [k]: "bon" } });
run.check(tpk("meter.sig.idle", "等待输入中…").length > 0, "反例：药丸里的 … 应当被查出");
run.check(tpk("meter.sig.idle", "等待输入中...").length === 0, "正例：药丸里写三个句点");
run.check(tpk("flow.some.key", "稍等…").length === 0, "正例：药丸以外的 … 不报");
run.check(
    termProblems({
        zh: { "meter.sig.idle": "好" },
        en: { "meter.sig.idle": "Waiting…" },
        fr: { "meter.sig.idle": "bon" },
    }).length > 0,
    "反例：en 的药丸 … 应当被查出",
);
run.check(
    termProblems({
        zh: { "meter.sig.idle": "好" },
        en: { "meter.sig.idle": "ok" },
        fr: { "meter.sig.idle": "Attente…" },
    }).length > 0,
    "反例：fr 的药丸 … 应当被查出",
);

// 文档里的旧说法：每条规则都要能变红，动词“已接通”不误报
run.check(docTermProblems("插件收到的主总线仍然是两路").length > 0, "反例：文档里的“两路”应当被查出");
run.check(docTermProblems("收到的是一路极低的噪声").length > 0, "反例：文档里的“一路”应当被查出");
run.check(docTermProblems("每路底噪").length > 0, "反例：文档里的“每路”应当被查出");
run.check(docTermProblems("分析哪一路由界面选").length > 0, "反例：文档里的“哪一路”应当被查出");
run.check(docTermProblems("两个通道是同一个声音").length > 0, "反例：文档里的“通道”应当被查出");
run.check(docTermProblems("回到接通页").length > 0, "反例：文档里的步骤名“接通”应当被查出");
run.check(docTermProblems("已接通，但电平几乎不动").length === 0, "正例：已接通是动词");
run.check(docTermProblems("两个声道相同，只有一个声道有声音，每个声道的底噪").length === 0, "正例：新用语不报");

// 渲染出来的法语文字：每条规则都要能变红
const rf = renderedFrenchProblems;
run.eq(
    rf(`Version 0.1.0 · Signal correct${NNBSP}: -8,4${NBSP}dBTP
中文  见切`),
    [],
    "正例：干净的渲染文字（版本号、语言按钮、字标不算）",
);
run.check(rf("面板").length > 0, "反例：渲染文字里有汉字应当被查出");
run.check(rf("flow.card.mouth").length > 0, "反例：词条键名残留应当被查出");
run.check(rf("Seuil {n}").length > 0, "反例：占位符残留应当被查出");
run.check(rf("valeur undefined").length > 0, "反例：undefined 残留应当被查出");
run.check(rf(`Cible : -9.0${NBSP}dBTP`).length > 0, "反例：小数点是点应当被查出");
run.check(rf(`Cible${NNBSP}: -9,0${NBSP}dBTP`).length === 0, "正例：逗号小数与窄不换行空格");
run.check(rf("Cible : -9,0").length > 0, "反例：冒号前是普通空格应当被查出");
run.check(rf("Cible: -9,0").length > 0, "反例：冒号前没有空格应当被查出");
run.check(rf(`Cible${NNBSP}: https://exemple.fr`).length === 0, "正例：网址里的冒号不算");
run.check(rf("Zoom 1,00 s").length > 0, "反例：数字与单位之间是普通空格应当被查出");
run.check(rf(`Zoom 1,00${NBSP}s`).length === 0, "正例：数字与单位之间是不换行空格");
run.check(rf("Étape 6 sur 7").length === 0, "正例：数字后面跟的不是单位（sur）不算");

run.finish();
