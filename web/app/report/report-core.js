// SPDX-License-Identifier: GPL-3.0-or-later
//
// 报告页的纯逻辑：最该改的一件事、距离卡（前后对比）、九张结果卡、方向提示放在哪。不碰 DOM，Node 里可以直接 import 做测试。
// 页面全部由快照推出：排序在原生侧（fixes、advice），这里只把名字翻成词条键和动作，不重新排序、不写阈值。
//
// 取舍顺序（从上到下第一个命中的就是顶部那张卡）：
//   1. fixes 的第一项是“没信号”或“数字削波”：照 fixes 来（这两项只看是否过期，不看置信度，也不看有没有别的要再测；
//      fixes 只收没过期的结果，所以它们出现时就是现在的状态，先处理它们再谈重测过期的几步）；
//   2. 有步骤过期：灰，写哪些过期、主按钮重测它们（过期的结果本来就不进 fixes）；
//   3. 有读数要再测：灰，先重测它们（要再测的结果没有结论，也不进 fixes）；
//   4. fixes 有第一项：照 fixes 与 advice 来；
//   5. fixes 为空：四步都做过是绿的“可以录”，否则灰的“还没测完”。
// 距离与位置步四项（D/R、喷麦、齿音、口水音）都不进 fixes：距离只有第一次的弱提示和重测后的前后对比，放在距离卡上；
// 四项分三档、档界是经验值，所以不占“最该改”。但结论不能和它们矛盾：第 5 条里四项有较差（原生给红）的卡时，
// 顶部卡改成琥珀的“现在的结论”：位置有几项较差，动作是那几张卡的提示，主按钮重测位置。
// 当前增益偏低、底噪存疑时，顶部的结论只确认房混，并用横幅提醒重测增益和底噪。
// 增益没过关（或这几项是在增益调好之前测的）时，存疑的可能是底噪、房混、D/R 三项：不管落在上面哪一条，横幅都写明
// 是哪几项、重测的按钮带上它们；顶部不拿存疑的读数当“最该改”，也不说“都合格”“可以录”（见 doubtModel 与 fixModel）。
// 结果是工程里存的上次结果时（快照的 restored），页顶多一行说明测于何时（restoredModel）。

import { kHz } from "../../shared/numfmt.js";
import {
    badGain,
    bandwidthCause,
    cardExtras,
    distanceReading,
    doubtLine,
    farHintHolds,
    GAIN_LOCKED_STEPS,
    gainDoubt,
    gainIsLow,
    gainLock,
    isVoiceBandwidth,
    lowCutMessage,
    recDistance,
    resultCards,
    signed,
    STEP_IDS,
    visibleSteps,
    voiceBandwidthMessage,
} from "../flow/flow-core.js";

/** 九张卡的固定顺序，以及每张卡对应的结果区段与步骤。 */
export const CARD_ORDER = ["dir", "level", "noise", "hum", "room", "dr", "plosive", "sib", "mouth"];
export const STEP_OF = {
    level: "gain",
    noise: "quiet",
    hum: "quiet",
    room: "room",
    dr: "position",
    plosive: "position",
    sib: "position",
    mouth: "position",
    dir: "direction",
};
/** 每一步产出的区段（距离只作标尺的证据，不在这里：它的“再测”不催用户重测）。 */
const SECTIONS_OF = {
    gain: ["gain"],
    quiet: ["noise", "hum"],
    room: ["reverb"],
    position: ["directRatio", "plosive", "sibilance", "click"],
};
/** 重测按钮能带上的步骤，按先后；方向是可选的，不在“重测这几项”里。 */
const RETEST_STEPS = ["gain", "quiet", "room", "position"];
export const CHANGE_KINDS = ["gain", "position", "room"];
/**
 * 用户说“我动过了”（reportChange）之后，哪几步的结果会标成过期，按步骤先后。和原生的过期规则、报告顶部卡里 report.fx.rs1
 * 到 rs3 的说法一致：调了增益过期的是增益与安静（齿音跟着过期，但不催用户重测一整步位置）；挪了位置多一个位置，
 * 房混与电流声不过期（房混在增益重测之前标存疑）；换了房间全部过期。
 */
const CHANGE_STEPS = {
    gain: ["gain", "quiet"],
    position: ["gain", "quiet", "position"],
    room: ["gain", "quiet", "room", "position"],
};

const statusOf = (state, id) => (state.steps && state.steps[id] && state.steps[id].status) || "idle";
const results = (state) => state.results || {};

/**
 * 底噪、房混、D/R 三项里哪几项存疑，都不存疑时返回 null：
 *   steps  存疑的步骤，按先后；
 *   past   其中测的时候增益就没过关的：增益调好了也还要重测。其余的等增益重测合格就不再存疑；
 *   low    只是增益偏低、只影响底噪：结论照旧确认其余几项，只提醒重测增益和底噪；
 *   lock   现在的增益没过关的原因（gainLock），过关了是 null；
 *   warn   顶部横幅与复制结果写的那一句。
 */
export function doubtModel(state) {
    const why = Object.fromEntries(GAIN_LOCKED_STEPS.map((id) => [id, gainDoubt(state, id)]));
    const steps = GAIN_LOCKED_STEPS.filter((id) => why[id]);
    if (!steps.length) return null;
    const past = steps.filter((id) => badGain(state, id));
    const lock = gainLock(state);
    if (steps.every((id) => why[id] === "quiet"))
        return { steps, past, low: true, lock, warn: act("report.fx.lowgain") };
    // 增益偏低的底噪和更早测的房混同时存疑时，增益仍要调，按“没有调好”写；都是调好之前测的才写“之前测的”
    const reason = lock || (steps.some((id) => why[id] === "quiet") ? "quiet" : "before");
    return { steps, past, low: false, lock, warn: doubtLine(reason, steps) };
}

function highBandwidthNotice(bw) {
    if (!bw || bw.stale) return null;
    if (bw.state === "lacking") {
        const cause = bandwidthCause(bw);
        if (cause === "path" && bw.voiceCutoffHz > 0)
            return { key: "flow.bw.report.path.khz", vars: { khz: kHz(bw.voiceCutoffHz) } };
        return { key: cause === "unknown" ? "flow.bw.voice.unknown" : `flow.bw.report.${cause}` };
    }
    if (bw.state === "cutoff") {
        if (isVoiceBandwidth(bw))
            return bw.voiceCutoffHz > 0 ? { key: "flow.bw.report.cutoff", vars: { khz: kHz(bw.voiceCutoffHz) } } : null;
        if (bw.cutoffHz > 0) return { key: "flow.bw.report", vars: { khz: kHz(bw.cutoffHz) } };
    }
    return null;
}

export function bandwidthNotice(state) {
    const bw = results(state).bandwidth;
    const low = lowCutMessage(bw);
    const high = low && bw.state === "ok" ? voiceBandwidthMessage(bw) : highBandwidthNotice(bw);
    return [high, low].filter(Boolean);
}

const inOrder = (steps) => RETEST_STEPS.filter((id) => steps.includes(id));

/**
 * 一次“我动过了”让哪几步的结果过期：按 CHANGE_STEPS，只列已经有结果的（没结果的步骤没有什么可过期）。
 * 只看有没有结果、不看过期标记，所以不论回执与快照谁先到，答案都一样。
 * @param {string} kind ENUM_CHANGE_KIND 之一
 * @returns {string[]} 步骤名，按先后；不认识的 kind 是空表
 */
export function changeSteps(kind, state) {
    return (CHANGE_STEPS[kind] || []).filter((id) => SECTIONS_OF[id].some((s) => results(state)[s]));
}

/** 一张卡。区段缺失时是“未测”的灰卡；上次（previous）也用同一个函数画。 */
export function cardOf(id, state, from = results(state)) {
    const r = from;
    // 参考行与轻提示只属于当前结果：上次（previous）的卡不带建议
    const now = from === state.results;
    const x = cardExtras(state, now);
    // 上次和过期的卡保留原结论；当前的卡与顶部横幅、结果页用同一个判定
    const doubt = now && ["noise", "room", "dr"].includes(id) ? gainDoubt(state, STEP_OF[id]) : null;
    const built = {
        level: () => r.gain && resultCards.level(state, r.gain),
        noise: () => {
            if (!r.noise) return null;
            const card = resultCards.noise(r.noise, doubt);
            if (!doubt || !gainIsLow(r.gain)) return card;
            const tooLow = r.gain.band === "too-quiet";
            return { ...card, note: act(tooLow ? "report.cd.noise.toolow" : "report.cd.noise.low") };
        },
        hum: () => {
            if (!r.noise && !r.hum) return null;
            const c = resultCards.hum(r.hum);
            return r.hum ? c : { ...c, stale: !!r.noise.stale };
        },
        room: () => r.reverb && resultCards.room(state, r.reverb, undefined, doubt),
        dr: () => r.directRatio && resultCards.dr(r.directRatio, x, doubt),
        plosive: () => r.plosive && resultCards.plosive(r.plosive, x),
        sib: () => r.sibilance && resultCards.sib(r.sibilance, x),
        mouth: () => r.click && resultCards.mouth(r.click, x),
        dir: () => r.direction && resultCards.dir(r.direction),
    }[id]();
    return built || { id, word: "flow.w.untested", nums: [], none: true, missing: true, tone: "gray", stale: false };
}

/** 卡是否有结论：未测、过期、要再测的都没有。 */
const conclusive = (c) => !c.missing && !c.stale && !c.retest && !c.none;

/** 只有一项时用单数的那一句（英文“1 of … is”），两项起用复数的。 */
const countKey = (key, list) => (list.length === 1 ? `${key}.one` : key);

/** 位置步四项里有结论、较差（原生给红）的卡，按卡的顺序。 */
const VOICE_CARDS = ["dr", "plosive", "sib", "mouth"];
const poorVoiceCards = (state) =>
    VOICE_CARDS.map((id) => cardOf(id, state)).filter((c) => conclusive(c) && c.tone === "red");

/** 每张卡在 previous 里对应的区段（previous 只含被重测换掉的区段）；电流声跟着噪声一起测，两个都算。 */
const PREVIOUS_OF = {
    level: ["gain"],
    noise: ["noise"],
    hum: ["hum", "noise"],
    room: ["reverb"],
    dr: ["directRatio"],
    plosive: ["plosive"],
    sib: ["sibilance"],
    mouth: ["click"],
    dir: ["direction"],
};
/** 这一步做完过几次才算“重测过”。 */
const RETESTED_RUNS = 2;

/** 首次测量：这一步已经做完不止一次，而这张卡所在的区段没有上次的读数（上次没有这一项，或那次不可用）。 */
export function isFirstMeasure(id, state) {
    const step = state.steps && state.steps[STEP_OF[id]];
    const runs = step && Number.isInteger(step.runs) ? step.runs : 0;
    const prev = state.previous || {};
    return runs >= RETESTED_RUNS && PREVIOUS_OF[id].every((s) => !prev[s]);
}

/** “上次 → 现在”写哪两个数：一般是第一个数；齿音按 cmp 取，两次的主数字是同一个量（比值，或同一频段的电平）才比。 */
function compared(before, now) {
    if (before.cmp && now.cmp) return before.cmp.by === now.cmp.by ? [before.cmp.v, now.cmp.v] : [null, null];
    return [before.nums[0] && before.nums[0].text, now.nums[0] && now.nums[0].text];
}

export function cardsOf(state) {
    const prevAll = state.previous || {};
    const hideDir = !visibleSteps(state).includes("direction");
    return CARD_ORDER.filter((id) => !(hideDir && id === "dir")).map((id) => {
        const card = cardOf(id, state);
        if (!conclusive(card)) return card;
        const before = cardOf(id, state, prevAll);
        const [a, b] = compared(before, card);
        if (conclusive(before) && a && b) return { ...card, prev: { a, b } };
        return isFirstMeasure(id, state) ? { ...card, first: true } : card;
    });
}

// ---------------------------------------------------------------------------------------------------------------------
// 距离卡

/**
 * 标尺上的位置是示意（0 到 1，左近右远），不是距离：上次的位置固定在中间（虚影），现在的标记按指向更近或更远的项数
 * 往左或往右挪一格（最多三格）；不显示任何距离数值。判据在原生侧（distance.kind 与各项的 sign）。
 */
const POS_MID = 0.5;
const POS_STEP = 0.13;
const POS_MAX_STEPS = 3;
/** 做了前后对比的情形：有上次的位置可画。 */
const COMPARED_KINDS = ["closer", "farther", "no-change", "conflicting"];
/** 前后比不了的原因：没对比时也要写出来，不能只给占位。 */
const CHANGED_KINDS = ["gain-changed", "room-changed"];
const SIGN_KINDS = ["not-compared", "closer", "farther", "no-change", "gain-changed", "room-changed"];
/** 前后对比用的三项读数：卡片 id、结果里的 sign 与 delta 字段。口水音只作提示，不进对比。 */
const SIGN_FIELDS = [
    ["dr", "drSign", "drDeltaDb"],
    ["plosive", "plosiveSign", "plosiveDeltaDb"],
    ["sib", "sibilanceSign", "sibilanceDeltaDb"],
];
/** 做了对比时结论的方向（决定图标与颜色）：near、far、same、mixed；其余是 na（比不了）与 none（还没比、还没测）。 */
const VERDICT_DIR = { closer: "near", farther: "far", "no-change": "same", conflicting: "mixed" };

/**
 * 卡顶那一行结论：一个词加一句很短的补充。完整的句子（read）另给读屏。
 * 比过：更近、更远（补充写几项指向它）、一致、方向不一致；增益调过或换过房间：无法比较，补充写原因；
 * 位置还没测：未测试，不加补充；其余（第一次、过期、要再测）：未比较，提示调整位置后重测。
 */
function verdictOf(st, shown, n, compared, hint, signs) {
    if (compared)
        return {
            dir: VERDICT_DIR[shown],
            key: `report.dist.v.${shown}`,
            sub: { key: `report.dist.s.${shown}`, vars: { n } },
        };
    if (st === "none") return { dir: "none", key: "flow.w.untested", sub: null };
    const why = signs.find((x) => CHANGED_KINDS.includes(x.sign));
    if (why && !hint) return { dir: "na", key: "report.dist.v.na", sub: { key: `report.dist.s.${why.sign}` } };
    return { dir: "none", key: "report.dist.v.pending", sub: { key: "report.dist.s.pending" } };
}

/**
 * 距离卡：标尺和三项读数（D/R、喷麦、齿音）在所有状态下都占位。重测位置之后，按三项的变化说更近、更远、没有明显变化或说不准；
 * 没有可比的前后时标尺是空轨道、读数写占位，增益调过或换过房间时读数写“无法比较”，原因放在悬停说明里；第一次可能另有“可能离远了”的弱提示。
 * 状态 st：none（位置还没测）、fresh、stale（测量已过期）、low（原生要再测）。read 是一句话（给读屏），verdict 是卡顶的结论词与补充；
 * 每项读数的 name 是卡上的短名，label 是带说明的全名（悬停与读屏），delta 是现在减上次（dB）。
 */
export function distanceModel(state) {
    const d = results(state).distance;
    const { shown, n } = distanceReading(state);
    const st = !d ? "none" : d.stale ? "stale" : d.reliability === "retest" ? "low" : "fresh";
    const fresh = st === "fresh";
    const compared = fresh && COMPARED_KINDS.includes(shown);
    const steps = Math.min(Math.max(1, n || 1), POS_MAX_STEPS);
    const pos = !compared
        ? null
        : shown === "closer"
          ? POS_MID - POS_STEP * steps
          : shown === "farther"
            ? POS_MID + POS_STEP * steps
            : shown === "no-change"
              ? POS_MID
              : null;
    // 齿音这一行比的是同一增益下的电平（6-12 kHz；有一次关了高频项时两次都用 3-6 kHz），不是卡上的比元音；
    // 为什么不比元音写在齿音的详情里（这张卡在顶部一行，高度固定，放不下说明）。卡上只写短名，频段写在全名里
    const mid = [results(state).sibilance, (state.previous || {}).sibilance].some((s) => s && s.highBandDisabled);
    const label = {
        dr: "report.ev.dr",
        plosive: "report.ev.plosive",
        sib: mid ? "report.ev.sib.mid" : "report.ev.sib",
    };
    const name = { dr: "report.ev.dr", plosive: "report.ev.s.plosive", sib: "report.ev.s.sib" };
    const signs = SIGN_FIELDS.map(([key, sk, dk]) => {
        // 没做前后对比时只保留“增益已调整 / 房间已更换”这类原因，其余写占位
        const sign =
            d && fresh && SIGN_KINDS.includes(d[sk]) && (compared || CHANGED_KINDS.includes(d[sk]))
                ? d[sk]
                : "not-compared";
        const directional = sign === "closer" || sign === "farther" || sign === "no-change";
        return {
            key,
            name: name[key],
            label: label[key],
            sign,
            delta: directional && Number.isFinite(d[dk]) ? signed(d[dk]) : null,
        };
    });
    const hint = fresh && shown === "maybe-too-far";

    return {
        st,
        kind: shown,
        read: d ? { key: `flow.pr.e.${shown}`, vars: { n } } : null,
        verdict: verdictOf(st, shown, n, compared, hint, signs),
        hint,
        ghost: compared ? POS_MID : null,
        pos,
        compared,
        // 有一项写了“增益已调整 / 房间已更换”时，原因已经在读数里，不再提示“调整位置后重测”
        explained: signs.some((x) => CHANGED_KINDS.includes(x.sign)),
        signs,
        rec: recDistance(state),
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// 最该改的一件事

const act = (key, vars) => ({ key, vars });
const retestCta = (steps) => ({ key: "report.retest", kind: "retest", steps: inOrder(steps) });
const COPY = { key: "report.copy", kind: "copy" };

/** 缺的步骤：四步里还没有结果的。 */
const missingSteps = (state) => RETEST_STEPS.filter((id) => !SECTIONS_OF[id].some((s) => results(state)[s]));
/** 有读数要再测的步骤。 */
const retestSteps = (state) =>
    RETEST_STEPS.filter((id) =>
        SECTIONS_OF[id].some((s) => results(state)[s] && results(state)[s].reliability === "retest"),
    );

function gainNumbers(state) {
    const g = results(state).gain;
    const b = state.bands;
    if (!g || !b) return null;
    const right = state.device && state.device.layout === "stereo" && (state.connect || {}).analysedChannel === "right";
    const peak = g[right ? "truePeakDbfsR" : "truePeakDbfsL"];
    // 快照缺字段或给了非有限数时不写数字，调用处按 null 省略这条动作
    if (!Number.isFinite(b.targetPeakDbfs) || !Number.isFinite(peak)) return null;
    return { n: Math.round(Math.abs(b.targetPeakDbfs - peak)) };
}

/** 增益排在“最该改”时的标题：过低、偏低、偏高、过高各一句，词和增益卡、档位图上的一致。 */
const GAIN_HEAD = {
    "too-quiet": "report.fx.gain.toolow.h",
    quiet: "report.fx.gain.low.h",
    loud: "report.fx.gain.high.h",
    "too-loud": "report.fx.gain.toohigh.h",
};

/** fixes 的一项到顶部卡的内容；不认识的项返回 null。 */
function fixFor(item, state, p) {
    const r = results(state);
    const advice = state.advice || { room: "unknown", distance: "none", directionPrompt: "none" };
    const tone = (s, d = "amber") => (s && (s.tone === "red" || s.tone === "amber") ? s.tone : d);
    const close = act("report.fx.closer");
    if (item === "no-signal")
        return {
            tone: "red",
            head: act("report.fx.nosig.h"),
            acts: [act("report.fx.nosig.a1")],
            cta: { key: "report.fx.nosig.cta", kind: "go", to: "connect" },
            noNext: true, // 收不到声音时录不了，不给“下一步：录音”
        };
    if (item === "digital-clip") {
        const usb = state.micType === "usb";
        const drop = state.bands && { n: state.bands.clipAdviceDropDb };
        return {
            tone: "red",
            head: act("report.fx.clip.h"),
            acts: [...(drop ? [act(usb ? "flow.gr.clip.usb.a" : "flow.gr.clip.a", drop)] : []), act("flow.gr.retest")],
            cta: retestCta(["gain"]),
        };
    }
    if (item === "direction")
        return {
            tone: "red",
            head: act("report.fx.dir.h"),
            acts: [act("flow.dr1.a1"), act("flow.dr1.a2")],
            cta: { key: "report.fx.dir.cta", kind: "go", to: "direction" },
        };
    if (item === "room") {
        // 房间建议只看 T20：很混先换地方或加吸声，偏混先靠近。fixes 说要改房间、建议却不是这两种
        // （旧的原生端）时，只说“房间声偏多”，不替原生写一条它没发的具体做法
        if (advice.room === "change-room-and-move-closer")
            return {
                tone: "red",
                head: act("report.fx.room1.h"),
                acts: [act("flow.rr.a1"), close, act("report.fx.room1.a3")],
                cta: retestCta(["gain", "quiet", "room", "position"]),
            };
        if (advice.room === "move-closer-then-treat")
            return {
                tone: "amber",
                head: act("report.fx.room3.h"),
                acts: [close, act("report.fx.room3.a2")],
                cta: retestCta(["gain", "quiet", "position"]),
            };
        return { tone: "amber", head: act("report.fx.room0.h"), acts: [act("flow.rr.a2")], cta: retestCta(["room"]) };
    }
    if (item === "hum") {
        const by = {
            hum: ["flow.qr.hum.a1", "flow.qr.hum.a2"],
            buzz: ["flow.qr.buzz.a1", "flow.qr.buzz.a2"],
            whistle: ["flow.qr.whine.a1", "flow.qr.whine.a2"],
        }[r.hum ? r.hum.kind : "hum"] || ["flow.qr.hum.a1", "flow.qr.hum.a2"];
        return { tone: "amber", head: act("report.fx.hum.h"), acts: by.map((k) => act(k)), cta: retestCta(["quiet"]) };
    }
    if (item === "gain") {
        const low = r.gain && (r.gain.band === "quiet" || r.gain.band === "too-quiet");
        const num = gainNumbers(state);
        return {
            tone: tone(r.gain),
            head: act(GAIN_HEAD[r.gain && r.gain.band] || "report.fx.gain.high.h"),
            acts: [...(num ? [act(low ? "flow.gr.low.a" : "flow.gr.hot.a", num)] : []), act("flow.gr.retest")],
            cta: retestCta(["gain"]),
        };
    }
    if (item === "noise") {
        const lowGain = r.gain && (r.gain.band === "quiet" || r.gain.band === "too-quiet");
        const num = gainNumbers(state);
        // 底噪偏大又可能离远了（T20 不长，所以不是房间的事）：先靠近。方向检查没做过时放在主按钮上
        if (advice.distance === "move-closer" && farHintHolds(state))
            return p === "main-button"
                ? {
                      tone: tone(r.noise),
                      head: act("report.fx.far.h"),
                      acts: [close, act("report.fx.far.a2")],
                      cta: { key: "report.dir.opt", kind: "go", to: "direction", prep: true },
                  }
                : {
                      tone: tone(r.noise),
                      head: act("report.fx.farnoise.h"),
                      acts: [close, act("report.fx.farnoise.a2")],
                      cta: retestCta(["position"]),
                  };
        return lowGain
            ? {
                  tone: tone(r.noise),
                  head: act("report.fx.noisequiet.h"),
                  acts: [close, ...(num ? [act("report.fx.noisequiet.a2", num)] : [])],
                  cta: retestCta(["gain", "quiet"]),
                  dirAct: "report.fx.noisequiet.a3",
              }
            : {
                  tone: tone(r.noise),
                  head: act("report.fx.noise.h"),
                  acts: [act("flow.qr.bad.a1")],
                  cta: retestCta(["quiet"]),
              };
    }
    return null;
}

/** 距离区段在调增益和挪位置时都会过期，用直混比、喷麦和口水音区分是否挪过位置。 */
const STALE_CAUSE = [
    ["rs3", ["reverb"]],
    ["rs2", ["directRatio", "plosive", "click"]],
    ["rs1", ["gain", "noise", "hum", "sibilance"]],
];
/** 重测要带上的步骤：只看它自己的主要区段（齿音单独过期不催用户重测一整步位置）。 */
const STALE_PRIMARY = {
    gain: ["gain"],
    quiet: ["noise", "hum"],
    room: ["reverb"],
    position: ["directRatio", "plosive", "click"],
};

/** 界面认识的“最该改”的项（桥契约的 FixItem）；别的（旧的原生端留下的 distance、plosive 之类）跳过，不照它写。 */
const KNOWN_FIXES = ["no-signal", "digital-clip", "direction", "room", "hum", "gain", "noise"];

/** 报告里有没有要改的项：有修改建议，或者已测的读数卡里有较差的。没测、只测了一部分、结果过期都不算。
 * 人声频段缺失（高频、低频）只在带宽提示里说，不算待改项。 */
export const reportHasFixes = (state) =>
    (state.fixes || []).some((f) => KNOWN_FIXES.includes(f)) || poorVoiceCards(state).length > 0;

export function fixModel(state) {
    const doubts = doubtModel(state);
    // 只有增益偏低这一种沿用原来的做法；其余的存疑（strong）见 doubtedFix
    const doubt = !!doubts && doubts.low;
    const strong = doubts && !doubts.low ? doubts : null;
    const lock = gainLock(state);
    // 存疑的底噪、房混不当“最该改”的事：读数本身要先重测
    const fixes = (state.fixes || []).filter(
        (f) =>
            KNOWN_FIXES.includes(f) &&
            !(
                strong &&
                ((f === "noise" && strong.steps.includes("quiet")) || (f === "room" && strong.steps.includes("room")))
            ),
    );
    const advice = state.advice || {};
    const p = advice.directionPrompt || "none";
    const isStale = (sec) => !!(results(state)[sec] && results(state)[sec].stale);
    const stale = RETEST_STEPS.filter((id) => STALE_PRIMARY[id].some(isStale));
    const head0 = fixes[0];
    const fixed = head0 === "no-signal" || head0 === "digital-clip";
    const moveDirection = !!doubts && p === "action-with-button";
    const out = (m, showWarn = true) => {
        if (strong) return doubtedFix(m, strong, p);
        const warn = showWarn && doubt ? doubts.warn : null;
        // 警告占一条建议的位置，方向次按钮挪到方向卡，给顶部卡的主按钮和录音入口留空间。
        return {
            eyebrow: m.tone === "green" ? "report.fix.ok" : "report.fix",
            sec: null,
            ...m,
            ...(warn && moveDirection ? { sec: null, dirToCard: true } : {}),
            warn,
            acts: warn ? m.acts.slice(0, 2) : m.acts,
        };
    };

    if (stale.length && !fixed) {
        const k = (STALE_CAUSE.find(([, secs]) => secs.some(isStale)) || STALE_CAUSE[2])[0];
        const cta = retestCta([...stale, ...(strong ? doubtSteps(strong, strong.past) : [])]);
        return out({
            tone: "gray",
            head: act(`report.fx.${k}.h`),
            acts: [act(`report.fx.${k}.a1`, { steps: cta.steps }), ...(k === "rs2" ? [act("report.fx.rs2.a2")] : [])],
            cta: { ...cta, whole: true },
        });
    }
    if (fixed) return out(strong ? fixFor(head0, state, p) : withDirection(fixFor(head0, state, p), p), false);
    const rt = retestSteps(state);
    if (rt.length) {
        // 底噪结果依赖增益测得的说话电平，增益偏低时先重测这两步。
        const cta = retestCta(doubt ? ["gain", "quiet", ...rt] : strong ? [...rt, ...doubtSteps(strong)] : rt);
        const reasons = [
            ...(rt.includes("quiet") ? [act("report.fx.low.a1")] : []),
            ...(rt.includes("room") ? [act("report.fx.low.a2")] : []),
        ];
        const rerun = doubts ? act("report.fx.low.a3.low", { steps: cta.steps }) : act("report.fx.low.a3");
        return out({
            tone: "gray",
            head: act("report.fx.low.h", { n: rt.length }),
            acts: [...(doubts ? reasons.slice(0, 1) : reasons), rerun],
            cta,
        });
    }
    if (head0) {
        const m = fixFor(head0, state, p);
        const showWarn = !!strong || (head0 !== "gain" && m.head.key !== "report.fx.noisequiet.h");
        return out(showWarn && moveDirection ? m : withDirection(m, p), showWarn);
    }
    const miss = missingSteps(state);
    if (miss.length === RETEST_STEPS.length)
        return out({
            tone: "gray",
            head: act("report.fx.none.h"),
            acts: [act("report.fx.none.a1")],
            cta: { key: "report.fx.none.cta", kind: "go", to: "connect" },
        });
    const poor = poorVoiceCards(state);
    if (miss.length)
        return out({
            tone: "gray",
            // 已测的位置里有较差的卡时不说“已测的几项没有要改的”
            head: poor.length
                ? act(countKey("report.fx.partvoice.h", poor), { n: poor.length })
                : act(doubts || lock === "clip" ? "report.fx.part.low.h" : "report.fx.part.h"),
            acts: [act("report.fx.part.a1", { steps: miss }), ...poorActs(poor).slice(0, 1)],
            cta: { key: "report.fx.part.cta", kind: "go", to: miss[0] },
        });
    // 增益没过关却没有别的可说（疑似削顶不进 fixes），或有结果存疑：不下“都合格”的结论
    if ((strong || lock) && !poor.length) {
        const cta = retestCta(strong ? doubtSteps(strong) : ["gain"]);
        return out({
            tone: "gray",
            eyebrow: "report.fix",
            head: act("report.fx.doubt.h"),
            acts: [act("report.fx.low.a3.low", { steps: cta.steps })],
            cta,
        });
    }
    const dirDone = results(state).direction && statusOf(state, "direction") === "done";
    const dirOpen = !dirDone && visibleSteps(state).includes("direction");
    // 几项读数指向不同的方向（说不准）时，方向提示是“动作加按钮”：结论下面给一个次要按钮，不改结论
    const dirSec =
        dirOpen && p === "action-with-button"
            ? { key: "report.dir.go", kind: "go", to: "direction", prep: true }
            : null;
    // 位置有较差的卡：只列这几张卡的动作，不放方向那句和方向按钮；“动作加按钮”的方向提示改放到方向卡的小按钮上
    if (poor.length)
        return out({
            tone: "amber",
            eyebrow: "report.fix.ok",
            head: act(
                countKey(
                    strong || lock ? "report.fx.voice.doubt.h" : doubt ? "report.fx.voice.low.h" : "report.fx.voice.h",
                    poor,
                ),
                { n: poor.length },
            ),
            acts: poorActs(poor),
            cta: { ...retestCta(["position"]), key: "flow.btn.retest.pos" },
            dirToCard: !!dirSec,
        });
    return out({
        tone: "green",
        head: act("report.fx.ok.h"),
        acts: [
            act(doubt ? "report.fx.ok.a1.low" : "report.fx.ok.a1"),
            ...(dirOpen && !moveDirection ? [act("report.fx.ok.a2")] : []),
        ],
        cta: COPY,
        sec: dirSec,
    });
}

/** 存疑的几项（缺省是全部）要重测哪几步：现在的增益没过关时先测增益。 */
const doubtSteps = (d, steps = d.steps) => [
    ...(d.lock || d.warn.key !== "flow.doubt.before" ? ["gain"] : []),
    ...steps,
];

/**
 * 有结果存疑时的顶部卡：横幅写明哪几项，重测的入口总在卡上。
 *   主按钮本来就是重测的，把增益和存疑的几步并进去；结果过期的那一条自己排好了要测哪几步（whole，建议里写的就是它们）：
 *   测的时候增益是好的那几项，增益重测合格后就不再存疑，不用跟着重测；
 *   主按钮去别处的（看指向结果、继续测试），另给一个“重新进行这几项测试”的次按钮；没有声音进来时测不了，只写横幅。
 * 方向提示的次按钮挪到方向卡，给它让位；方向提示本来在底噪那条建议的主按钮上、这条建议没有出现时也挪过去。
 */
function doubtedFix(m, d, p) {
    const steps = doubtSteps(d);
    const retest = m.cta.kind === "retest";
    const cta = retest && !m.cta.whole ? { ...m.cta, ...retestCta([...m.cta.steps, ...steps]) } : m.cta;
    const dirToCard = p === "action-with-button" || (p === "main-button" && m.cta.to !== "direction");
    return {
        eyebrow: "report.fix",
        ...m,
        cta,
        sec: retest || m.noNext ? null : { ...retestCta(steps), icon: "retry" },
        ...(dirToCard ? { dirToCard } : {}),
        warn: d.warn,
        acts: m.acts.slice(0, 2),
    };
}

/**
 * 较差的卡各一条动作，按卡的顺序，用卡上提示的短句（完整的在详情里）；顶部卡最多放三条（英文四条会挤出卡外）。
 * 没有提示（原生没给建议键）时请用户点开那张卡。
 */
const POOR_ACTS_MAX = 3;
const poorActs = (poor) =>
    poor
        .slice(0, POOR_ACTS_MAX)
        .map((c) =>
            c.tip ? act(`flow.tip.s.${c.tip.id}`) : act("report.fx.voice.see", { c: { word: `flow.card.${c.id}` } }),
        );

/**
 * 方向提示放进顶部卡：main-button 已在 fixFor 里换了主按钮；action-with-button 在动作最后加一条，再给次要按钮。
 * 顶部卡最多放 3 条动作（英文四条会挤出卡外），所以方向那条占第 3 条，原来的第 3 条（只是解释主按钮）让位。
 */
const ACTS_WITH_DIR = 3;
function withDirection(m, p) {
    if (p !== "action-with-button") return m;
    const key = m.dirAct || "report.fx.dirhint";
    return {
        ...m,
        acts: [...m.acts.slice(0, ACTS_WITH_DIR - 1), { key, dir: true }],
        sec: { key: "report.dir.go", kind: "go", to: "direction", prep: true },
    };
}

/**
 * 方向卡上的“测一下方向”小按钮：只在方向还没有结果时放（card-button，或顶部卡有增益警告、位置有较差时挪过来的）。
 * 方向有结果（包括过期）时重测由卡角的重测图标负责，这里不再放文字的“重测”，免得一张卡上有两个重测。耳机麦没有方向卡。
 */
export function directionSlot(state, fix = fixModel(state)) {
    if (!visibleSteps(state).includes("direction") || results(state).direction) return null;
    const p = (state.advice || {}).directionPrompt;
    if (fix.dirToCard) return "go";
    return p === "card-button" || p === "stale" ? "go" : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// 单项重测（卡角的图标与详情里的按钮）

/**
 * 重测按钮写的步骤名：按钮如实写重测的是哪一步（位置四张卡都是“重测位置”，底噪和电流声是“重测安静”）。
 * 底噪和电流声要先补测增益时写“重测增益和安静”：点下去先开始的是增益步，要用户出声，只写“安静”会让人以为该保持安静。
 */
const RETEST_GAIN_QUIET = "flow.btn.retest.gainQuiet";
const RETEST_KEY = {
    gain: "flow.btn.retest.gain",
    quiet: "flow.btn.retest.quiet",
    room: "flow.btn.retest.room",
    position: "flow.btn.retest.pos",
    direction: "flow.btn.retest.dir",
};

/**
 * 一张卡的重测：重测产出这一项的整步（位置步只能整步测，四段一起；口水音要三段说话拼起来算）。
 * 没测过的卡没有（详情里是“去测”，走准备页，照常的流程）。返回 {key, step, steps, prep}：
 *   steps 是要依次做的步骤；底噪的信噪比要用增益步留下的说话电平，增益没有结果或已过期（过期时原生已清掉旧的说话电平）
 *   时只重测安静必然得到“再测”，所以先带上增益，key 也随之写两步；底噪那张卡在增益偏低时也一样（卡上写着
 *   “请调好增益后重测底噪”，旁边的按钮把增益一起测了），增益过高或削波时同理；电流声卡不受增益影响，仍只重测安静；
 *   房混与 D/R 照旧只重测自己那一步：增益没过关时，开始之前的警告页上有“去调增益”；
 *   prep 为真时先开准备页（方向要用户先摆好话筒），其余直接开始。
 */
export function cardRetest(id, state) {
    const step = STEP_OF[id];
    if (!step || cardOf(id, state).missing) return null;
    const gain = results(state).gain;
    const steps =
        step === "quiet" && (!gain || gain.stale || (id === "noise" && (gainIsLow(gain) || gainLock(state))))
            ? ["gain", "quiet"]
            : [step];
    return { key: steps.length > 1 ? RETEST_GAIN_QUIET : RETEST_KEY[step], step, steps, prep: step === "direction" };
}

// ---------------------------------------------------------------------------------------------------------------------
// 复制结果

/**
 * 一句话结果的组成：有结论的卡各一小段，接顶部卡的那句（灰色的不接），最后带上顶部警告。
 * 顶部卡是“现在的结论”（可以录，或位置有几项较差）时不写成“最该改”。
 */
export function copyParts(state, cards = cardsOf(state), fix = fixModel(state)) {
    const num = (id) => {
        const c = cards.find((x) => x.id === id);
        return c && conclusive(c) ? c.nums[0].text : null;
    };
    const parts = [
        ["report.cp.level", "level"],
        ["report.cp.snr", "noise"],
        ["report.cp.t20", "room"],
        ["report.cp.dr", "dr"],
    ]
        .map(([key, id]) => ({ key, v: num(id) }))
        .filter((p) => p.v !== null);
    return { parts, fix: fix.tone === "gray" ? null : fix.head, ok: fix.eyebrow === "report.fix.ok", warn: fix.warn };
}

// ---------------------------------------------------------------------------------------------------------------------
// 工程里存的上次结果

const DATE_LOCALE = { zh: "zh-CN", en: "en-US", fr: "fr-FR" };

/**
 * 法语的日期：月份写全名（30 novembre à 14:05），套进句子“mesurés le …”读得通。在 Intl 的输出上只改两处：
 * 每月一日写 1er（Intl 给的是 1）；日与月、月与年之间用不换行空格（U+00A0），免得数字被折到行尾。
 * 时分之间的冒号是时刻的写法，前面不加空格。
 */
function frenchDate(formatter, d) {
    const parts = formatter.formatToParts(d);
    return parts
        .map((p, i) => {
            if (p.type === "day") return p.value === "1" ? "1er" : p.value;
            const between =
                p.type === "literal" &&
                ["day", "month"].includes(parts[i - 1]?.type) &&
                ["month", "year"].includes(parts[i + 1]?.type);
            return between ? "\u00a0" : p.value;
        })
        .join("");
}

/**
 * 页顶那一行：结果是重开工程时从工程里读回来的、之后还没做完接通以外的新的一步（快照 restored 为真）才有，否则返回 null。
 * 时刻取接通以外各步做完的时刻（接通观察是界面在没有信号时自己开的，它做完不说明结果是新的），按界面语言写，
 * 不是今年的带上年份：
 *   - 都在同一天：when 是最近的那个，带时分（中文“11月30日 14:05”，英文“Nov 30, 14:05”，法语“30 novembre à 14:05”）；
 *   - 不在同一天：from、to 是最早与最近的日期，不带时分，免得一个月前测的卡看着像今天测的；
 *   - 一个也不知道（没有记录、超出日期范围、非数）：when 为 null，那一行不写时刻。
 */
export function restoredModel(state, now = Date.now()) {
    if (!state || state.restored !== true) return null;
    const days = Object.entries(state.steps || {})
        .filter(([id, s]) => id !== "connect" && s && Number.isFinite(s.doneAtMs) && s.doneAtMs > 0)
        .map(([, s]) => new Date(s.doneAtMs))
        .filter((d) => Number.isFinite(d.getTime()))
        .sort((a, b) => a - b);
    if (days.length === 0) return { when: null };
    const first = days[0];
    const last = days[days.length - 1];
    const lang = state.lang === "en" || state.lang === "fr" ? state.lang : "zh";
    const year = new Date(now).getFullYear();
    const fmt = (d, opts) => {
        const f = new Intl.DateTimeFormat(DATE_LOCALE[lang], {
            month: lang === "en" ? "short" : "long",
            day: "numeric",
            ...opts,
        });
        return lang === "fr" ? frenchDate(f, d) : f.format(d);
    };
    if (first.toDateString() === last.toDateString())
        return {
            when: fmt(last, {
                hour: "2-digit",
                minute: "2-digit",
                hourCycle: "h23",
                ...(last.getFullYear() !== year ? { year: "numeric" } : {}),
            }),
        };
    const opts = first.getFullYear() !== year || last.getFullYear() !== year ? { year: "numeric" } : {};
    return { from: fmt(first, opts), to: fmt(last, opts) };
}

export { STEP_IDS };
