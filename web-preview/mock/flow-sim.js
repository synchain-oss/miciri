// SPDX-License-Identifier: GPL-3.0-or-later
//
// 预览用的流程模拟：只推进“进度、阶段、拍手判定”，不测量任何东西。
// 冒烟测试手动调 advance(秒) 精确推进；预览页（autorun=1）用定时器每秒调一次。
// 阶段表、时长和最低量只是占位，真实的步骤编排在原生侧的 Session。
//
// 两种分段，和插件一样（见 docs/contracts/BRIDGE.md 的“一段的开始与结束”）：
// - 手动开始（缺省，插件由界面驱动时就是这样）：第一段随 begin 开始（方向步除外，第一个方向也待开始），之后每段待开始（live.waiting），
//   startPhase 才开始；收够这一段的最低量（假的：按时间线性增长）后 endPhase 可以提前结束，到时长上限照样自动结束。
//   待开始时 advance 不推进。轻拍不按遍计时：每 2 秒听到一下，按 TAP_PATTERN（setTaps 可换）给判定，
//   凑够 tapsNeeded 下有效就自己进字表；到上限（阶段表第 5 项的 listen）有效的不够 2 下就退回待开始重拍。
//   自然念手动开始时念 30 秒（第 5 项的 listen），有声 20 秒才能结束。
//   方向步第 2 个方向起（确认的第 2 遍）可以 backPhase 回到上一个；四个方向、确认的两遍收完先停住（live.held），
//   finishPhase 往下走，redoPhase 回到最后一段重收。模拟里四个方向之后总要确认（不分析）。
// - 自动推进（phases: "auto"）：各段首尾相接，按时长推进，startPhase、endPhase 回 no-phase。
//
// 接通是一轮观察窗（CONNECT_SEC，和插件一样长），只按时长推进；一轮结束时把 setInput 给的信号状态写进快照，
// 没给就不动（冒烟多半直接改快照里的 signalState）。
//
// 增益步做完给的是合适的读数；要演增益没过关，先调 setGain 给出要改的字段。
//
// 取消和插件一样（桥契约 cancelStep）：这一步回到开始前的状态，做过的步骤取消后仍是做过的（done 或 stale），
// 旧结果不动，runs 与 evidenceRev 不加。这样冒烟能测出“把取消当成完成”这一类错。插件取消只恢复步骤状态，过期是出快照时
// 按区段算的：进行中报了改动（假桥那时只标区段，不动进行中的这一步），取消后恢复出来的 done 要再按区段算一次，是 stale。

import { ENUM_PHRASE_CHECK_ITEM } from "../../web/shared/bridge-api.js";
import { ENUM_STEP_ID } from "../../web/shared/bridge-api.js";
import { idlePhrase, idleLive } from "./snapshot.js";
import { badGainNow, rejudgePhrase, markStale, resultsFor, withResult } from "./results.js";

const PHRASE_SPEECH_MAX_SEC = 15;
const PHRASE_SPEECH_MIN_SEC = 1;
const PHRASE_LEAD_DROP_SEC = 0.3;
const PHRASE_CLICK_GUARD_SEC = 0.3;
const PHRASE_REF_ROUNDS = 2;

/**
 * 位置步的阶段：[阶段名, 遍数, 每遍秒数, 手动开始时的最低量（见 NEED）, 手动开始时的另一种分段]。
 * 第 5 项：listen 是手动开始时这一段的上限秒数（轻拍是 session.soft_clap_max_s，自然念是 session.natural_read_s），
 * taps 是一直听、逐下判定。
 */
const POSITION_PHASES = [
    ["soft-clap", 3, 2, ["claps", 2, 0.6], { listen: 20, taps: true }],
    ["plosive", 2, 10, ["syllables", 6, 0.9]],
    ["sibilant", 2, 10, ["syllables", 6, 0.9]],
    ["natural", 1, 14, ["voice-seconds", 20, 0.7], { listen: 30 }],
];
/** 方向步：4 个方向各 3 秒，再确认一次。 */
const DIRECTION_PHASES = [
    ["direction", 4, 3],
    ["confirm", 1, 6],
];
/** 接通的一轮观察多长（插件里是 no_signal.low_flat_window_s）。 */
const CONNECT_SEC = 6;
const CLAP_PATTERN = ["valid", "too-soft", "valid", "noisy", "valid", "valid"];
/** 手动分段的轻拍：每 2 秒一下的判定；上限和 D/R 要的最少有效下数取插件的起始值。 */
const TAP_PATTERN = ["clipped", "valid", "unmeasured", "valid", "valid"];
const MIN_CLEAN_TAPS = 2;

/**
 * 手动开始时各段的最低量：[单位, 量, 每秒长多少]。和插件同样的单位；量取插件的起始值，增长速度是随便取的。
 * 房间步的拍手数按 CLAP_PATTERN 里有效的下数算；位置步各阶段的写在 POSITION_PHASES 里。
 */
const NEED = {
    gain: ["voice-seconds", 3, 0.7],
    quiet: ["seconds", 4, 1],
    room: ["claps", 3, 0],
    direction: ["voice-seconds", 1.5, 0.7],
    confirm: ["voice-seconds", 1.5, 0.7],
};

function phasesOf(id, duration) {
    if (id === "position") return POSITION_PHASES;
    if (id === "direction") return DIRECTION_PHASES;
    return [["none", 1, duration]];
}

/** 手动开始的段表：位置步每个阶段一段，方向步每个方向、确认每一遍一段。 */
function segmentsOf(id, duration) {
    const one = (phase, sec, need) => ({ phase, round: 1, rounds: 1, sec, need });
    if (id === "position")
        return POSITION_PHASES.map(([name, rounds, per, need, own = {}]) => ({
            ...one(name, own.listen || rounds * per, need),
            taps: !!own.taps,
        }));
    if (id === "direction") {
        const dirs = Array.from({ length: 4 }, (_, i) => ({
            phase: "direction",
            round: i + 1,
            rounds: 4,
            sec: 3,
            need: NEED.direction,
        }));
        const confirm = [1, 2].map((r) => ({ phase: "confirm", round: r, rounds: 2, sec: 3, need: NEED.confirm }));
        return [...dirs, ...confirm];
    }
    return [one("none", duration, NEED[id])];
}

/**
 * @param {object} snap 假快照（会被原地修改）
 * @param {{push: ()=>void}} io push：把快照推给界面
 * @param {{phases?: "manual"|"auto"}} [o]
 */
export function createFlowSim(snap, io, o = {}) {
    const manual = o.phases !== "auto";
    let running = null;
    let before = null; // 开始前这一步的状态，取消时恢复
    let elapsed = 0;
    // 手动开始
    let segments = [];
    let seg = 0;
    let inSeg = 0;
    let waiting = false;
    let reached = false;
    let held = false; // 方向步收完一个阶段，等 finishPhase 或 redoPhase
    let again = "none"; // ENUM_TAKE_AGAIN：这一段是回到上一个、还是重测最后一个来的
    let starts = []; // 每一段开始收时的 elapsed，回去时进度退回这里
    // 接通观察和测量步会看到的信号状态，null 时不改快照
    let input = null;
    let tapPattern = TAP_PATTERN;
    // 增益步做完时要改的读数，null 时是合适的那一份
    let gainPatch = null;
    // 参考句对照模拟（与普通步骤互斥）
    let phraseMode = null;
    let phraseBefore = null;
    let phraseResultBefore = undefined;
    let phraseChangedInRun = false;
    let phraseChangedInTake = false;
    let phraseRound = 0;
    let phrasePhase = "none";
    let phraseInSeg = 0;
    let phraseTakeIndex = 0;
    let phraseLoopSeqCounter = 0;
    let currentPhraseLoopSeq = 0;

    const showPhraseLive = () => {
        const rounds = phraseMode === "reference" ? PHRASE_REF_ROUNDS : 0;
        const usable = Math.max(0, phraseInSeg - PHRASE_LEAD_DROP_SEC - PHRASE_CLICK_GUARD_SEC);
        const reachedSpeech = usable >= PHRASE_SPEECH_MIN_SEC;
        snap.live = {
            ...idleLive(),
            phase: "phrase-speech",
            round: phraseRound,
            rounds,
            phaseElapsedSec: phraseInSeg,
            phaseDurationSec: PHRASE_SPEECH_MAX_SEC,
            waiting: false,
            canEnd: reachedSpeech,
            need: "seconds",
            needLeft: Math.max(0, PHRASE_SPEECH_MIN_SEC - usable),
            heard: usable,
        };
    };

    const closePhraseSegment = () => {
        if (phraseMode === "reference") {
            if (phraseRound < PHRASE_REF_ROUNDS) {
                phraseRound += 1;
                phrasePhase = "phrase-speech";
                phraseInSeg = 0;
                showPhraseLive();
                return;
            }
            if (phraseChangedInRun) {
                snap.phrase.mode = "none";
                snap.phrase.status = "invalid";
                snap.phrase.refError = "changed-during";
                snap.live = idleLive();
                phraseMode = null;
                return;
            }
            snap.phrase = idlePhrase({
                status: "done",
                hasReference: true,
                refCreatedAtMs: Date.now(),
                refSampleRate: snap.device.sampleRate,
                checks: snap.phrase.checks,
            });
            delete snap.results.phrase;
            snap.live = { ...idleLive(), notice: "success" };
            phraseMode = null;
            return;
        }
        phraseTakeIndex += 1;
        snap.results.phrase = rejudgePhrase(
            withResult("phrase", { takeIndex: phraseTakeIndex, stale: phraseChangedInTake }),
            snap.phrase.checks,
        );
        phraseChangedInTake = false;
        snap.phrase.takeIndex = phraseTakeIndex;
        snap.phrase.loopSeq = currentPhraseLoopSeq;
        phraseRound = phraseTakeIndex + 1;
        phrasePhase = "phrase-speech";
        phraseInSeg = 0;
        showPhraseLive();
    };

    const advancePhrase = (sec) => {
        const step =
            sec === Infinity ? PHRASE_SPEECH_MAX_SEC - phraseInSeg : Math.min(sec, PHRASE_SPEECH_MAX_SEC - phraseInSeg);
        phraseInSeg += step;
        if (phraseInSeg >= PHRASE_SPEECH_MAX_SEC) {
            closePhraseSegment();
            return;
        }
        showPhraseLive();
    };

    // 做完一步：次数与证据版本各加 1，记下做完的时刻、当时增益过没过关；接通以外的一步做完，结果就不再只是工程里存的上次结果
    // （作废、取消都不算，和真插件一样）
    const done = (id) => {
        snap.steps[id].status = "done";
        snap.steps[id].runs += 1;
        snap.steps[id].evidenceRev += 1;
        snap.steps[id].doneAtMs = Date.now();
        snap.steps[id].badGain = badGainNow(snap, id);
        if (id !== "connect") snap.restored = false;
    };

    const restoreStep = () => {
        Object.assign(snap.steps[running], before || { status: "idle", progressSec: 0 });
        markStale(snap, running);
        snap.live = idleLive();
        running = null;
    };

    // 写入这一步的新结果
    const settle = (id) => {
        const fresh = resultsFor(id);
        if (id === "gain" && gainPatch) fresh.gain = withResult("gain", { ...fresh.gain, ...gainPatch });
        // 和插件一样：这一步换掉的旧结果移到 previous，移过去的不带过期标记
        for (const name of Object.keys(fresh))
            if (snap.results[name]) snap.previous[name] = { ...snap.results[name], stale: false };
        Object.assign(snap.results, fresh);
        if (id === "gain") {
            const { digitalClip, band } = snap.results.gain;
            const now = digitalClip ? ["digital-clip"] : band === "too-quiet" || band === "too-loud" ? ["gain"] : [];
            snap.fixes = [...now, ...snap.fixes.filter((item) => item !== "gain" && item !== "digital-clip")];
        }
    };

    const finish = (id) => {
        const allZero = input === "all-zero-from-start" || input === "all-zero-after-signal";
        if (id !== "connect" && allZero) {
            restoreStep();
            snap.connect.signalState = input;
            snap.connect.allZero = true;
            snap.fixes = ["no-signal", ...snap.fixes.filter((item) => item !== "no-signal")];
            return;
        }
        done(id);
        snap.steps[id].progressSec = snap.steps[id].durationSec;
        if (id === "connect" && input) {
            snap.connect.signalState = input;
            snap.connect.allZero = allZero;
            // 和插件一样（Advice.cpp 的 signalProblem）：waiting、ok 之外都算无信号，固定排第一；否则拿掉
            const rest = snap.fixes.filter((item) => item !== "no-signal");
            snap.fixes = input === "ok" || input === "waiting" ? rest : ["no-signal", ...rest];
            const heard = input === "ok" ? "signal" : "silent";
            snap.connect.channelStatusL = heard;
            snap.connect.channelStatusR = snap.device.layout === "stereo" ? heard : "unknown";
        }
        settle(id);
        // 房间步结束后拍手记录保留（结果页的失败说明和槽位小图要用）
        const claps = id === "room" ? snap.live.claps : [];
        snap.live = { ...idleLive(), claps, notice: "success", noticeSec: 0 };
        running = null;
    };

    const roomClaps = (sec) => CLAP_PATTERN.slice(0, Math.min(CLAP_PATTERN.length, Math.floor(sec / 2)));
    const validOf = (claps) => claps.filter((c) => c === "valid").length;
    const tapsAt = (sec) => tapPattern.slice(0, Math.min(tapPattern.length, Math.floor(sec / 2)));

    const update = () => {
        const id = running;
        const step = snap.steps[id];
        const duration = id === "connect" ? CONNECT_SEC : step.durationSec;
        step.progressSec = Math.min(elapsed, step.durationSec);
        const phases = phasesOf(id, duration);
        let rest = elapsed;
        for (const [name, rounds, perRound] of phases) {
            const total = rounds * perRound;
            if (rest < total || name === phases[phases.length - 1][0]) {
                const round = Math.min(rounds, Math.floor(rest / perRound) + 1);
                Object.assign(snap.live, {
                    phase: name,
                    round,
                    rounds,
                    phaseElapsedSec: rest - (round - 1) * perRound,
                    phaseDurationSec: perRound,
                    directionIndex: name === "direction" ? round - 1 : 0,
                });
                break;
            }
            rest -= total;
        }
        if (id === "room") {
            snap.live.claps = roomClaps(elapsed);
            if (validOf(snap.live.claps) >= snap.live.clapsNeeded) return finish(id);
        }
        if (elapsed >= duration) finish(id);
    };

    // ---- 手动开始 ----
    const heardOf = (s) => {
        const [kind, , rate] = s.need;
        if (running === "room") return validOf(snap.live.claps);
        if (s.taps) return validOf(snap.live.taps);
        const v = inSeg * rate;
        return kind === "claps" || kind === "syllables" ? Math.floor(v) : v;
    };
    const showSegment = () => {
        const s = segments[seg];
        const [kind, min] = s.need;
        const heard = waiting ? 0 : heardOf(s);
        if (!waiting && heard >= min) reached = true;
        const canBack =
            running === "direction" && !held && seg > 0 && segments[seg - 1].phase === s.phase && s.round > 1;
        Object.assign(snap.live, {
            phase: s.phase,
            round: s.round,
            rounds: s.rounds,
            phaseElapsedSec: inSeg,
            phaseDurationSec: s.sec,
            // 确认的第二遍假定背面更响
            directionIndex: s.phase === "direction" ? s.round - 1 : s.phase === "confirm" && s.round === 2 ? 2 : 0,
            waiting,
            canEnd: !waiting && !held && reached,
            need: kind,
            needLeft: reached ? 0 : Math.max(0, min - heard),
            heard,
            held,
            canBack,
            again,
        });
    };
    const nextSegment = () => {
        seg += 1;
        inSeg = 0;
        reached = false;
        again = "none";
        snap.live.taps = [];
        if (seg >= segments.length) return finish(running);
        starts[seg] = elapsed;
        waiting = true;
        showSegment();
    };
    // 方向步每个阶段的最后一段收完先停住
    const closeSegment = () => {
        const last = seg + 1 >= segments.length || segments[seg + 1].phase !== segments[seg].phase;
        if (running === "direction" && last) {
            held = true;
            return showSegment();
        }
        nextSegment();
    };
    // 回到第 i 段的起点重收（回到上一个、重测最后一个）
    const retake = (i, how) => {
        seg = i;
        elapsed = starts[i] || 0;
        snap.steps[running].progressSec = Math.min(elapsed, snap.steps[running].durationSec);
        inSeg = 0;
        reached = false;
        held = false;
        waiting = true;
        again = how;
        showSegment();
    };
    const advanceManual = (sec) => {
        if (waiting || held) return;
        const s = segments[seg];
        const step = sec === Infinity ? s.sec - inSeg : Math.min(sec, s.sec - inSeg);
        inSeg += step;
        elapsed += step;
        snap.steps[running].progressSec = Math.min(elapsed, snap.steps[running].durationSec);
        if (running === "room") {
            snap.live.claps = roomClaps(inSeg);
            if (validOf(snap.live.claps) >= snap.live.clapsNeeded) return finish(running);
        }
        if (s.taps) {
            snap.live.taps = tapsAt(inSeg);
            const valid = validOf(snap.live.taps);
            if (valid >= snap.live.tapsNeeded) return closeSegment();
            if (inSeg >= s.sec && valid < MIN_CLEAN_TAPS) {
                // 削波的几下本来够数就说“拍轻一点”，否则是拍得太少。插件只数削波且量得出直达声的（D/R 的
                // clippedUsable）；模拟里削波的都当量得出，这里简化成数所有削波的
                const clipped = snap.live.taps.filter((t) => t === "clipped").length;
                elapsed -= inSeg;
                inSeg = 0;
                reached = false;
                waiting = true;
                snap.live.taps = [];
                snap.live.notice = valid + clipped >= MIN_CLEAN_TAPS ? "clap-clipped" : "redo";
                return showSegment();
            }
        }
        if (inSeg >= s.sec) {
            closeSegment();
            // 剩下的时间落在待开始里，丢掉（和插件一样，待开始时的音频不算）
            return;
        }
        showSegment();
    };

    return {
        runningStep: () => running,
        begin(id) {
            if (running || phraseMode) return false;
            running = id;
            elapsed = 0;
            const st = snap.steps[id];
            before = { status: st.status, progressSec: st.progressSec, invalidReason: st.invalidReason };
            snap.steps[id].status = "running";
            snap.steps[id].progressSec = 0;
            snap.steps[id].invalidReason = "none";
            snap.live = idleLive();
            if (manual && id !== "connect") {
                segments = segmentsOf(id, snap.steps[id].durationSec);
                seg = 0;
                inSeg = 0;
                waiting = id === "direction"; // 第一段随这一步开始；方向步的第一个方向也等“开始”（要先摆好话筒）
                reached = false;
                held = false;
                again = "none";
                starts = [0];
                showSegment();
            } else update();
            io.push();
            return true;
        },
        cancel() {
            if (phraseMode) {
                snap.phrase = structuredClone(phraseBefore || idlePhrase());
                if (phraseResultBefore === undefined) delete snap.results.phrase;
                else {
                    snap.results.phrase = structuredClone(phraseResultBefore);
                    if (phraseChangedInRun) snap.results.phrase.stale = true;
                }
                snap.live = idleLive();
                phraseMode = null;
                io.push();
                return;
            }
            if (!running) return;
            restoreStep();
            io.push();
        },
        advance(sec) {
            if (phraseMode) {
                advancePhrase(sec);
                io.push();
                return;
            }
            if (!running) return;
            if (manual && running !== "connect") advanceManual(sec);
            else {
                elapsed += sec;
                update();
            }
            io.push();
        },
        reportChange() {
            if (!phraseMode) return;
            phraseChangedInRun = true;
            phraseChangedInTake = true;
        },
        startPhrase(mode) {
            if (running || phraseMode) return "busy";
            if (mode === "compare" && !snap.phrase.hasReference) return "no-reference";
            phraseBefore = structuredClone(snap.phrase);
            phraseResultBefore = snap.results.phrase ? structuredClone(snap.results.phrase) : undefined;
            phraseMode = mode;
            phraseChangedInRun = false;
            phraseChangedInTake = false;
            phraseRound = 1;
            phrasePhase = "phrase-speech";
            phraseInSeg = 0;
            phraseTakeIndex = 0;
            if (mode === "compare") currentPhraseLoopSeq = ++phraseLoopSeqCounter;
            snap.phrase = idlePhrase({
                ...snap.phrase,
                mode,
                status: "running",
                invalidReason: "none",
                refError: "none",
            });
            showPhraseLive();
            io.push();
            return "ok";
        },
        stopPhraseLoop() {
            if (phraseMode !== "compare") return "no-phase";
            phraseMode = null;
            snap.phrase.mode = "none";
            snap.phrase.status = snap.results.phrase ? "done" : "idle";
            snap.phrase.invalidReason = "none";
            snap.live = snap.results.phrase ? { ...idleLive(), notice: "success" } : idleLive();
            io.push();
            return "ok";
        },
        setPhraseChecks(checks) {
            if (
                !Array.isArray(checks) ||
                !checks.length ||
                new Set(checks).size !== checks.length ||
                !checks.every((id) => ENUM_PHRASE_CHECK_ITEM.includes(id))
            )
                return "bad-arg";
            if (running || phraseMode) return "busy";
            snap.phrase.checks = ENUM_PHRASE_CHECK_ITEM.filter((id) => checks.includes(id));
            if (snap.results.phrase) rejudgePhrase(snap.results.phrase, snap.phrase.checks);
            io.push();
            return "ok";
        },
        deletePhraseRef() {
            if (phraseMode) return "busy";
            snap.phrase = idlePhrase({ checks: snap.phrase.checks });
            delete snap.results.phrase;
            io.push();
            return "ok";
        },
        /** 桥的 startPhase：回桥的原因（"ok" 或 BRIDGE_REASONS 之一）。 */
        startPhase() {
            if (!running || !manual || !waiting) return "no-phase";
            waiting = false;
            snap.live.notice = "none";
            showSegment();
            io.push();
            return "ok";
        },
        /** 桥的 endPhase：没收够回 not-enough，没有正在进行、可以结束的一段回 no-phase。 */
        endPhase() {
            if (phraseMode) {
                if (phrasePhase !== "phrase-speech") return "no-phase";
                if (phraseInSeg - PHRASE_LEAD_DROP_SEC - PHRASE_CLICK_GUARD_SEC < PHRASE_SPEECH_MIN_SEC)
                    return "not-enough";
                closePhraseSegment();
                io.push();
                return "ok";
            }
            if (!running || !manual || waiting || running === "connect") return "no-phase";
            if (!reached) return "not-enough";
            closeSegment();
            io.push();
            return "ok";
        },
        /** 桥的 backPhase：方向步第 2 段起回到上一段的待开始，不能回时回 no-phase。 */
        backPhase() {
            if (!running || !manual || !snap.live.canBack) return "no-phase";
            retake(seg - 1, "back");
            io.push();
            return "ok";
        },
        /** 桥的 redoPhase：收完停住时回到最后一段的待开始。 */
        redoPhase() {
            if (!running || !manual || !held) return "no-phase";
            retake(seg, "redo");
            io.push();
            return "ok";
        },
        /** 桥的 finishPhase：收完停住时往下走（进确认，或收完这一步）。 */
        finishPhase() {
            if (!running || !manual || !held) return "no-phase";
            held = false;
            nextSegment();
            io.push();
            return "ok";
        },
        /** 手动分段的轻拍每 2 秒一下的判定（ENUM_TAP_STATE），换成别的序列试到上限不够的情形。 */
        setTaps(pattern) {
            tapPattern = pattern;
        },
        /** 接通观察的信号状态；测量步遇到全零也会停下来。null 时不改。 */
        setInput(state) {
            input = state;
        },
        /** 之后每次增益步做完时要改的读数（如 { band: "too-quiet", tone: "red" }）；null 时是合适的那一份。 */
        setGain(patch) {
            gainPatch = patch;
        },
        /** 按已完成的步骤给出状态，供预览与测试直接跳到某个起点。 */
        complete(ids) {
            for (const id of ids) {
                if (!ENUM_STEP_ID.includes(id)) throw new Error(`mock：${id} 不是步骤名`);
                done(id);
                settle(id);
            }
            io.push();
        },
    };
}
