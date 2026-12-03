// SPDX-License-Identifier: GPL-3.0-or-later
//
// 数字的显示格式：小数点、数字与单位之间的空格随界面语言走。
//
// 中文与英文用小数点、数字和单位之间一个普通空格；法语用小数逗号（−9,0 dBTP），数字与单位之间用不换行空格，
// 免得单位被折到下一行。显示用的数字一律经本模块出，不要在显示处直接写 toFixed：
// 用 toFixed 的另一类用途（写进 CSS 变量、SVG 坐标）不是给人看的，必须保持点号，不经本模块。
//
// 唯一的模块级状态是当前语言：外壳每次渲染前调用 setNumberLocale(lang)，之后各页面按这个语言出数字。
// 默认（没调用过）是点号和普通空格，Node 里的核心函数测试因此不受影响。
// 模块顶层没有副作用，也不触碰 window 或 document。

const NBSP = "\u00a0";

let french = false;

/** 设置显示数字用的语言。只有法语改变格式，其余语言一律用点号。 */
export function setNumberLocale(lang) {
    french = lang === "fr";
}

/** 把一段已格式化的数字文字里的小数点换成当前语言的小数分隔符（只换第一个点：一个数字只有一个小数点）。 */
export function decimal(text) {
    const s = String(text);
    return french ? s.replace(".", ",") : s;
}

/** toFixed 的显示版本。 */
export function fixed(v, digits) {
    return decimal(v.toFixed(digits));
}

/** 把 Hz 换成 kHz，最多显示一位小数，单位由调用方加。 */
export const kHz = (hz) => decimal(+(hz / 1000).toFixed(1));

/** 整数的显示版本：四舍五入；法语五位及以上的数每三位用窄不换行空格分组（16 000），四位不分，其余语言不分组。 */
export function integer(v) {
    const r = Math.round(v);
    const s = String(r);
    return french && Math.abs(r) >= 10000 ? s.replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f") : s;
}

/** 数字与单位连写：法语用不换行空格，其余用普通空格。 */
export function withUnit(num, unit) {
    return `${num}${french ? NBSP : " "}${unit}`;
}
