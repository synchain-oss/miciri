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
        parts[i] = mode === "svg" ? svg("tspan", { class: "num" }, reading + unit) : num(reading + unit);
    }
    return parts.filter((p) => p !== "");
}

export const num = (value) => el("span", { class: "num" }, value);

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
