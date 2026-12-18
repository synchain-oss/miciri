// SPDX-License-Identifier: GPL-3.0-or-later
//
// 预览用的假原生后端：window.__JUCE__.backend 的同形替身，不依赖插件。
// 每个桥函数都按 docs/contracts/BRIDGE.md 的回执规则实现（{ok:true} 或 {ok:false, reason}），
// 事件经 addEventListener 登记、由 emit() 推送。只模拟桥的语义，不模拟任何测试或算法：
// 步骤相关的函数只校验参数并记录，后面的页面需要时再扩展，名字与回执形状不变。
//
// 窗口缩放按「先设置、确认才提交」实现：setUiScale 立刻改窗口（onResize）并推快照；档位与已提交的不同时记为待确认，
// commitUiScale 提交，没有待确认项回 no-pending；setUiScale 回到已提交的档位时待确认项自动消失（回退走的就是这条）。
// 流程相关：startStep / cancelStep / startPhase / endPhase 交给 flow-sim 推进（只推进进度、阶段和拍手判定，不测量任何东西；
// 缺省像插件一样手动开始各段，o.phases = "auto" 时像宿主测试的探针那样自动推进）；reportChange 按过期规则
// 把对应的步骤和结果标成 stale。测试与预览用 sim.advance(秒) 推进、mutate(fn) 直接改快照、emitMeters(patch) 推电平。
// getEvidence 给合成的证据波形（evidence.js），只在这一步做完过（evidenceRev > 0）时有。
// setNav 记下页面停在哪一页、从报告发起的重测去哪（nav.js，规则与插件的 NavState.h 相同）：像处理器一样关窗（closeEditor）不丢，
// 重开窗口的首份快照（requestInitialState）根上的 nav 带着它；新的假后端就是新实例，从接通页开始。
// calls 记录全部调用，供冒烟断言；holdStart / holdCall 让回执晚到，供冒烟看“命令在路上”的页面。它们都不属于桥契约。

import {
    BRIDGE_EVENTS,
    BRIDGE_FUNCTIONS,
    BRIDGE_REASONS,
    ENUM_CHANGE_KIND,
    ENUM_MIC_TYPE,
    ENUM_STEP_ID,
    METER_FIELDS,
} from "../../web/shared/bridge-api.js";
import { DESIGN } from "../../web/shared/design-box.js";
import { LANGS } from "../../web/shared/i18n.js";
import { synthEvidence } from "./evidence.js";
import { createFlowSim } from "./flow-sim.js";
import { defaultNav, parseNav } from "./nav.js";
import { buildSnapshot, recommendedDistanceOf } from "./snapshot.js";
import { expireResults } from "./results.js";

const floorMeters = () => ({
    levelDbfsL: -80,
    levelDbfsR: -80,
    peakDbfsL: -80,
    peakDbfsR: -80,
    clipLatchL: false,
    clipLatchR: false,
});

const OK = Object.freeze({ ok: true });
const fail = (reason) => {
    if (!BRIDGE_REASONS.includes(reason)) throw new Error(`mock：回执原因 ${reason} 不在 BRIDGE_REASONS 里`);
    return { ok: false, reason };
};

/**
 * @param {object} [o]
 * @param {string} [o.lang]
 * @param {number} [o.uiScale] 开窗时的档位
 * @param {boolean} [o.guideSeen] 指南已看；缺省为真，这样别的冒烟不被首启指南挡住，false 用来演首次启动
 * @param {boolean} [o.langChosen] 已经选过界面语言；缺省为真，这样别的冒烟不被选语言页挡住，false 用来演第一次打开
 * @param {(f:number)=>void} [o.onResize] 宿主改窗口尺寸的回调：参数是档位
 * @param {boolean} [o.scaleLocked] 为 true 时 setUiScale 回 scale-locked
 * @param {"manual"|"auto"} [o.phases] 各段怎样分段，缺省 manual
 */
export function createMockBackend(o = {}) {
    const snap = buildSnapshot({
        lang: o.lang,
        uiScale: o.uiScale,
        guideSeen: o.guideSeen,
        langChosen: o.langChosen,
    });
    const onResize = typeof o.onResize === "function" ? o.onResize : () => {};
    const listeners = new Map();
    const calls = [];
    let evidenceFault = null;
    let startRefused = false;
    // 挂起中的 startStep：holdStart() 之后的启动等 releaseStart() 才生效，模拟回执晚到
    let startGate = null;
    let releaseGate = null;
    // 挂起中的任意桥函数：holdCall(name) 之后对它的调用先记进 calls，等 releaseCall(name) 才执行并回执
    const callGates = new Map();
    let committed = snap.uiScale;
    let pending = false;
    // 页面经 setNav 上报的页面级位置：归“处理器”，关窗不丢（见 nav.js）；快照里的 nav 出快照时换成它
    let nav = defaultNav();
    const withNav = () => ({ ...structuredClone(snap), nav: structuredClone(nav) });

    const emit = (name, payload) => {
        if (!BRIDGE_EVENTS.includes(name)) throw new Error(`mock：事件 ${name} 不在 BRIDGE_EVENTS 里`);
        for (const cb of listeners.get(name) || []) cb(payload);
    };
    const pushState = () => emit("miciri.state", withNav());
    const sim = createFlowSim(snap, { push: pushState }, { phases: o.phases });
    let meters = floorMeters();

    const impl = {
        requestInitialState: () => withNav(),
        setLang(lang) {
            if (!LANGS.includes(lang)) return fail("bad-lang");
            snap.lang = lang;
            // 与插件一致：被接受的 setLang 就算“选过语言”，语言没变也一样
            snap.langChosen = true;
            pushState();
            return OK;
        },
        setUiScale(f) {
            if (o.scaleLocked) return fail("scale-locked");
            if (!DESIGN.shell.presets.includes(f)) return fail("bad-scale");
            snap.uiScale = f;
            pending = f !== committed;
            onResize(f);
            pushState();
            return OK;
        },
        commitUiScale() {
            if (!pending) return fail("no-pending");
            committed = snap.uiScale;
            pending = false;
            return OK;
        },
        setGuideSeen(seen) {
            if (typeof seen !== "boolean") return fail("bad-arg");
            snap.guideSeen = seen;
            pushState();
            return OK;
        },
        setMicType(type) {
            if (!ENUM_MIC_TYPE.includes(type)) return fail("bad-arg");
            snap.micType = type;
            snap.recommendedDistance = recommendedDistanceOf(type);
            pushState();
            return OK;
        },
        startStep(id) {
            if (!ENUM_STEP_ID.includes(id)) return fail("bad-step");
            if (startRefused) return fail("disabled");
            if (startGate) return startGate.then(() => (sim.begin(id) ? OK : fail("busy")));
            return sim.begin(id) ? OK : fail("busy");
        },
        startPhraseRef() {
            if (startRefused) return fail("disabled");
            const r = sim.startPhrase("reference");
            return r === "ok" ? OK : fail(r);
        },
        startPhraseCheck() {
            if (startRefused) return fail("disabled");
            const r = sim.startPhrase("compare");
            return r === "ok" ? OK : fail(r);
        },
        stopPhraseLoop() {
            const r = sim.stopPhraseLoop();
            return r === "ok" ? OK : fail(r);
        },
        setPhraseChecks(...args) {
            if (args.length !== 1) return fail("bad-arg");
            const r = sim.setPhraseChecks(args[0]);
            return r === "ok" ? OK : fail(r);
        },
        deletePhraseRef() {
            const r = sim.deletePhraseRef();
            return r === "ok" ? OK : fail(r);
        },
        cancelStep() {
            sim.cancel();
            return OK;
        },
        // 一段的开始与结束：回执与插件相同（ok、no-phase、not-enough）
        startPhase() {
            const r = sim.startPhase();
            return r === "ok" ? OK : fail(r);
        },
        endPhase() {
            const r = sim.endPhase();
            return r === "ok" ? OK : fail(r);
        },
        // 方向步的回到上一个、重测最后一个与完成：回执同上（ok、no-phase）
        backPhase() {
            const r = sim.backPhase();
            return r === "ok" ? OK : fail(r);
        },
        redoPhase() {
            const r = sim.redoPhase();
            return r === "ok" ? OK : fail(r);
        },
        finishPhase() {
            const r = sim.finishPhase();
            return r === "ok" ? OK : fail(r);
        },
        // 只记下页面停在哪，不推快照（页面是写的一方，只在开窗取首份快照时读）
        setNav(value) {
            const next = parseNav(value);
            if (!next) return fail("bad-arg");
            nav = next;
            return OK;
        },
        reportChange(kind) {
            if (!ENUM_CHANGE_KIND.includes(kind)) return fail("bad-arg");
            sim.reportChange();
            expireResults(snap, kind);
            pushState();
            return OK;
        },
        dismissChannelPrompt() {
            snap.connect.channelPromptDismissed = true;
            snap.connect.channelPrompt = "none";
            pushState();
            return OK;
        },
        openExternal: (link) => (typeof link === "string" ? OK : fail("bad-arg")),
        showLicense: () => OK,
        clearClipLatch() {
            meters = { ...meters, clipLatchL: false, clipLatchR: false };
            emit("miciri.meters", { ...meters });
            return OK;
        },
        getEvidence(id) {
            // 测试用的故障：回执不是 {ok: true}（no-evidence、null）或直接抛错，界面都得当没有证据
            if (evidenceFault === "reject") throw new Error("mock：getEvidence 抛错");
            if (evidenceFault === "null") return null;
            if (evidenceFault === "no-evidence") return fail("no-evidence");
            if (!ENUM_STEP_ID.includes(id)) return fail("bad-step");
            const step = snap.steps[id];
            if (!step.evidenceRev) return fail("no-evidence");
            return { ok: true, evidence: synthEvidence(id, step.evidenceRev, step.durationSec) };
        },
    };

    const backend = {
        addEventListener(name, cb) {
            if (!listeners.has(name)) listeners.set(name, []);
            listeners.get(name).push(cb);
        },
        emit,
        sim,
        /** 直接改快照再推送（测试造各种状态用）。 */
        mutate(fn) {
            fn(snap);
            pushState();
        },
        /** 推一次电平事件；字段按 METER_FIELDS，缺省保持上一次的值。 */
        emitMeters(patch = {}) {
            for (const k of Object.keys(patch))
                if (!METER_FIELDS.includes(k)) throw new Error(`mock：电平字段 ${k} 不在 METER_FIELDS 里`);
            meters = { ...meters, ...patch };
            emit("miciri.meters", { ...meters });
        },
        /** 让 getEvidence 出故障（只测试用）："no-evidence" 回失败，"null" 回 null，"reject" 抛错，null 恢复。 */
        setEvidenceFault(mode) {
            evidenceFault = mode;
        },
        /** 直接改“处理器”里记着的导航状态，不经校验（只测试用：造处理器给了坏值的情形）。 */
        setNavRaw(value) {
            nav = value;
        },
        /** 现在“处理器”里记着的导航状态（只测试用）。 */
        currentNav: () => structuredClone(nav),
        /** 让 startStep 回 disabled（只测试用；像插件还没准备好音频时那样），false 恢复。 */
        setStartRefused(on) {
            startRefused = !!on;
        },
        /** 让之后的 startStep 先挂起，直到 releaseStart()（只测试用；模拟原生回执晚到）。 */
        holdStart() {
            startGate = new Promise((resolve) => {
                releaseGate = resolve;
            });
        },
        releaseStart() {
            const release = releaseGate;
            startGate = null;
            releaseGate = null;
            if (release) release();
        },
        /**
         * 让之后对桥函数 name 的调用先挂起，直到 releaseCall(name)（只测试用；模拟原生回执晚到，
         * 页面在“命令在路上”期间的样子与行为就能停下来看）。挂起期间的调用照常记进 calls。
         */
        holdCall(name) {
            if (!BRIDGE_FUNCTIONS.includes(name)) throw new Error(`mock：桥函数 ${name} 不存在`);
            // 同名再挂一次会覆盖前一道闸，挂在旧闸上的调用就再也放不出来，所以直接报错
            if (callGates.has(name)) throw new Error(`mock：桥函数 ${name} 已经挂起，先 releaseCall`);
            let release;
            const gate = new Promise((resolve) => {
                release = resolve;
            });
            callGates.set(name, { gate, release });
        },
        releaseCall(name) {
            const hold = callGates.get(name);
            callGates.delete(name);
            if (hold) hold.release();
        },
        /**
         * 关窗（只测试用）：像插件的编辑器析构那样取消正在跑的接通观察，再丢掉旧页面登记的事件。
         * 快照和结果留着（它们归处理器，不归编辑器），之后重新装载页面就是“再开窗”。
         */
        closeEditor() {
            if (sim.runningStep() === "connect") sim.cancel();
            if (snap.phrase.mode === "compare") sim.stopPhraseLoop();
            listeners.clear();
            // 旧页面挂起的调用随编辑器一起作废：丢掉闸门，它们永远不执行，不会把过期的操作写进快照；重开的页面不再被挂起
            callGates.clear();
        },
        calls,
        committedScale: () => committed,
        hasPending: () => pending,
    };
    for (const name of BRIDGE_FUNCTIONS) {
        if (typeof impl[name] !== "function") throw new Error(`mock：桥函数 ${name} 没有实现`);
        backend[name] = async (...args) => {
            calls.push({ name, args });
            const hold = callGates.get(name);
            if (hold) await hold.gate;
            return impl[name](...args);
        };
    }
    return backend;
}
