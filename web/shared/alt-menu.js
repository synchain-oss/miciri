// SPDX-License-Identifier: GPL-3.0-or-later
//
// 单独按 Alt 不让宿主进入菜单模式。
//
// 现象：证据波形里用 Alt + 滚轮纵向放大之后，Ctrl + 滚轮的横向缩放没反应，要在波形上点一下才恢复。
// 原因是 Windows 的老规矩：单独按下再松开 Alt，会激活窗口的菜单栏、进入菜单模式。插件窗口在宿主里，
// 菜单模式一起，键盘焦点就离开了 WebView 里的页面，之后的滚轮不再送到页面。Alt + 滚轮这个手势总是以
// 松开 Alt 收尾，所以每用一次都会踩到。
//
// 做法：在整个文档的捕获阶段拦掉单独一个 Alt 的默认动作，按下和松开都拦（菜单模式由松开触发，
// 有的宿主在按下时就先高亮菜单）。插件窗口里没有要用 Alt 打开的菜单，拦掉它不少任何功能。
// 只拦单独的 Alt：
//   - 组合键里的 Alt（Alt + F 之类）key 是那个字母，Alt + F4 的 key 是 F4，都不受影响；
//   - 同时按着 Ctrl、Shift 或 Cmd 的一律放行，那是宿主与系统的快捷键；
//   - Alt + Tab 根本到不了页面。
// macOS 上 Option 单独按下没有默认动作，拦与不拦一样。
//
// 无头浏览器里没有菜单栏、页面也总有焦点，所以这里的效果只能在真实宿主里看；
// 页面冒烟只核对拦了谁、放了谁（smoke-shell-page.mjs）。

/**
 * 这一下按键要不要拦掉默认动作：只有单独的 Alt 要拦。
 * @param {{key?: string, ctrlKey?: boolean, shiftKey?: boolean, metaKey?: boolean} | null | undefined} e
 * @returns {boolean}
 */
export function isBareAlt(e) {
    if (!e || e.key !== "Alt") return false;
    return !e.ctrlKey && !e.shiftKey && !e.metaKey;
}

/**
 * 在文档上挂拦截（捕获阶段，页面里哪个控件停止冒泡都挡不住它）。
 * @param {Document} [doc]
 * @returns {() => void} 解除拦截（测试用；页面挂上就不摘）
 */
export function guardBareAlt(doc = typeof document !== "undefined" ? document : null) {
    if (!doc || typeof doc.addEventListener !== "function") return () => {};
    const onKey = (e) => {
        if (isBareAlt(e)) e.preventDefault();
    };
    doc.addEventListener("keydown", onKey, true);
    doc.addEventListener("keyup", onKey, true);
    return () => {
        doc.removeEventListener("keydown", onKey, true);
        doc.removeEventListener("keyup", onKey, true);
    };
}
