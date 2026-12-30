// SPDX-License-Identifier: GPL-3.0-or-later
//
// 找 Playwright 自带的 WebKit。插件在 macOS 上由系统 WebKit 画，有的问题只在它里面出现（例如焦点引起的滚动推迟到点击之后才做），
// Chromium 的冒烟测不到。这里只认钉版 playwright（web-preview/tests/axe/ 的锁文件）配套的那一版，不用系统的浏览器。
//
// playwright 从 MICIRI_AXE_DEPS 指的目录取，缺省 web-preview/tests/axe/。浏览器先在 PLAYWRIGHT_BROWSERS_PATH 下找；
// 那里只装了 Chromium 时，再到 Playwright 的缺省目录找同一个修订号。装：playwright install webkit。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/** Playwright 不设 PLAYWRIGHT_BROWSERS_PATH 时放浏览器的目录。 */
function defaultBrowsersDir() {
    if (process.platform === "win32")
        return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "ms-playwright");
    if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Caches", "ms-playwright");
    return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "ms-playwright");
}

/** 找到了返回 { webkit, executablePath }（交给 webkit.launch），没找到返回 { missing: 缺什么 }。 */
export function findWebKit() {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const deps = process.env.MICIRI_AXE_DEPS ? path.resolve(process.env.MICIRI_AXE_DEPS) : path.join(here, "..", "axe");
    let webkit;
    try {
        ({ webkit } = createRequire(path.join(deps, "package.json"))("playwright"));
    } catch {
        return { missing: "没有安装 playwright（目录由 MICIRI_AXE_DEPS 指定，缺省 web-preview/tests/axe/）" };
    }
    const exe = webkit.executablePath();
    const tries = [exe];
    const set = process.env.PLAYWRIGHT_BROWSERS_PATH;
    if (set) {
        const rel = path.relative(path.resolve(set), exe);
        if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) tries.push(path.join(defaultBrowsersDir(), rel));
    }
    const executablePath = tries.find((p) => p && fs.existsSync(p));
    return executablePath
        ? { webkit, executablePath }
        : { missing: "没有和钉版 playwright 配套的 WebKit；用它的 playwright install webkit 装" };
}
