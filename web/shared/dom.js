// SPDX-License-Identifier: GPL-3.0-or-later
// Derived from synchain-oss/rinne; see upstream/web.json
//
// 共享件的 DOM 小工具：建元素、建 SVG、取词条。
//
// 为什么单独一份：门禁禁止一切字符串转 HTML 的写法（见 smoke-no-html-sinks），共享件只能靠
// DOM API 搭结构。这里把「建元素 + 设属性 + 挂子节点」收成两个函数，文字一律走 textContent 或文本节点。
//
// 模块顶层没有副作用，也不触碰 window 或 document；el() 与 svg() 被调用时才读 document，
// 所以纯函数部分（makeT、图标路径）在 Node 里可以直接 import。

import { readingValues } from "./strings-common.js";
import { dict, format, formatParts } from "./i18n.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * 词条取值函数：t(key, vals) 按当前语言取词条并填占位符。
 * 取不到的键返回键名本身：缺词条在界面上是一眼可见的键名，冒烟用这个特征抓它，而不是静默留空。
 * 第三个参数传 nodes 或 svg 时只供界面显示，复制、提示与无障碍名称仍取纯文本。
 * @param {string} lang zh、en 或 fr
 */
export function makeT(lang) {
    const fixed = readingValues(lang);
    return (key, vals, mode) => {
        const table = dict(lang);
        const raw = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : key;
        return mode ? fmtNodes(raw, vals, mode, fixed) : format(raw, vals, fixed);
    };
}

// 只在数值占位符后收紧跟的单位。保留原空格（含法文不换行空格），不把后面的单词算进去。
const UNIT =
    /^(?:[ \u00a0\u202f]?(?:dB\(A\)|dBTP|dBFS(?:\(A\))?|dB|kHz|Hz|ms|cm|m|s|%|×|°|\/min|semitones|demi-tons))(?!\p{L})/u;

/** 只拆词条里的占位符。普通值交给 append 当文本，节点原样插入；同一数值每次出现都建新节点。 */
export function fmtNodes(text, vals, mode, defaults) {
    const seen = new Set();
    const parts = formatParts(text, vals, defaults, (value) => {
        if (typeof Node === "undefined" || !(value instanceof Node)) return String(value);
        // 同一节点不能同时挂在两处，后续出现保留它的整个子树。
        if (seen.has(value)) return value.cloneNode(true);
        seen.add(value);
        return value;
    });
    for (let i = 1; mode && i < parts.length; i += 2) {
        const value = parts[i];
        if (typeof value !== "string" || !/^(?:[+−±≈<>≤≥-]?\s*[\d∞]|—$)/.test(value)) continue;
        // 分数、区间和正负号随数值一起显示，比较句里的方向箭头留给正文。
        let reading = value;
        if (parts[i - 1].endsWith("±")) {
            parts[i - 1] = parts[i - 1].slice(0, -1);
            reading = "±" + reading;
        }
        const next = parts[i + 2];
        if (["/", "–", ".."].includes(parts[i + 1]) && typeof next === "string" && /^[+−-]?\d/.test(next)) {
            reading += parts[i + 1] + next;
            parts[i] = parts[i + 1] = "";
            i += 2;
        }
        const unit = UNIT.exec(parts[i + 1])?.[0] ?? "";
        parts[i + 1] = parts[i + 1].slice(unit.length);
        parts[i] =
            mode === "svg" ? svg("tspan", { class: "num" }, unitGap(reading + unit, "svg")) : num(reading + unit);
    }
    const kids = parts.filter((p) => p !== "");
    return mode === "nodes" ? kids.flatMap(keepWords) : kids;
}

// 英文的 re-test（re-testing）：连字符后面能折行，“re- / test”读着费劲。只把这个词包进不折行的 span（.nobr），文字不变。
const KEEP_WORD = /\b(re-test(?:ing)?)\b/i;
const keepWords = (part) =>
    typeof part !== "string" || !KEEP_WORD.test(part)
        ? [part]
        : part
              .split(new RegExp(KEEP_WORD, "gi"))
              .map((s, i) => (i % 2 ? el("span", { class: "nobr" }, s) : s))
              .filter((s) => s !== "");

// 数字（或占位的 —）与紧跟的单位之间的那一个空格。后面必须是字母、%、°、× 或 /min 这类单位：
// 法语五位数里的分组空格后面是数字，留在数字里；“1 / 5”这类分隔也不算。
// 前一个字符用捕获组而不用后行断言：macOS 上较旧的系统 WebKit（Safari 16.4 之前）不认后行断言，整个模块会解析失败。
// 第二支是小数点或小数逗号（两边都是数字）：“−12..−6” 的两个点、“1 / 5” 都不算。英文千分位逗号（1,000）同样包住，
// 画法和小数点一致；目前没有读数这样写。
const UNIT_GAP = /([\d∞—])([ \u00a0\u202f])(?=\p{L}|[%°×]|\/\p{L})|(\d)([.,])(?=\d)/gu;

/**
 * 把读数文字拆成文字段与 .num__gap 节点（mode 为 "svg" 时建 tspan）；.num__gap 包单位前的空格，也包小数点或小数逗号。
 * 为什么：英法的读数用等宽字（.num、.sc-num 等），空格落在等宽字里会画成和数字一样宽的整格，看着像两个空格；
 * 小数点和小数逗号同理，“9,0 dB” 看着像 “9 , 0 dB”。
 * tokens.css 让 .num__gap 在英法下改用正文字体画。字符原样保留（空格仍是普通空格、U+00A0 或 U+202F），
 * 所以 textContent、复制出的文字和无障碍名称都不变；数字与单位仍在同一个等宽、不换行的元素里。
 * 结果可以直接作为 el()/svg() 的子节点或 text 属性。
 */
export function unitGap(text, mode) {
    const s = String(text);
    const out = [];
    let last = 0;
    for (const m of s.matchAll(UNIT_GAP)) {
        const at = m.index + (m[1] ?? m[3]).length;
        const gap = m[2] ?? m[4];
        if (at > last) out.push(s.slice(last, at));
        out.push(mode === "svg" ? svg("tspan", { class: "num__gap" }, gap) : el("span", { class: "num__gap" }, gap));
        last = at + gap.length;
    }
    if (last < s.length || !out.length) out.push(s.slice(last));
    return out;
}

export const num = (value) => el("span", { class: "num" }, unitGap(value));

/** 把一组属性写到节点上：class、style（对象）、data（对象）、aria（对象）、on（事件表）、text 和普通属性。 */
function applyAttrs(node, attrs) {
    if (!attrs) return;
    for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === "class") node.setAttribute("class", v);
        else if (k === "text" && Array.isArray(v)) append(node, v);
        else if (k === "text") node.textContent = v;
        else if (k === "style" && typeof v === "object") {
            for (const [p, val] of Object.entries(v)) {
                if (p.startsWith("--")) node.style.setProperty(p, String(val));
                else node.style[p] = val;
            }
        } else if (k === "data") {
            for (const [dk, dv] of Object.entries(v)) {
                if (dv !== undefined && dv !== null && dv !== false)
                    node.setAttribute("data-" + dk, dv === true ? "1" : String(dv));
            }
        } else if (k === "aria") {
            for (const [ak, av] of Object.entries(v)) {
                if (av !== undefined && av !== null) node.setAttribute("aria-" + ak, String(av));
            }
        } else if (k === "on") {
            for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
        } else node.setAttribute(k, v === true ? "" : String(v));
    }
}

function append(node, kids) {
    for (const kid of kids.flat(Infinity)) {
        if (kid === undefined || kid === null || kid === false) continue;
        node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
}

/**
 * 中文句子里标点后面的折行机会：文字原样，只在标点后插 <wbr>。给 word-break: keep-all 的文字用。
 * Chromium 在 keep-all 下仍会在中文标点后折行，macOS 的 WebKit 不会：整句当成一个词，撑出卡片，或从字中间断开。
 * 标点后面紧跟着收尾的引号、括号或别的标点时不插，免得它们落到行首。kids 是字符串、节点或它们的数组。
 */
export function clauseBreaks(...kids) {
    const out = [];
    for (const kid of kids.flat(Infinity)) {
        if (typeof kid !== "string") {
            out.push(kid);
            continue;
        }
        // split 带捕获组：奇数位是“一段文字加标点”，偶数位是剩下的文字
        kid.split(/([^，。；：！？、]*[，。；：！？、]+[”’」』）》】]*)/).forEach((part, i) => {
            if (part) out.push(part);
            if (i % 2 === 1) out.push(document.createElement("wbr"));
        });
    }
    if (out[out.length - 1]?.tagName === "WBR") out.pop();
    return out;
}

/** 建 HTML 元素。kids 可以是节点、字符串或它们的数组，假值被忽略。 */
export function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    applyAttrs(node, attrs);
    append(node, kids);
    return node;
}

/** 建 SVG 元素。 */
export function svg(tag, attrs, ...kids) {
    const node = document.createElementNS(SVG_NS, tag);
    applyAttrs(node, attrs);
    append(node, kids);
    return node;
}

/** 清空节点的子节点。 */
export function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
    return node;
}
