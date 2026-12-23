// SPDX-License-Identifier: GPL-3.0-or-later
//
// 预览用的导航状态：和插件的处理器一样，页面经 setNav 上报的页面级位置留在“处理器”里（假后端的闭包），
// 关窗（closeEditor）不丢，重开窗口的首份快照带着它（根上的 nav）。校验规则与 src/plugin/NavState.h 相同，
// 契约在 docs/contracts/BRIDGE.md 的“重开窗口回到上次的页面”：不认识的页面、太长的字符串、类型不符、字段互相矛盾一律拒绝。

import { ENUM_NAV_PAGE, ENUM_STEP_ID, SNAPSHOT_NAV } from "../../web/shared/bridge-api.js";

/** 页面名与步骤名都不会超过这个长度；更长的字符串不比较，直接拒绝（与 NavState.h 的 kMaxNameChars 相同）。 */
export const NAV_NAME_MAX_CHARS = 16;

/** 新实例（从没开过窗）：接通页，不是从报告发起的重测。键序按 SNAPSHOT_NAV。 */
export const defaultNav = () => ({
    page: "connect",
    retest: false,
    queue: [],
    armed: false,
    gainAck: null,
    dirSeen: false,
});

/** gainAck（按“仍要继续”时是哪一次增益结果）的上限：原生按 32 位整数收。 */
const ACK_MAX = 2 ** 31 - 1;

const nameIn = (table, v) => typeof v === "string" && v.length <= NAV_NAME_MAX_CHARS && table.includes(v);

/**
 * 校验页面上报的值：合格返回规整后的对象（键序按 SNAPSHOT_NAV，缺省的字段补默认），不合格返回 null。
 * page 必填；retest、armed、dirSeen 给了就必须是布尔；queue 给了就必须是步骤名数组；gainAck 是 null 或不小于 0 的整数；
 * 多出来的字段忽略。
 */
export function parseNav(v) {
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    if (!nameIn(ENUM_NAV_PAGE, v.page)) return null;
    const out = defaultNav();
    out.page = v.page;
    for (const key of ["retest", "armed", "dirSeen"]) {
        if (!(key in v)) continue;
        if (typeof v[key] !== "boolean") return null;
        out[key] = v[key];
    }
    if ("queue" in v) {
        if (!Array.isArray(v.queue) || v.queue.length > ENUM_STEP_ID.length) return null;
        if (!v.queue.every((id) => nameIn(ENUM_STEP_ID, id))) return null;
        out.queue = [...v.queue];
    }
    if (v.gainAck !== undefined && v.gainAck !== null) {
        if (!Number.isInteger(v.gainAck) || v.gainAck < 0 || v.gainAck > ACK_MAX) return null;
        out.gainAck = v.gainAck;
    }
    // 字段互相一致：不是重测时没有 armed 与队列；重测时当前页是步骤页，队列里是互不相同、不含接通、不含当前页的步骤
    if (!out.retest) return out.armed || out.queue.length ? null : out;
    if (out.page === "report" || out.page === "phrase") return null;
    const distinct = new Set(out.queue);
    if (distinct.size !== out.queue.length || out.queue.includes("connect") || out.queue.includes(out.page))
        return null;
    return out;
}

// 键序与契约表一致（假快照靠 fields() 核对，这里再钉一次）
if (SNAPSHOT_NAV.join() !== Object.keys(defaultNav()).join()) throw new Error("mock：默认的 nav 与 SNAPSHOT_NAV 不符");
