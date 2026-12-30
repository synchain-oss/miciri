// SPDX-License-Identifier: GPL-3.0-or-later
//
// 左栏输入卡的纯逻辑：刻度、弹道、信号状态药丸、电平管上的结果标记。
// 不碰 DOM，Node 里可以直接 import 做测试。所有数值来自快照，这里只有显示用的几何常数。
//
// 弹道：液面是峰值表，跟着两次读取之间的真峰值（dBTP，与增益步用同一个量）瞬时升起、按固定速度慢落；
// 峰值线保持一段时间后慢速回落；淡色的内层是同一段里的均方根，同样快起慢落，只在左栏的管上画。
// 音频线程只发电平，弹道在界面里算，空闲（电平停在底、没有新事件）时不需要任何定时器。

import { decimal, kHz, withUnit } from "../../shared/numfmt.js";

/** 刻度地板（dBFS）：左栏电平管线性刻度的最低点；远距离全宽条是另一套（−60..0）。 */
export const FLOOR = -80;
/** 远距离模式全宽电平条的刻度下限（dBFS，上限是 0）；两处显示共用这一个数。 */
export const BAR_FLOOR = -60;
/** 显示上限：真峰值可以略高于 0 dBFS（采样点之间的过冲），读数照实显示，液面画满即止。 */
export const CEIL = 6;
export const TICKS = [0, -6, -12, -24, -36, -48, -60, -80];
/** 液面（和均方根内层）回落速度（dB/s）、峰值保持时间（ms）、保持结束后的回落速度（dB/s）。 */
export const FALL_DB_S = 30;
export const PEAK_HOLD_MS = 2200;
export const PEAK_FALL_DB_S = 20;
/**
 * 管内上下各留的边（px），与 CSS 里 .lt__slot 的内缩一致；标签间的最小间距（px，中心到中心，行高是 14）；
 * “目标电平”那两行字与上下相邻的标签之间另外再空出的距离（px）：不空开的话和下面的标记连成一片，分不出哪行是谁的。
 */
export const TUBE_PAD = 4;
export const LABEL_GAP = 15;
export const ZONE_GAP = 5;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** dB 在线性刻度上的位置，0（底）到 1（顶）。非数值当作底。 */
export function ratio(db, floor = FLOOR) {
    return Number.isFinite(db) ? clamp((db - floor) / -floor, 0, 1) : 0;
}

/** 一路电平的初始状态：全在底。 */
export const rest = () => ({ db: FLOOR, peakDb: FLOOR, heldMs: 0, rmsDb: FLOOR });
export const atRest = (s) => s.db <= FLOOR && s.peakDb <= FLOOR && (s.rmsDb ?? FLOOR) <= FLOOR;

const rise = (prev, target, dt) => (target >= prev ? target : Math.max(target, prev - FALL_DB_S * dt));

/**
 * 推进一帧。targetPeakDb 是最新读到的真峰值（两次读取之间的最大值），targetRmsDb 是同一段的均方根（缺省没有）。
 * 液面 db 跟着峰值快起慢落，peakDb 是峰值线，rmsDb 是淡色内层。纯函数，返回新状态。
 */
export function advance(prev, targetPeakDb, dtMs, targetRmsDb = FLOOR) {
    const pk = clamp(Number.isFinite(targetPeakDb) ? targetPeakDb : FLOOR, FLOOR, CEIL);
    const rms = clamp(Number.isFinite(targetRmsDb) ? targetRmsDb : FLOOR, FLOOR, CEIL);
    const dt = Math.max(0, dtMs) / 1000;
    const db = rise(prev.db, pk, dt);
    const rmsDb = rise(prev.rmsDb ?? FLOOR, Math.min(rms, db), dt);
    let peakDb = prev.peakDb;
    let heldMs = prev.heldMs + dtMs;
    if (db >= peakDb) {
        peakDb = db;
        heldMs = 0;
    } else if (heldMs > PEAK_HOLD_MS) {
        peakDb = Math.max(db, peakDb - PEAK_FALL_DB_S * dt);
    }
    return { db, peakDb, heldMs, rmsDb };
}

/** 数字格式：负号用 U+2212，一位小数；小数点随界面语言（法语是逗号，见 numfmt.js）。 */
export function fmtDb(v, digits = 1) {
    if (!Number.isFinite(v)) return fmtDb(FLOOR, digits);
    const s = Math.abs(v).toFixed(digits);
    return decimal((v < 0 && Number(s) !== 0 ? "−" : "") + s);
}

/** 采样率的显示文字（44.1 kHz；法语 44,1 kHz）。 */
export const rateText = (hz) => withUnit(kHz(hz), "kHz");

/** 目标区在刻度上的位置，取自 bands（tpQuietDbfs 到 tpLoudDbfs）。没有 bands 时返回 null，不画。 */
export function targetZone(bands) {
    if (!bands || !Number.isFinite(bands.tpQuietDbfs) || !Number.isFinite(bands.tpLoudDbfs)) return null;
    return { lo: bands.tpQuietDbfs, hi: bands.tpLoudDbfs };
}

/** 响过它（dBTP）才算“有声音”；听到之后，电平一直停在刻度地板满这么久（ms）才算又没有了。 */
const HEARD_DBTP = -60;
const HEARD_LOST_MS = 3000;

/**
 * 一个声道上除了直流还有多响：真峰值减去同一段的均方根（按幅度减）。声卡恒定的直流两个读数一样大，减完只剩叠在上面的声音；
 * 没有直流的说话声只比真峰值低几 dB，稳定的单音低约 11 dB。检测的结论不算直流，这里也不能算，否则偏移大的声卡一测完就成了“已检测到声音”。
 */
function soundDb(peakDb, rmsDb) {
    const amp = (db) => (Number.isFinite(db) ? 10 ** (db / 20) : 0);
    return 20 * Math.log10(Math.max(0, amp(peakDb) - amp(rmsDb)));
}

/**
 * 上次检测没有信号之后，电平表上现在有没有声音。只看电平事件，不改检测结论：插件只在用户点了按钮之后才检测。
 * 开始要响过 HEARD_DBTP，结束要连续落在地板上：接上的话筒总有底噪，说话的停顿不会让提示来回跳。
 * @param {{heard: boolean, atMs: number}|null} prev 上一次的返回值
 * @param {object|null} meters miciri.meters 的载荷
 */
export function liveSound(prev, meters, nowMs) {
    const db = Math.max(soundDb(meters?.peakDbfsL, meters?.levelDbfsL), soundDb(meters?.peakDbfsR, meters?.levelDbfsR));
    const heard = !!prev?.heard;
    if (db > (heard ? FLOOR : HEARD_DBTP)) return { heard: true, atMs: nowMs };
    return heard && nowMs - prev.atMs < HEARD_LOST_MS ? prev : { heard: false, atMs: nowMs };
}

/**
 * 信号状态药丸。优先级：没收到音频、全零或几乎没有声音（红）> 信号极低（琥珀）> 等你出声（灰）> 声道提示（琥珀，可点）> 信号正常（绿）。
 * heard 是电平表上现在有声音（liveSound）：上次检测是红色时不再写“无信号”，换成琥珀的“检测到信号”，结论仍等用户重新检测。
 * @returns {{tone: string, key: string, act: boolean, ch: "left"|"right"|null}}
 */
export function signalPill(state, heard = false) {
    const c = (state && state.connect) || {};
    const stereo = state && state.device && state.device.layout === "stereo";
    const back = { tone: "amber", key: "sig.back", act: false, ch: null, pulse: false };
    if (
        heard &&
        ["no-callback", "all-zero-from-start", "all-zero-after-signal", "near-silence"].includes(c.signalState)
    )
        return back;
    switch (c.signalState) {
        case "no-callback":
            return { tone: "red", key: "sig.nocb", act: false, ch: null, pulse: false };
        case "all-zero-from-start":
        case "all-zero-after-signal":
        case "near-silence":
            return { tone: "red", key: "sig.zero", act: false, ch: null, pulse: false };
        case "very-low-noise":
            return { tone: "amber", key: "sig.low", act: false, ch: null, pulse: false };
        case "ok":
            break;
        default:
            return { tone: "gray", key: "sig.idle", act: false, ch: null, pulse: false };
    }
    if (stereo) {
        const prompt = c.channelPrompt;
        // 哪一路有声音：被分析的那一路就是有声音（或较响）的那一路
        const ch = c.analysedChannel === "right" ? "right" : "left";
        if (prompt === "one-silent" || prompt === "one-silent-host" || prompt === "one-dominant")
            return { tone: "amber", key: "sig.one", act: true, ch, pulse: false };
        if (prompt === "antiphase") return { tone: "amber", key: "sig.anti", act: true, ch, pulse: false };
    }
    return { tone: "green", key: "sig.ok", act: false, ch: null, pulse: true };
}

const isNum = Number.isFinite;
const staleOf = (state, stepId, section) =>
    !!(section && section.stale) || (state.steps && state.steps[stepId] && state.steps[stepId].status === "stale");
const hasDone = (state, stepId) => {
    const s = state.steps && state.steps[stepId];
    return !!s && (s.status === "done" || s.status === "stale");
};

// 位置步的三个管外圆点：区段、次数字段。“最响一次”都是原生量的绝对峰值（dBFS），见桥契约
const DOTS = [
    ["mouth", "click", "count"],
    ["plosive", "plosive", "events"],
    ["sibilance", "sibilance", "events"],
];

/**
 * 电平管上的结果标记。底噪和电流声是管内区间（从管底到均值，峰值只在悬停时画），口水音、喷麦、齿音是管外的圆点
 * （各自最响一次的峰值）。只在相应步骤有结果后出现；房间（直混比是比值，没有电平）不上管。
 * 电流声检出就是红色，不跟卡片档位；圆点跟卡片档位，不分档（无色）的画灰色。
 * @returns {Array<{id: string, kind: "band"|"dot", mean: number, peak?: number, f?: number, tone: string, stale: boolean}>}
 */
export function markList(state) {
    const out = [];
    const r = (state && state.results) || {};
    if (hasDone(state, "quiet") && r.noise && isNum(r.noise.noiseDbfs)) {
        out.push({
            id: "noise",
            kind: "band",
            mean: r.noise.noiseDbfs,
            peak: isNum(r.noise.noisePeakDbfs) ? r.noise.noisePeakDbfs : r.noise.noiseDbfs,
            tone: r.noise.tone,
            stale: staleOf(state, "quiet", r.noise),
        });
        if (r.hum && r.hum.kind !== "none" && isNum(r.hum.levelDbfs)) {
            out.push({
                id: "hum",
                kind: "band",
                mean: r.hum.levelDbfs,
                peak: isNum(r.hum.peakDbfs) ? r.hum.peakDbfs : r.hum.levelDbfs,
                f: r.hum.fundamentalHz,
                tone: "red",
                stale: staleOf(state, "quiet", r.hum),
            });
        }
    }
    // 0 次时“最响一次”不是测量值（原生留 0），读回的旧工程没有这一项（null），都不画圆点
    if (hasDone(state, "position")) {
        // 三个圆点都是位置步那一次的绝对电平，增益一变三个都不再准。喷麦、口水音的结论是比值和次数，原生不随增益
        // 把它们标过期（卡片照旧）；齿音区段随增益（以及挪位置、换房间、采样率变了）过期，就拿它当这一次绝对电平的过期标志。
        // 这一耦合是有意的：改动齿音或位置步的过期规则时，要同步复核这三个圆点（见桥契约电平管圆点一节）
        const levelStale = staleOf(state, "position", r.sibilance);
        for (const [id, name, countKey] of DOTS) {
            const sec = r[name];
            if (!sec || !(sec[countKey] > 0) || !isNum(sec.loudestDbfs)) continue;
            out.push({
                id,
                kind: "dot",
                mean: sec.loudestDbfs,
                tone: sec.tone && sec.tone !== "none" ? sec.tone : "gray",
                stale: levelStale || !!sec.stale,
            });
        }
    }
    return out;
}

/**
 * 标签的纵向位置（px，从管底算，标签中心），上下次序总和电平一致：按均值排序，相邻不足 LABEL_GAP 时向上错开；
 * 推过管顶（满刻度的位置）时从管顶往下排回来，次序与间距不变。
 * avoid 是同一列里目标区的标签（中心与半高，px，与返回值同一坐标），它不动：电平在它中心以上的都排在它上面，以下的都排在它下面。
 * 它上面的位置不够时（喷麦、齿音的峰值常贴近满刻度）最上面的标签可以高出管顶，每多一个高 LABEL_GAP；管外的圆点最多三个，不会碰到药丸。
 * @param {Array<{mean:number}>} marks
 * @param {number} tubeH 管高（px，含上下各 TUBE_PAD 的边，与 meter.css 里圆点的定位同一口径）
 * @param {{y:number, half:number}|null} [avoid]
 * @returns {number[]} 与 marks 同序
 */
export function layoutLabels(marks, tubeH, avoid = null) {
    const ys = marks.map((m) => TUBE_PAD + ratio(m.mean) * (tubeH - 2 * TUBE_PAD));
    const order = ys.map((_, i) => i).sort((a, b) => ys[a] - ys[b]);
    const top = tubeH - TUBE_PAD;
    // 一段从低到高的标签排在 lo 与 hi 之间：先向上错开，超出 hi 的再往下排回来
    const place = (group, lo, hi) => {
        let floor = lo;
        for (const i of group) {
            ys[i] = Math.max(ys[i], floor);
            floor = ys[i] + LABEL_GAP;
        }
        let cap = hi;
        for (const i of [...group].reverse()) {
            ys[i] = Math.min(ys[i], cap);
            cap = ys[i] - LABEL_GAP;
        }
    };
    if (!avoid) {
        place(order, -Infinity, top);
        return ys;
    }
    const over = order.filter((i) => ys[i] >= avoid.y);
    const under = order.filter((i) => ys[i] < avoid.y);
    const gap = avoid.half + LABEL_GAP / 2 + ZONE_GAP;
    place(under, -Infinity, avoid.y - gap);
    place(over, avoid.y + gap, Math.max(top, avoid.y + gap + (over.length - 1) * LABEL_GAP));
    return ys;
}

/** 区间画在被分析的那一路；单声道只有 L。 */
export function analysedLane(state) {
    const stereo = state && state.device && state.device.layout === "stereo";
    return stereo && state.connect && state.connect.analysedChannel === "right" ? "R" : "L";
}
