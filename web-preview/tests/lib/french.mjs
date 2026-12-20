// SPDX-License-Identifier: GPL-3.0-or-later
//
// 法语排版检查：词条冒烟（静态的词条文本）与法语页面冒烟（渲染出来的文本）共用。
// 规则：冒号、分号、问号、叹号之前与书名号内侧是窄不换行空格（U+202F）；数字与单位之间是不换行空格（U+00A0）；撇号用弯的。

export const NNBSP = "\u202f";
export const NBSP = "\u00a0";
// 数字与单位之间必须是不换行空格：数字可以是字面数字，也可以是占位符 {x}；单位后面不能再接字母或数字（`s` 与 `secondes` 要区分）
const NUM_UNIT = /([\d}]) (dBTP|dBFS|dB\(A\)|dB|kHz|Hz|cm|ms|s|m|%)(?![\p{L}\d])/u;

/**
 * 法语排版：返回这一条违反的规则列表。
 *  - 冒号、分号、问号、叹号之前是窄不换行空格（U+202F），不是普通空格，也不能紧贴前一个字；
 *  - 书名号 « » 内侧是窄不换行空格；
 *  - 数字（或占位符）与单位之间是不换行空格（U+00A0）；
 *  - 撇号用弯的 ’（U+2019），不用直的 '；不用直的双引号；没有连续空格。
 */
export function frenchTypographyProblems(text) {
    const out = [];
    for (const m of text.matchAll(/[:;?!]/g)) {
        const prev = text[m.index - 1];
        if (m.index === 0) continue;
        if (prev !== NNBSP) out.push(`"${m[0]}" 前应是窄不换行空格，实际是 ${JSON.stringify(prev)}`);
    }
    for (const m of text.matchAll(/«/g)) if (text[m.index + 1] !== NNBSP) out.push("« 后应是窄不换行空格");
    for (const m of text.matchAll(/»/g)) if (text[m.index - 1] !== NNBSP) out.push("» 前应是窄不换行空格");
    if (NUM_UNIT.test(text)) out.push("数字与单位之间应是不换行空格");
    if (text.includes("'")) out.push("撇号应是弯的 ’");
    if (text.includes('"')) out.push("不用直的双引号");
    if (/ {2,}/.test(text)) out.push("有连续空格");
    // 拼接用的分隔串（“, ”、复制结果的开头词 “Miciri : ”）末尾带一个普通空格是有意的，别的串不许带首尾空格
    const body = /(,|\u202f:) $/.test(text) ? text.slice(0, -1) : text;
    if (body !== body.trim()) out.push("首尾有空格");
    if (text.includes(NBSP + NBSP)) out.push("连续的不换行空格");
    return out;
}

const KEY_RESIDUE = /\b(?:common|shell|about|flow|meter|report|detail|guide|phrase)\.[a-z][A-Za-z0-9.-]*/;
const UNIT_PLAIN_SPACE = /\d (?:dBTP|dBFS|dB|kHz|Hz|cm|ms|s|m|%)(?![\p{L}\d])/u;

/**
 * 页面里渲染出来的文字（innerText）：返回违反的规则列表。词条的静态检查拦不住拼接出来的、数字格式化出来的文字，这里补上：
 *  - 汉字与全角标点（语言按钮的“中文”和页眉的字标“見切り”除外）；
 *  - 词条键名、花括号、undefined、null、NaN 残留；
 *  - 小数点是点而不是逗号（版本号 0.1.0 不算：三段的数不匹配）；
 *  - 冒号、分号、问号、叹号前是普通空格，或紧贴前一个字（后面是空白或行尾才算标点；网址里的冒号不算）；
 *  - 数字与单位之间是普通空格。
 */
export function renderedFrenchProblems(text) {
    const t = text.replace(/中文|見切り/g, "");
    const out = [];
    if (/[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/.test(t)) out.push("有汉字或全角标点");
    const key = KEY_RESIDUE.exec(t);
    if (key) out.push(`词条键名残留：${key[0]}`);
    if (/[{}]|undefined|\bnull\b|NaN/.test(t)) out.push("有花括号、undefined、null 或 NaN");
    const dots = t.match(/(?<![\d.])\d+\.\d+(?![\d.])/g);
    if (dots) out.push(`小数点应是逗号：${dots.slice(0, 4).join("、")}`);
    const plain = / [:;?!](?=\s|$)/.exec(t);
    if (plain) out.push(`标点前是普通空格：${JSON.stringify(t.slice(Math.max(0, plain.index - 12), plain.index + 3))}`);
    const tight = /[^\s\u202f\u00a0\d][:;?!](?=\s|$)/.exec(t);
    if (tight) out.push(`标点前没有空格：${JSON.stringify(t.slice(Math.max(0, tight.index - 11), tight.index + 3))}`);
    const unit = UNIT_PLAIN_SPACE.exec(t);
    if (unit) out.push(`数字与单位之间是普通空格：${JSON.stringify(unit[0])}`);
    return out;
}
