// SPDX-License-Identifier: GPL-3.0-or-later
//
// 报告页的纯逻辑冒烟（不要浏览器）：
//   ① 顶部“最该改”：fixes 与 advice 到标题、动作、主按钮的映射；过期、要再测、没测、可以录各走各的分支；
//      房间只有很混、偏混两种建议，距离与喷麦不在 fixes 里，旧的原生端留下的项与建议值不照它写；
//   ② 方向提示的四种放法（主按钮、动作加次要按钮、方向卡上的小按钮、不放），耳机麦没有方向卡；
//      单项重测：每张有结果的卡重测哪几步（底噪、电流声在增益缺失或过期时先带上增益）、按钮写哪一步，没测过的卡没有；
//   ③ 九张结果卡：顺序固定，未测是灰卡，D/R、喷麦、齿音与口水音不分档所以卡片无色、词是“未分档”，口水音 0 次不写
//      “最响一次”，“上次 → 现在”只给有上次的、有结论的卡；喷麦、齿音、口水音的参考值取自 bands，超过时只在自己的卡上
//      给提示，不进“最该改”，耳机麦的提示不涉及距离；
//   ④ 距离卡：第一次只有“可能离远了”，重测后按三项读数说更近、更远、没有明显变化或说不准；上次的位置是虚影，
//      标记示意相对距离，不显示距离数值；过期与要再测是灰的；
//      房间读数要再测时不写档位；
//   ⑤ 复制结果、方向确认文案（点出两个方向、不写角度）、频率常量与 D/R 拍手太少的线与 thresholds.json 同值；
//   ⑥ 缺 bands 时结果页不退回准备页，设备降噪作废时写设备原因，D/R 拍手太少时写需要几次；快照缺字段不写 NaN；
//      方向动作最多占第 3 条；
//   ⑦ 反例：检查要能变红；
//   ⑧ 工程里存的上次结果：只有 restored 为真才有那一行，时刻取最近做完的一步，按界面语言写，不是今年带年份，没有时刻或超出日期范围不写；
//      各步不在同一天时写日期范围。
//
// 用法：node web-preview/tests/smoke-report-core.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { readText } from "./lib/files.mjs";

const ROOT = repoRoot();
const run = createRun("报告页逻辑");
const at = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const core = await at("web/app/report/report-core.js");
const flow = await at("web/app/flow/flow-core.js");
const { SCENES, doubtBefore, measured, restoredFrom, staled, withBadGain, withSection } = await at(
    "web-preview/mock/report-fixtures.js",
);
const { buildSnapshot } = await at("web-preview/mock/snapshot.js");
const { withResult } = await at("web-preview/mock/results.js");
const flowStrings = (await at("web/app/flow/flow-strings.js")).default;
const reportStrings = (await at("web/app/report/report-strings.js")).default;
const flowMeter = (await at("web/app/meter/meter-strings.js")).default;
const { copyText } = await at("web/app/report/report-ui.js");
const thresholds = JSON.parse(readText(ROOT, "thresholds.json"));

const headKey = (s) => core.fixModel(s).head.key;
const stepsOf = (m) => m.cta.steps;

// ---- ① 顶部“最该改” ----
{
    const m = core.fixModel(SCENES.veryBoomy());
    run.eq(
        [m.tone, m.head.key, m.cta.kind, stepsOf(m), m.eyebrow],
        ["red", "report.fx.room1.h", "retest", ["gain", "quiet", "room", "position"], "report.fix"],
        "T20 很混：红，先换地方并靠近，重测四步",
    );
    run.eq(m.acts.length <= 3, true, "动作最多 3 条");
}
{
    const m = core.fixModel(SCENES.maybeTooFar());
    run.eq(
        [m.tone, m.head.key, m.cta.kind, m.cta.to, m.cta.prep, m.acts[0].key],
        ["red", "report.fx.far.h", "go", "direction", true, "report.fx.closer"],
        "T20 正常 + 底噪偏大 + 可能离远了且提示在主按钮：先靠近，主按钮去方向的准备页",
    );
    const none = { ...SCENES.maybeTooFar(), advice: { ...SCENES.maybeTooFar().advice, directionPrompt: "none" } };
    run.eq(
        [headKey(none), core.fixModel(none).cta.kind, stepsOf(core.fixModel(none))],
        ["report.fx.farnoise.h", "retest", ["position"]],
        "方向不提示（耳机麦或测过）：标题只说离远了，主按钮重测位置",
    );
    const boomy = core.fixModel({
        ...SCENES.veryBoomy(),
        fixes: ["room"],
        advice: { ...SCENES.veryBoomy().advice, room: "move-closer-then-treat" },
    });
    run.eq(
        [boomy.tone, boomy.head.key, stepsOf(boomy)],
        ["amber", "report.fx.room3.h", ["gain", "quiet", "position"]],
        "T20 偏混：琥珀，先靠近再测，不行再加吸声",
    );
}
{
    const m = core.fixModel(SCENES.ready());
    run.eq(
        [m.tone, m.eyebrow, m.cta.kind],
        ["green", "report.fix.ok", "copy"],
        "都好：绿，眉标是“现在的结论”，主按钮是复制",
    );
    run.eq(
        m.acts.map((a) => a.key),
        ["report.fx.ok.a1", "report.fx.ok.a2"],
        "方向没测：多一条“方向检查是可选的”",
    );
    const tested = {
        ...SCENES.ready(),
        results: { ...SCENES.ready().results, direction: withResult("direction", {}) },
    };
    tested.steps.direction.status = "done";
    run.eq(core.fixModel(tested).acts.length, 1, "方向测过：不再提方向");
}
{
    // 距离与位置四项不进“最该改”：重测后更近、更远、说不准，四项都是一般，顶部都还是绿的
    for (const name of ["closer", "farther", "noChange", "voiceFair"]) {
        const m = core.fixModel(SCENES[name]());
        run.eq([m.tone, m.head.key], ["green", "report.fx.ok.h"], `${name}：顶部仍是“可以开始录音了”`);
    }
    const c = core.fixModel(SCENES.conflicting());
    run.eq(
        [c.tone, c.head.key, c.acts.length, c.sec && c.sec.to, c.sec && c.sec.prep],
        ["green", "report.fx.ok.h", 2, "direction", true],
        "几项读数指向不同方向 + 动作加按钮：顶部仍是绿的，多一个去方向准备页的次要按钮",
    );
    const off = { ...SCENES.conflicting(), advice: { ...SCENES.conflicting().advice, directionPrompt: "none" } };
    run.eq(core.fixModel(off).sec, null, "方向不提示：没有次要按钮");
    // 旧的原生端留下的项与建议值：不认识的项跳过，不认识的建议不单独成卡
    const legacy = { ...SCENES.ready(), fixes: ["distance", "plosive"] };
    run.eq(headKey(legacy), "report.fx.ok.h", "fixes 里只有界面不认识的项：按没有处理");
    const legacy2 = { ...SCENES.veryBoomy(), fixes: ["distance", "room"] };
    run.eq(headKey(legacy2), "report.fx.room1.h", "不认识的项排在前面：跳过，照后面认识的写");
    const oldRoom = {
        ...SCENES.veryBoomy(),
        advice: { ...SCENES.veryBoomy().advice, room: "move-closer-check-direction" },
    };
    run.eq(
        [headKey(oldRoom), core.fixModel(oldRoom).tone],
        ["report.fx.room0.h", "amber"],
        "fixes 有房间但建议是旧的取值：只说“房间声偏多”，不替原生写具体做法",
    );
    const keep = {
        ...SCENES.ready(),
        advice: { room: "keep-close-dont-back-off", distance: "back-off-a-little", directionPrompt: "none" },
    };
    run.eq(headKey(keep), "report.fx.ok.h", "旧的“别退后”“退后一点”不再单独成卡");
}
{
    const lowConfidence = SCENES.lowConfidence();
    const m = core.fixModel(lowConfidence);
    run.eq(
        [m.tone, m.head.key, m.head.vars.n, stepsOf(m), m.acts.length],
        ["gray", "report.fx.low.h", 2, ["quiet", "room"], 3],
        "两项要再测：灰，写项数，重测它们",
    );
    run.eq(m.acts[2], { key: "report.fx.low.a3", vars: undefined }, "增益正常时沿用只重测不确定步骤的建议");
    const quiet = core.fixModel(withSection(lowConfidence, "gain", { band: "quiet", tone: "amber" }));
    run.eq(
        [quiet.tone, quiet.head, stepsOf(quiet)],
        ["gray", { key: "report.fx.low.h", vars: { n: 2 } }, ["gain", "quiet", "room"]],
        "两项读数不确定且增益偏低：项数仍是两项，按钮依次重测增益、底噪和房混",
    );
    run.eq(
        quiet.acts,
        [
            { key: "report.fx.low.a1", vars: undefined },
            { key: "report.fx.low.a3.low", vars: { steps: ["gain", "quiet", "room"] } },
        ],
        "有增益警告时只留两条建议，其中一条写清按钮重测的步骤",
    );
}
{
    const g = core.fixModel(SCENES.staleGain());
    run.eq(
        [g.tone, g.head.key, stepsOf(g)],
        ["gray", "report.fx.rs1.h", ["gain", "quiet"]],
        "调了增益：只重测增益与安静（齿音单独过期不催位置步）",
    );
    const p = core.fixModel(SCENES.stalePosition());
    const layout = SCENES.staleGain();
    layout.results.sibilance.stale = false;
    run.eq(core.fixModel(layout).head.key, "report.fx.rs1.h", "声道布局变了，距离过期也不提示挪过位置");
    run.eq(
        [p.head.key, stepsOf(p), p.acts.length],
        ["report.fx.rs2.h", ["gain", "quiet", "position"], 2],
        "挪了位置：重测增益、安静、位置",
    );
    const r = core.fixModel(SCENES.staleRoom());
    run.eq([r.head.key, stepsOf(r)], ["report.fx.rs3.h", ["gain", "quiet", "room", "position"]], "换了房间：全部重测");
}
{
    const m = core.fixModel(buildSnapshot());
    run.eq(
        [m.tone, m.head.key, m.cta.kind, m.cta.to],
        ["gray", "report.fx.none.h", "go", "connect"],
        "什么都没测：灰，去接通页",
    );
    const part = measured();
    delete part.results.reverb;
    delete part.results.directRatio;
    delete part.results.plosive;
    delete part.results.sibilance;
    delete part.results.click;
    delete part.results.distance;
    const m2 = core.fixModel(part);
    run.eq(
        [m2.head.key, m2.head.key === "report.fx.part.h" && m2.cta.to, m2.acts[0].vars.steps],
        ["report.fx.part.h", "room", ["room", "position"]],
        "只测了增益和安静：灰，还没测房间和位置，主按钮去第一个没测的",
    );
    const clipStale = { ...staled(SCENES.ready(), "gain"), fixes: ["digital-clip"] };
    run.eq(headKey(clipStale), "report.fx.clip.h", "数字削波固定在前：有过期结果也照 fixes 来");
    const nosig = { ...SCENES.ready(), fixes: ["no-signal"] };
    run.eq([core.fixModel(nosig).cta.kind, core.fixModel(nosig).cta.to], ["go", "connect"], "没信号：主按钮回接通页");
    run.eq(core.fixModel(nosig).noNext, true, "没信号：不给“下一步：录音”");
    run.check(!core.fixModel(clipStale).noNext, "数字削波：照常有“下一步：录音”");
    run.check(!core.fixModel(SCENES.ready()).noNext, "可以录音时：照常有“下一步：录音”");
    const hum = { ...SCENES.veryBoomy(), fixes: ["hum"] };
    run.eq(
        [core.fixModel(hum).head.key, stepsOf(core.fixModel(hum))],
        ["report.fx.hum.h", ["quiet"]],
        "电流声：重测底噪",
    );
}

// ---- ② 方向卡上的小按钮 ----
run.eq(core.directionSlot(SCENES.veryBoomy()), "go", "card-button：方向卡上有“测一下方向”");
{
    // 方向有结果（过期也算）时，重测由卡角的图标负责：卡上不再放文字的“重测”，免得一张卡上有两个重测
    const dirDone = measured();
    dirDone.results.direction = withResult("direction", {});
    dirDone.steps.direction.status = "done";
    const staleDir = staled(dirDone, "position");
    run.eq(
        [
            core.directionSlot({ ...staleDir, advice: { ...SCENES.ready().advice, directionPrompt: "stale" } }),
            core.directionSlot({ ...dirDone, advice: { ...SCENES.ready().advice, directionPrompt: "card-button" } }),
        ],
        [null, null],
        "方向有结果（过期或有效）：方向卡上没有文字按钮，由卡角的重测图标负责",
    );
}
run.eq(core.directionSlot(SCENES.maybeTooFar()), null, "主按钮放法：方向卡上不放小按钮");
run.eq(core.directionSlot({ ...SCENES.veryBoomy(), micType: "headset" }), null, "耳机麦：没有方向卡，也就没有小按钮");

// ---- ② 单项重测：卡角的图标与详情里的按钮重测哪几步 ----
{
    const withDir = (snap) => {
        const o = structuredClone(snap);
        o.results.direction = withResult("direction", {});
        o.steps.direction.status = "done";
        return o;
    };
    const plan = (s) => Object.fromEntries(core.CARD_ORDER.map((id) => [id, core.cardRetest(id, s)]));
    const all = plan(withDir(SCENES.ready()));
    run.eq(
        core.CARD_ORDER.map((id) => [id, all[id].steps, all[id].key, all[id].prep]),
        [
            ["dir", ["direction"], "flow.btn.retest.dir", true],
            ["level", ["gain"], "flow.btn.retest.gain", false],
            ["noise", ["quiet"], "flow.btn.retest.quiet", false],
            ["hum", ["quiet"], "flow.btn.retest.quiet", false],
            ["room", ["room"], "flow.btn.retest.room", false],
            ["dr", ["position"], "flow.btn.retest.pos", false],
            ["plosive", ["position"], "flow.btn.retest.pos", false],
            ["sib", ["position"], "flow.btn.retest.pos", false],
            ["mouth", ["position"], "flow.btn.retest.pos", false],
        ],
        "每张卡重测产出它的整步：位置四张卡都是重测位置，底噪与电流声是重测底噪，方向先开准备页",
    );
    run.eq(
        core.CARD_ORDER.map((id) => all[id].step),
        core.CARD_ORDER.map((id) => core.STEP_OF[id]),
        "重测的步骤就是产出这张卡的步骤",
    );
    // 底噪的信噪比要用增益步留下的说话电平：增益过期（原生已清掉旧的）或没有时，先带上增益
    const staleGain = plan(SCENES.staleGain());
    run.eq(
        [staleGain.noise.steps, staleGain.hum.steps, staleGain.level.steps, staleGain.sib.steps],
        [["gain", "quiet"], ["gain", "quiet"], ["gain"], ["position"]],
        "增益过期：底噪与电流声先重测增益再重测底噪，别的卡不受影响",
    );
    run.eq(
        [staleGain.noise.key, staleGain.hum.key, staleGain.level.key],
        ["flow.btn.retest.gainQuiet", "flow.btn.retest.gainQuiet", "flow.btn.retest.gain"],
        "要先补测增益时按钮如实写两步：先开始的是要出声的增益步，不能只写“重测底噪”",
    );
    const noGain = measured();
    delete noGain.results.gain;
    run.eq(
        [
            core.cardRetest("noise", noGain).steps,
            core.cardRetest("hum", noGain).steps,
            core.cardRetest("noise", noGain).key,
            core.cardRetest("level", noGain),
        ],
        [["gain", "quiet"], ["gain", "quiet"], "flow.btn.retest.gainQuiet", null],
        "增益没有结果：底噪与电流声先测增益；增益卡没测过，没有重测",
    );
    const lowGain = withSection(SCENES.ready(), "gain", { reliability: "retest", retestReason: "too-short" });
    run.eq(
        [core.cardRetest("noise", lowGain).steps, core.cardRetest("noise", lowGain).key],
        [["quiet"], "flow.btn.retest.quiet"],
        "增益只是要再测（没过期）：说话电平还在，只重测底噪，按钮写“重测底噪”",
    );
    // 没测过的卡没有重测（详情里是“去测”）
    const noRoom = measured();
    delete noRoom.results.reverb;
    run.eq(
        [core.cardRetest("room", noRoom), core.cardRetest("dir", SCENES.ready())],
        [null, null],
        "没测过的卡（房间没测、方向没测）没有重测",
    );
    const staleDir = staled(withDir(SCENES.ready()), "position");
    run.eq(
        [core.cardRetest("dir", staleDir).key, core.cardRetest("dir", staleDir).prep],
        ["flow.btn.retest.dir", true],
        "方向过期：仍是“重测方向”，先开准备页",
    );
    // 按钮名：词条里如实写重测的是哪一步
    const zh = flowStrings.zh;
    const en = flowStrings.en;
    run.eq(
        ["gain", "quiet", "room", "pos", "dir", "gainQuiet"].map((k) => [
            zh[`flow.btn.retest.${k}`],
            en[`flow.btn.retest.${k}`],
        ]),
        [
            ["重测增益", "Re-test gain"],
            ["重新测试底噪", "Re-test noise floor"],
            ["重测房混", "Re-test room reverb"],
            ["重测距离", "Re-test distance"],
            ["重测话筒指向", "Re-test mic direction"],
            ["重测增益和底噪", "Re-test gain and noise floor"],
        ],
        "重测按钮的名字写的是步骤",
    );
    const fill = (tpl, v) => tpl.replace(/\{(\w+)\}/g, (_, k) => v[k]);
    run.eq(
        [
            fill(reportStrings.zh["report.retest.card"], {
                action: zh["flow.btn.retest.pos"],
                name: zh["flow.card.plosive"],
            }),
            fill(reportStrings.en["report.retest.card"], {
                action: en["flow.btn.retest.pos"],
                name: en["flow.card.plosive"],
            }),
        ],
        ["重测距离（喷麦）", "Re-test distance (Plosives)"],
        "卡角图标的名字：重测哪一步，为的是哪张卡",
    );
}

// ---- ③ 九张结果卡 ----
{
    const s = SCENES.ready();
    const cards = core.cardsOf(s);
    run.eq(
        cards.map((c) => c.id),
        core.CARD_ORDER,
        "九张卡，顺序固定",
    );
    run.eq(core.cardsOf({ ...s, micType: "headset" }).length, 8, "耳机麦：八张卡，没有方向卡");
    run.eq(
        core.CARD_ORDER,
        ["dir", "level", "noise", "hum", "room", "dr", "plosive", "sib", "mouth"],
        "卡的先后跟流程一样：指向（可选）在最前，位置的四张卡排在一起",
    );
    // 指向的电平保护：削波、声音太小时没有数字，原因写在卡上，报告里读得到
    for (const [reason, why] of [
        ["clipped", "flow.cf.why.clipped"],
        ["too-quiet", "flow.cf.why.quiet"],
    ]) {
        const g = structuredClone(s);
        g.results.direction = withResult("direction", {
            kind: "uncertain",
            reliability: "retest",
            retestReason: reason,
            tone: "none",
        });
        g.steps.direction.status = "done";
        const card = core.cardsOf(g).find((c) => c.id === "dir");
        run.eq(
            [card.none, card.retest, card.why, card.nums, card.word],
            [true, true, why, [], "flow.w.unk"],
            `方向卡：${reason} 时不比，没有数字，写原因，词是“无法判断”`,
        );
    }
    const dir = cards.find((c) => c.id === "dir");
    run.eq([dir.missing, dir.tone, dir.nums], [true, "gray", []], "方向没测：灰色的“未测”卡");
    const sib = cards.find((c) => c.id === "sib");
    const mouth = cards.find((c) => c.id === "mouth");
    run.eq(
        [sib.word, sib.tone, mouth.word, mouth.tone],
        ["flow.w.v.good", "green", "flow.w.v.good", "green"],
        "齿音、口水音分三档：优秀写“优秀”，绿色",
    );
    run.eq(
        sib.nums.map((n) => [n.text, n.unit, n.label]),
        [["−6.0", "dB", { key: "flow.cd.sib.vowel", vars: { b: "6–12 kHz" } }]],
        "齿音卡只有一个数：6-12 kHz 比元音，频段取自常量；两个频段的绝对电平不上卡",
    );
    run.eq(sib.note, null, "能和元音比：齿音卡没有说明");
    run.eq(
        [mouth.note.key, mouth.note.vars],
        ["flow.cd.mouth.note", { s: "20" }],
        "口水音卡写“基于 N 秒录音”，秒数取自 analysedSeconds；不写“高通后最响一次”",
    );
    const zero = withSection(s, "click", { count: 0, perMinute: 0, loudestRelDb: 0, loudestDbfs: 0 });
    run.eq(core.cardsOf(zero).find((c) => c.id === "mouth").note.vars.s, "20", "口水音 0 次：照样写按多少秒录音算的");
    const noSecs = withSection(s, "click", { analysedSeconds: 0 });
    run.eq(core.cardsOf(noSecs).find((c) => c.id === "mouth").note, null, "说话时长为 0：不写秒数");
    const tiny = withSection(s, "click", { analysedSeconds: 0.4 });
    run.eq(core.cardsOf(tiny).find((c) => c.id === "mouth").note, null, "说话时长取整后是 0：也不写“0 秒”");
    const flat = withSection(s, "sibilance", { highBandDisabled: true, effectiveBandwidthHz: 8000 });
    const sb = core.cardsOf(flat).find((c) => c.id === "sib");
    run.eq(
        [sb.nums.map((n) => [n.text, n.unit, n.label]), sb.note],
        [
            [["−12.0", "dBFS", { key: "flow.cd.sib.level", vars: { b: "3–6 kHz" } }]],
            { key: "flow.cd.sib.bw", vars: { bw: "8" } },
        ],
        "带宽受限：没法和元音比，卡上退回 3-6 kHz 的电平并写明；带宽数取自快照",
    );
    const nv = core.cardsOf(withSection(s, "sibilance", { vowelEvents: 0 })).find((c) => c.id === "sib");
    run.eq(
        [nv.nums.map((n) => [n.text, n.unit, n.label]), nv.note],
        [
            [["−18.0", "dBFS", { key: "flow.cd.sib.level", vars: { b: "6–12 kHz" } }]],
            { key: "flow.cd.sib.novowel", vars: undefined },
        ],
        "没有带元音参考的擦音：卡上退回 6-12 kHz 的电平，写明没法和元音比",
    );
    // 三档的词按原生的 severity 写，颜色用原生给的 tone（界面不按数值自己分档）
    const graded = (id, section, patch) => core.cardsOf(withSection(s, section, patch)).find((c) => c.id === id);
    run.eq(
        [
            graded("sib", "sibilance", { severity: "moderate", tone: "amber" }),
            graded("plosive", "plosive", { severity: "heavy", tone: "red", worstRatioDb: 12 }),
            graded("mouth", "click", { severity: "heavy", tone: "red" }),
            graded("dr", "directRatio", { severity: "moderate", tone: "amber" }),
        ].map((c) => [c.word, c.tone]),
        [
            ["flow.w.v.fair", "amber"],
            ["flow.w.v.poor", "red"],
            ["flow.w.v.poor", "red"],
            ["flow.w.v.fair", "amber"],
        ],
        "D/R、喷麦、齿音、口水音：词跟着原生的 severity，颜色跟着原生的 tone",
    );
    run.eq(
        graded("plosive", "plosive", { worstRatioDb: 10.3 }).nums[0].text,
        "+10.3",
        "喷麦卡的数字是每遍字表最大的瞬态比",
    );
}

// 三档的线与较差时的提示：线取自快照的 bands；较差时提示在各自的卡上，不进“最该改”
{
    const by = (s) => Object.fromEntries(core.cardsOf(s).map((c) => [c.id, c]));
    const base = by(SCENES.ready());
    run.eq(
        [base.dr.lines, base.plosive.lines, base.plosive.tip],
        [
            { key: "flow.lines.dr", vars: { a: "+12", b: "+5" } },
            { key: "flow.lines.plosive", vars: { a: "+9", b: "+15", m: 2 } },
            null,
        ],
        "D/R 与喷麦的线取自 bands（12/5、9/15）；优秀不提示",
    );
    run.eq(
        [base.sib.lines, base.mouth.lines],
        [
            { key: "flow.lines.db", vars: { a: "−3", b: "+2" } },
            { key: "flow.lines.mouth", vars: { a: "45", b: "75" } },
        ],
        "齿音按比元音，线是 −3/+2 dB；口水音每分钟 45/75 次；都取自 bands",
    );
    // 假数据里已有口水音的线，这里显式去掉一条，测缺线的分支
    const noClickRef = { ...SCENES.ready(), bands: { ...SCENES.ready().bands, clickHeavyPerMin: null } };
    run.eq(by(noClickRef).mouth.lines, null, "口水音：线缺一条时不写线");
    const moved = { ...SCENES.ready(), bands: { ...SCENES.ready().bands, plosiveModerateAboveDb: 7.5 } };
    run.eq(by(moved).plosive.lines.vars.a, "+7.5", "线不写死在界面里：bands 变了，显示跟着变");
    const noBands = SCENES.ready();
    delete noBands.bands;
    run.eq(
        ["dr", "plosive", "sib", "mouth"].map((id) => by(noBands)[id].lines),
        [null, null, null, null],
        "旧的原生端没有 bands：不写线，也不写 undefined",
    );
    const narrow = by(SCENES.sibNarrow());
    run.eq(
        [narrow.sib.lines, narrow.sib.word, narrow.sib.tone],
        [null, "flow.w.ungraded", "none"],
        "高频项关闭：齿音没法和元音比，不分档、不写线、无色",
    );
    const noVowel = by(withSection(SCENES.ready(), "sibilance", { vowelEvents: 0, graded: false, tone: "none" }));
    run.eq([noVowel.sib.lines, noVowel.sib.word], [null, "flow.w.ungraded"], "没有元音可比：不分档，不写线");

    const over = by(SCENES.voicePoor());
    run.eq(
        [over.dr.tip, over.plosive.tip, over.sib.tip, over.mouth.tip],
        [
            { id: "dr", needsRec: false },
            { id: "pop-filter-or-back-off", needsRec: true },
            { id: "angle-soften-de-ess", needsRec: false },
            { id: "back-off-a-little", needsRec: true },
        ],
        "较差：各自的卡上有提示；喷麦、齿音、口水音的建议键取自 advice，D/R 的由界面给",
    );
    run.eq(by(SCENES.voiceMixed()).sib.tip, null, "齿音一般：不提示");
    run.eq(
        by(SCENES.voiceMixedHeadset()).plosive.tip.id + "|" + by(SCENES.voiceMixedHeadset()).mouth.tip.id,
        "pop-filter|back-off-a-little.nodist",
        "耳机麦没有推荐距离：带“退后一点”的提示只说不涉及距离的部分",
    );
    const water = { ...SCENES.voiceMixed(), advice: { ...SCENES.voiceMixed().advice, click: "drink-water" } };
    run.eq(by(water).mouth.tip, { id: "drink-water", needsRec: false }, "口水音：喝点水");
    const stale = by(staled(SCENES.voicePoor(), "position"));
    run.eq(
        [stale.dr.tip, stale.plosive.tip, stale.sib.tip, stale.mouth.tip],
        [null, null, null, null],
        "过期的结果：不提示（建议只看当前的结果）",
    );
    const retest = by(
        withSection(SCENES.voicePoor(), "plosive", { reliability: "retest", retestReason: "too-short", tone: "none" }),
    );
    run.eq([retest.plosive.tip, retest.plosive.word], [null, "flow.w.unk"], "要再测的结果：不提示，词是“无法判断”");
    const o = SCENES.voiceMixed();
    const withPrev = {
        ...o,
        previous: { plosive: withResult("plosive", { worstRatioDb: 11, severity: "moderate" }) },
    };
    run.eq(
        core.cardOf("plosive", withPrev, withPrev.previous).tip,
        null,
        "上次（previous）的卡不带建议，建议只属于当前结果",
    );
    const drPrev = {
        ...o,
        previous: { directRatio: withResult("directRatio", { drDb: 3, severity: "heavy", tone: "red" }) },
    };
    run.eq(
        [core.cardOf("dr", drPrev, drPrev.previous).tip, core.cardOf("dr", SCENES.voicePoor()).tip.id],
        [null, "dr"],
        "D/R 的提示不靠建议键：上次较差的 D/R 卡也不带提示，当前较差的才带",
    );
    run.eq(
        core.cardsOf(withPrev).find((c) => c.id === "plosive").prev,
        { a: "+11.0", b: "+17.3" },
        "喷麦：上次 → 现在，只显示数值",
    );
    const sibPrev = (patch) => ({
        ...SCENES.ready(),
        steps: { ...SCENES.ready().steps, position: { ...SCENES.ready().steps.position, runs: 2 } },
        previous: { sibilance: withResult("sibilance", patch) },
    });
    const sibCard = (st) => core.cardsOf(st).find((c) => c.id === "sib");
    run.eq(sibPrev({ highOverVowelDb: -2.5 }).previous.sibilance.vowelEvents > 0, true, "上次也能和元音比");
    run.eq(
        sibCard(sibPrev({ highOverVowelDb: -2.5, highDb: -21 })).prev,
        { a: "−2.5", b: "−6.0" },
        "齿音：上次 → 现在比卡上的主数字，比元音",
    );
    run.eq(
        sibCard(sibPrev({ highDb: -21, highBandDisabled: true, midHighDb: -15 })).prev,
        undefined,
        "齿音：两次的主数字不是同一个量（一次比元音、一次只有 3-6 kHz 的电平），不写上次 → 现在",
    );
    const bothNarrow = withSection(sibPrev({ highBandDisabled: true, midHighDb: -15 }), "sibilance", {
        highBandDisabled: true,
        effectiveBandwidthHz: 8000,
    });
    run.eq(sibCard(bothNarrow).prev, { a: "−15.0", b: "−12.0" }, "齿音：两次都只有 3-6 kHz，比 3-6 kHz 的电平");
}

// 顶部卡与位置四项：四项不占“最该改”，但有较差的卡时不写“可以开始录音了”
{
    const mixed = core.fixModel(SCENES.voiceMixed());
    run.eq(
        [mixed.tone, mixed.eyebrow, mixed.head, mixed.cta],
        [
            "amber",
            "report.fix.ok",
            { key: "report.fx.voice.h", vars: { n: 2 } },
            { key: "flow.btn.retest.pos", kind: "retest", steps: ["position"] },
        ],
        "位置有两项较差：琥珀的“现在的结论”，写几项较差，主按钮重测位置",
    );
    run.eq(
        [mixed.acts.map((a) => a.key), mixed.sec],
        [["flow.tip.s.pop-filter-or-back-off", "flow.tip.s.back-off-a-little"], null],
        "动作只有较差的卡上提示的短句（按卡的顺序）；不放“方向检查是可选的”，也没有方向按钮",
    );
    run.eq(core.directionSlot(SCENES.voiceMixed()), "go", "方向提示仍在方向卡的小按钮上");
    const one = core.fixModel(withSection(SCENES.voiceMixed(), "click", { severity: "moderate", tone: "amber" }));
    run.eq(
        [one.head, one.acts.map((a) => a.key)],
        [{ key: "report.fx.voice.h.one", vars: { n: 1 } }, ["flow.tip.s.pop-filter-or-back-off"]],
        "只有一项较差：用单数的那一句（英文 1 of … is）；一般的口水音即使带着建议键也不进动作",
    );
    const poor = core.fixModel(SCENES.voicePoor());
    run.eq(
        [poor.head.vars.n, poor.acts.map((a) => a.key)],
        [4, ["flow.tip.s.dr", "flow.tip.s.pop-filter-or-back-off", "flow.tip.s.angle-soften-de-ess"]],
        "四项都较差：头一句写 4 项，动作放前三张卡的提示，顶部卡最多三条",
    );
    const head = core.fixModel(SCENES.voiceMixedHeadset());
    run.eq(
        head.acts.map((a) => a.key),
        ["flow.tip.s.pop-filter", "flow.tip.s.back-off-a-little.nodist"],
        "耳机麦：没有方向那句，提示只说不涉及距离的部分",
    );
    const noTip = core.fixModel({ ...SCENES.voiceMixed(), advice: { ...SCENES.voiceMixed().advice, click: "none" } });
    run.eq(
        noTip.acts[1],
        { key: "report.fx.voice.see", vars: { c: { word: "flow.card.mouth" } } },
        "较差的卡没有提示（原生没给建议键）：请用户点开那张卡",
    );
    const conflictState = {
        ...SCENES.voiceMixed(),
        advice: { ...SCENES.voiceMixed().advice, directionPrompt: "action-with-button" },
    };
    const conflict = core.fixModel(conflictState);
    run.eq(
        [conflict.tone, conflict.acts.length, conflict.sec, core.directionSlot(conflictState)],
        ["amber", 2, null, "go"],
        "位置有较差且方向提示是动作加按钮：结论只列较差的卡，方向按钮放到方向卡上",
    );
    run.eq(
        core.directionSlot({
            ...SCENES.ready(),
            advice: { ...SCENES.ready().advice, directionPrompt: "action-with-button" },
        }),
        null,
        "可以开始录音时，动作加按钮仍放在顶部卡，方向卡上不重复",
    );
    const once = SCENES.plosiveOnce();
    const onceCard = core.cardOf("plosive", once);
    run.eq(
        [
            core.fixModel(once).tone,
            core.fixModel(once).head.key,
            onceCard.word,
            onceCard.tone,
            onceCard.tip,
            onceCard.count,
        ],
        [
            "green",
            "report.fx.ok.h",
            "flow.w.v.fair",
            "amber",
            null,
            { key: "flow.cd.plosive.over.h", vars: { k: 1, n: 19 } },
        ],
        "喷麦只有一下超过较差线：卡是一般、写 1/19 个字超过较差线、不提示，顶部仍可以开始录音",
    );
    const fair = core.fixModel(SCENES.voiceFair());
    run.eq(
        [fair.tone, fair.head.key, fair.acts[0].key],
        ["green", "report.fx.ok.h", "report.fx.ok.a1"],
        "四项都是一般：仍可以开始录音",
    );
    const partial = SCENES.voiceMixed();
    delete partial.results.reverb;
    partial.steps.room.status = "idle";
    const pm = core.fixModel(partial);
    run.eq(
        [pm.tone, pm.head, pm.acts.map((a) => a.key)],
        [
            "gray",
            { key: "report.fx.partvoice.h", vars: { n: 2 } },
            ["report.fx.part.a1", "flow.tip.s.pop-filter-or-back-off"],
        ],
        "还有步骤没测、已测的位置有较差：不说“已测的几项没有要改的”，接第一张较差卡的提示",
    );
    const st = core.fixModel(staled(SCENES.voicePoor(), "position"));
    run.eq([st.tone, st.head.key.startsWith("report.fx.voice")], ["gray", false], "位置过期：照过期写，不按较差写");
    const fixFirst = core.fixModel({ ...SCENES.voicePoor(), fixes: ["noise"] });
    run.eq(fixFirst.head.key.startsWith("report.fx.voice"), false, "fixes 有项：照“最该改”写，四项不抢");
    const cp = core.copyParts(SCENES.voiceMixed());
    run.eq([cp.fix.key, cp.ok], ["report.fx.voice.h", true], "复制结果：接“现在的结论”那句，不写成“最该改”");
}
{
    const s = staled(SCENES.ready(), "gain");
    const by = Object.fromEntries(core.cardsOf(s).map((c) => [c.id, c.stale]));
    run.eq(
        [by.level, by.noise, by.hum, by.sib, by.room, by.dr],
        [true, true, true, true, false, false],
        "调增益：增益、底噪、电流声、齿音过期，房间和 D/R 仍有效",
    );
}
{
    const s = SCENES.ready();
    const prevGain = withResult("gain", { truePeakDbfsL: -8.4, truePeakDbfsR: -8.4 });
    const now = withSection(s, "gain", { truePeakDbfsL: -6.8, truePeakDbfsR: -6.8 });
    const withPrev = { ...now, previous: { gain: prevGain } };
    run.eq(
        core.cardsOf(withPrev).find((c) => c.id === "level").prev,
        { a: "−8.4", b: "−6.8" },
        "上次 → 现在：用同一套卡构造，数字格式一致",
    );
    run.eq(core.cardsOf(withPrev).find((c) => c.id === "noise").prev, undefined, "没有上次的卡不写");
    const retest = withSection(withPrev, "gain", { reliability: "retest", retestReason: "too-short", tone: "none" });
    run.eq(core.cardsOf(retest).find((c) => c.id === "level").prev, undefined, "要再测的卡没有结论，不写上次 → 现在");
}

// ---- ④ 距离卡 ----
{
    const m = (name) => core.distanceModel(SCENES[name]());
    const first = m("maybeTooFar");
    run.eq(
        [first.st, first.kind, first.hint, first.ghost, first.pos, first.signs.length],
        ["fresh", "maybe-too-far", true, null, null, 3],
        "第一次：有“可能离远了”的弱提示，三项读数占位，标尺上没有标记",
    );
    const near = m("closer");
    run.eq(
        [near.kind, near.hint, near.ghost, near.read.key, near.read.vars.n],
        ["closer", false, 0.5, "flow.pr.e.closer", 2],
        "重测后更近：上次的位置是中间的虚影，句子写几项指向更近",
    );
    run.check(near.pos < near.ghost && m("farther").pos > m("farther").ghost, "更近的标记在虚影左边，更远的在右边");
    run.check(m("farther").pos - 0.5 > 0.5 - near.pos, "指向更远的项数越多，离虚影越远（3 项比 2 项远）");
    run.eq([m("noChange").pos, m("noChange").ghost], [0.5, 0.5], "没有明显变化：标记和虚影重合");
    run.eq(
        [m("conflicting").kind, m("conflicting").ghost, m("conflicting").pos],
        ["conflicting", 0.5, null],
        "几项指向不同方向：只有虚影，不画现在的标记",
    );
    run.eq(
        near.signs.map((x) => [x.key, x.sign, x.delta]),
        [
            ["dr", "closer", "+4.1"],
            ["plosive", "closer", "+7.5"],
            ["sib", "gain-changed", null],
        ],
        "三项读数各写自己的变化：D/R、喷麦、齿音；比得出来的带“现在减上次”，调过增益的齿音不比、不带数",
    );
    run.eq(
        near.signs.map((x) => x.label),
        ["report.ev.dr", "report.ev.plosive", "report.ev.sib"],
        "三项的全名（悬停与读屏）：喷麦写“最显著的样本”，齿音写 6-12 kHz 电平（为什么比电平写在齿音详情里）",
    );
    run.eq(
        near.signs.map((x) => x.name),
        ["report.ev.dr", "report.ev.s.plosive", "report.ev.s.sib"],
        "三项在胶囊上写短名：D/R、喷麦、齿音",
    );
    // 卡顶的结论：方向、结论词、补充
    const verdict = (x) => [x.verdict.dir, x.verdict.key, x.verdict.sub && x.verdict.sub.key];
    run.eq(
        ["closer", "farther", "noChange", "conflicting"].map((s) => verdict(m(s))),
        [
            ["near", "report.dist.v.closer", "report.dist.s.closer"],
            ["far", "report.dist.v.farther", "report.dist.s.farther"],
            ["same", "report.dist.v.no-change", "report.dist.s.no-change"],
            ["mixed", "report.dist.v.conflicting", "report.dist.s.conflicting"],
        ],
        "比过：更近、更远、一致、方向不一致各有方向与结论词",
    );
    run.eq([near.verdict.sub.vars.n, m("farther").verdict.sub.vars.n], [2, 3], "更近、更远的补充写几项指向它");
    run.eq(
        ["distanceGainChanged", "distanceRoomChanged"].map((s) => verdict(m(s))),
        [
            ["na", "report.dist.v.na", "report.dist.s.gain-changed"],
            ["na", "report.dist.v.na", "report.dist.s.room-changed"],
        ],
        "增益调过或换过房间：无法比较，补充写原因",
    );
    run.eq(
        ["ready", "maybeTooFar", "lowDistance", "stalePosition"].map((s) => verdict(m(s))),
        Array.from({ length: 4 }, () => ["none", "report.dist.v.pending", "report.dist.s.pending"]),
        "第一次、可能离远了、要再测、过期：未比较，提示调整位置后重测",
    );
    run.eq(verdict(m("noDistance")), ["none", "flow.w.untested", null], "位置还没测：未测试，不加补充");
    const midNow = core.distanceModel(withSection(SCENES.closer(), "sibilance", { highBandDisabled: true }));
    const midPrev = core.distanceModel({
        ...SCENES.closer(),
        previous: { sibilance: withResult("sibilance", { highBandDisabled: true }) },
    });
    run.eq(
        [midNow.signs[2].label, midPrev.signs[2].label],
        ["report.ev.sib.mid", "report.ev.sib.mid"],
        "这次或上次关了高频项：齿音一行写 3-6 kHz 电平",
    );
    const noDelta = core.distanceModel(
        withSection(SCENES.closer(), "distance", { drDeltaDb: Number.NaN, plosiveDeltaDb: undefined }),
    );
    run.eq(
        noDelta.signs.map((x) => [x.sign, x.delta]),
        [
            ["closer", null],
            ["closer", null],
            ["gain-changed", null],
        ],
        "原生说更近却缺差值（NaN 或没有）：只写文字，不写 NaN",
    );
    run.eq(
        m("farther").signs.map((x) => x.delta),
        ["−3.6", "−8.2", "−6.0"],
        "挪远：差值带负号（U+2212）",
    );
    run.eq(
        [m("ready").signs.length, m("ready").kind, m("ready").hint],
        [3, "unknown", false],
        "没比过：三项读数占位，没有弱提示",
    );
    const noEv = core.distanceModel(withSection(SCENES.closer(), "distance", { closeEvidence: 0 }));
    run.eq(
        [noEv.kind, noEv.read.key, noEv.pos],
        ["unknown", "flow.pr.e.unknown", null],
        "更近但项数不到 1：按还不够判断写，不画标记",
    );
    run.eq(core.distanceModel(staled(SCENES.closer(), "position")).st, "stale", "位置过期：灰");
    run.eq(core.distanceModel(staled(SCENES.closer(), "position")).pos, null, "位置过期：不画标记");
    const retest = core.distanceModel(
        withSection(SCENES.closer(), "distance", { reliability: "retest", retestReason: "ambiguous" }),
    );
    run.eq(
        [retest.st, retest.pos, retest.signs.map((x) => [x.sign, x.delta])],
        ["low", null, Array.from({ length: 3 }, () => ["not-compared", null])],
        "原生要再测：灰，没有标记，三项读数都是占位",
    );
    const none = core.distanceModel(buildSnapshot());
    run.eq(
        [none.st, none.read, none.verdict.key],
        ["none", null, "flow.w.untested"],
        "没测位置：结论写“未测试”，没有对比的句子",
    );
    const old = core.distanceModel(withSection(SCENES.closer(), "distance", { kind: "too-close" }));
    run.eq([old.kind, old.pos], ["unknown", null], "旧的原生端的 too-close：不认识，按还不够判断写");
    run.eq(JSON.stringify(core.distanceModel(SCENES.closer())).match(/厘米/), null, "距离卡的标尺与读数不写距离数值");
    run.eq([m("closer").rec.vars.a, m("voiceMixedHeadset").rec], ["15", null], "推荐距离取自快照；耳机麦没有");
    // 房间读数要再测：原生的 band 仍可能写着 normal，卡上不写档位也不写数
    const room = core.cardsOf(SCENES.lowConfidence()).find((c) => c.id === "room");
    run.eq(
        [room.word, room.nums.length, room.retest, room.tone],
        ["flow.w.unk", 0, true, "gray"],
        "房间读数要再测：卡上不写档位，也不写 T20",
    );
}

// ---- ⑤ 复制结果、方向确认、常量 ----
{
    // 复制出去的那一行：数字之后的句号由拼接模板给，后面接“优先调整项：…。”或“现在的结论。”，三种语言都要读得通
    const { installDicts } = await at("web/shared/i18n.js");
    const { makeT } = await at("web/shared/dom.js");
    installDicts(reportStrings, flowStrings);
    const line = (scene, lang) => copyText(scene, makeT(lang));
    run.check(
        ["zh", "en", "fr"].every((lang) => {
            const text = line(SCENES.voiceMixed(), lang);
            return typeof text === "string" && !/[{}<>]|\[object/.test(text) && text.includes("dB");
        }),
        "复制的报告只含填完的纯文本",
    );
    run.check(
        /dB。优先调整项：.+。$/.test(line(SCENES.veryBoomy(), "zh")),
        "复制一行（中文，有要改的）：数字后一个句号，再接“优先调整项：…。”",
    );
    run.check(
        /dB。可以开始录音了。$/.test(line(SCENES.ready(), "zh")),
        "复制一行（中文，都好）：数字后一个句号，再接结论",
    );
    run.check(/dB\. Adjust first: .+\.$/.test(line(SCENES.veryBoomy(), "en")), "复制一行（英文，有要改的）");
    run.check(/dB\. À ajuster en priorité\. .+\.$/.test(line(SCENES.veryBoomy(), "fr")), "复制一行（法语，有要改的）");
    run.check(
        !/。。|\.\./.test(["zh", "en", "fr"].map((l) => line(SCENES.veryBoomy(), l)).join("\n")),
        "复制一行里没有叠在一起的句号",
    );
    const quiet = (scene) => withSection(scene, "gain", { band: "quiet", tone: "amber" });
    const green = quiet(SCENES.ready());
    const gray = quiet(SCENES.lowConfidence());
    const empty = withSection(withSection(buildSnapshot(), "gain", { band: "quiet", reliability: "retest" }), "noise", {
        reliability: "retest",
    });
    const noSignal = { ...buildSnapshot(), fixes: ["no-signal"] };
    for (const [lang, greenText, grayText, emptyText, noSignalText, head] of [
        [
            "zh",
            "Miciri：增益 −8.4 dBTP，底噪（信噪比）47.6 dB(A)，房混 T20 0.38 s，D/R +14.2 dB。可以开始录音了。" +
                "这次增益偏低，底噪结果存疑。请调好增益后重测底噪。",
            "Miciri：增益 −8.4 dBTP，D/R +13.8 dB。这次增益偏低，底噪结果存疑。请调好增益后重测底噪。",
            "Miciri：这次增益偏低，底噪结果存疑。请调好增益后重测底噪。",
            "Miciri：优先调整项：没有收到音频：先检查话筒和输入。",
            "Miciri：",
        ],
        [
            "en",
            "Miciri: gain −8.4 dBTP, noise floor (SNR) 47.6 dB(A), room reverb T20 0.38 s, D/R +14.2 dB. " +
                "You are ready to record. The gain was low this time, so the noise-floor result is uncertain. " +
                "Adjust the gain, then re-test the noise floor.",
            "Miciri: gain −8.4 dBTP, D/R +13.8 dB. The gain was low this time, so the noise-floor result is uncertain. " +
                "Adjust the gain, then re-test the noise floor.",
            "Miciri: The gain was low this time, so the noise-floor result is uncertain. " +
                "Adjust the gain, then re-test the noise floor.",
            "Miciri: Adjust first: No audio is arriving: check the mic and the input first.",
            "Miciri: ",
        ],
        [
            "fr",
            "Miciri : gain −8.4 dBTP, bruit de fond (RSB) 47.6 dB(A), réverbération T20 0.38 s, D/R +14.2 dB. " +
                "Vous pouvez enregistrer. Le gain était bas cette fois, donc le résultat du bruit de fond est incertain. " +
                "Réglez le gain, puis retestez le bruit de fond.",
            "Miciri : gain −8.4 dBTP, D/R +13.8 dB. Le gain était bas cette fois, " +
                "donc le résultat du bruit de fond est incertain. Réglez le gain, puis retestez le bruit de fond.",
            "Miciri : Le gain était bas cette fois, donc le résultat du bruit de fond est incertain. " +
                "Réglez le gain, puis retestez le bruit de fond.",
            "Miciri : À ajuster en priorité. Aucun audio n’arrive : vérifiez d’abord le micro et l’entrée.",
            "Miciri : ",
        ],
    ]) {
        run.eq(line(green, lang), greenText, `${lang}：复制数字、绿色结论及警告`);
        run.eq(line(gray, lang), grayText, `${lang}：复制数字及灰卡警告`);
        run.eq(line(empty, lang), emptyText, `${lang}：没有可复制的数字时，前缀直接接警告`);
        run.eq(line(noSignal, lang), noSignalText, `${lang}：没有数字和警告时，前缀直接接优先调整项`);
        run.eq(line(buildSnapshot(), lang), head, `${lang}：没有数字、结论或警告时只复制前缀`);
        // 增益没过关：数字后面写明哪几项存疑，和报告顶部、结果页同一句
        const items = ["flow.doubt.i.quiet", "flow.doubt.i.room", "flow.doubt.i.dr"].map((k) => makeT(lang)(k));
        for (const [scene, key, from = 0] of [
            ["doubtHigh", "flow.doubt.bad"],
            ["doubtUntested", "flow.doubt.untested"],
            ["doubtStale", "flow.doubt.stale", 1], // 底噪也过期了，不在存疑的几项里
            ["doubtBefore", "flow.doubt.before"],
        ]) {
            const text = line(SCENES[scene](), lang);
            const [start, end] = flowStrings[lang][key].split("{items}");
            const list = items.slice(from).join(makeT(lang)("flow.list.sep"));
            // 复制出去的文字把法语的不换行空格换成普通空格
            const plain = (v) => v.replace(/[\u00a0\u202f]/g, " ");
            run.check(
                plain(text).endsWith(plain(start + list + end)),
                `${lang} ${scene}：复制的文字写明哪几项存疑：${text}`,
            );
        }
    }
}
{
    const c = core.copyParts(SCENES.ready());
    run.eq(
        c.parts.map((p) => p.key),
        ["report.cp.level", "report.cp.snr", "report.cp.t20", "report.cp.dr"],
        "复制结果：有结论的卡各一小段",
    );
    run.check(c.fix && c.fix.key === "report.fx.ok.h" && c.ok, "绿色时接“现在的结论”那句，不写成“最该改”");
    const st = core.copyParts(SCENES.staleGain());
    run.eq(
        [st.parts.map((p) => p.key), st.fix],
        [["report.cp.t20", "report.cp.dr"], null],
        "过期的不写，灰色的不接那句",
    );
}
{
    const live = (o) => ({ ...buildSnapshot(), live: { ...buildSnapshot().live, ...o } });
    run.eq(
        flow.confirmPair(live({ round: 2, rounds: 2, directionIndex: 2 })),
        { a: 1, b: 3 },
        "确认第二遍：点出方向 1 与方向 3（更响的那个）",
    );
    run.eq(
        flow.confirmPair(live({ round: 1, rounds: 2, directionIndex: 0 })).b,
        null,
        "还不知道更响的是哪个：用通用文案",
    );
    const keys = Object.keys(flowStrings.zh).filter((k) => /^flow\.rm\.dir\.(cf|at|back|redo)/.test(k));
    run.check(keys.length >= 6, "确认、回到上一个与重测的词条在");
    for (const k of keys)
        run.check(!/180|270|90/.test(flowStrings.zh[k] + flowStrings.en[k]), `${k}：方向确认文案不写角度`);
}
// 方向确认：标题写现在是第几遍、要哪一面朝你，两个点是第几遍，念的字和四个方向一样
{
    const s = buildSnapshot();
    s.steps.direction.status = "running";
    s.live = {
        ...s.live,
        phase: "confirm",
        round: 2,
        rounds: 2,
        directionIndex: 2,
        phaseDurationSec: 3,
        waiting: true,
    };
    const m = flow.remoteModel(s);
    const front = { word: "flow.dir.front" };
    const back = { word: "flow.dir.back" };
    run.eq(
        [m.cmd, m.words, m.dots, m.aux],
        [
            { key: "flow.rm.dir.cf.2", vars: { d: back, sec: 3 } },
            "flow.rm.dir.words",
            { total: 2, on: 1, cur: 2 },
            { key: "flow.rm.dir.cf.n", vars: { n: 2, total: 2 } },
        ],
        "确认第 2 遍待开始：转到背面朝你，第 2 个点",
    );
    s.live = { ...s.live, round: 1, directionIndex: 0 };
    run.eq(
        [flow.remoteModel(s).cmd, flow.remoteModel(s).dots],
        [
            { key: "flow.rm.dir.cf.1", vars: { d: front, sec: 3 } },
            { total: 2, on: 0, cur: 1 },
        ],
        "确认第 1 遍待开始：让正面朝你，第 1 个点",
    );
    s.live = { ...s.live, round: 2, directionIndex: -1 };
    run.eq(flow.remoteModel(s).cmd.key, "flow.rm.dir.cf.2.gen", "不知道哪个方向更响时第 2 遍用通用文案");
    // 手动开始时正在念的一段带着还差什么（need）；自动推进没有它，那时仍写转动的说法
    s.live = { ...s.live, round: 2, directionIndex: 2, waiting: false, phaseElapsedSec: 1, need: "voice-seconds" };
    run.eq(
        flow.remoteModel(s).cmd,
        { key: "flow.rm.dir.at", vars: { d: back, sec: 3 } },
        "确认念的时候只说哪一面朝你、念几秒",
    );
}
// 连接步在跑时同样进入整窗大字朗读视图
{
    const s = buildSnapshot();
    s.steps.connect.status = "running";
    const m = flow.remoteModel(s);
    run.check(
        m && m.step === "connect" && m.cmd.key === "flow.rm.connect.cmd" && m.words === "flow.cn.sentence",
        "连接步在跑时整窗换成大字朗读视图",
    );
}
// 频率与雷达环刻度不写死在词条里
for (const k of ["flow.cd.sib.bw", "flow.cd.sib.vowel", "flow.cd.sib.level", "flow.cd.mouth.note", "flow.dir.ring"]) {
    run.check(
        !/\d+(\.\d+)? ?(kHz|Hz)/.test(flowStrings.zh[k] + flowStrings.en[k]) && /\{\w+\}/.test(flowStrings.zh[k]),
        `${k}：频率和刻度用占位符，不写死数字`,
    );
}
run.check(!/−12|-12/.test(flowStrings.zh["flow.dir.ring"] + flowStrings.en["flow.dir.ring"]), "雷达环刻度文字取自常量");
// 话筒类型“跳过”和“不确定”是同一个选项，映射到 unknown
{
    const mics = Object.keys(flowMeter.zh).filter((k) => /^meter\.mic\./.test(k));
    run.eq(mics.length, 5, "话筒类型菜单只有五项：没有单独的“跳过”");
    run.check(
        flowMeter.zh["meter.mic.unknown"].includes("不确定") && flowMeter.zh["meter.mic.unknown"].includes("跳过"),
        "“不确定（可跳过）”是同一项，对应 unknown",
    );
}
run.eq(
    flow.SIB_BANDS_HZ,
    [thresholds.sibilance.mid_high_band_hz.value, thresholds.sibilance.high_band_hz.value],
    "齿音频段常量与 thresholds.json 同值",
);
run.eq(flow.CLICK_HIGHPASS_HZ, thresholds.click.highpass_hz.value, "口水音高通频率常量与 thresholds.json 同值");
run.eq(
    flow.DR_MIN_CLEAN_CLAPS,
    thresholds.direct_ratio.min_clean_claps.value,
    "D/R 判拍手太少的线（常量）与 thresholds.json 同值",
);

// ---- ⑥ 缺 bands、设备降噪作废 ----
{
    const s = measured();
    const noBands = { ...s, bands: undefined };
    for (const id of ["gain", "quiet", "room", "position"]) {
        const m = flow.resultModel(noBands, id);
        run.check(m !== null && m.cards.length > 0, `缺 bands：${id} 的结果页照常画读数，不退回准备页`);
        if (m) run.eq(m.viz === null || m.viz.kind !== "bands", true, `缺 bands：${id} 没有区间条`);
    }
    run.eq(
        flow.resultModel(noBands, "gain").expl.key,
        "flow.rs.nobands",
        "缺 bands：说明里写明只显示读数，不出现 undefined",
    );
    const gated = withSection(s, "reverb", { gated: true, reliability: "retest", retestReason: "none", tone: "none" });
    run.eq(core.cardOf("room", gated).why, "flow.cf.why.device", "降噪或噪声门作废且没给原因：写设备原因");
    const few = withSection(s, "reverb", { tMidSec: null, retestReason: "none" });
    run.eq(core.cardOf("room", few).why, "flow.cf.why.fewclaps", "有效拍手不够：写拍手原因");
    // D/R 拍手太少：原因里的“不到几次”是判拍手太少的那条线，不是轻拍凑够就自己往下走的下数（tapsNeeded）
    const drFew = SCENES.drFewClaps();
    const need = thresholds.direct_ratio.min_clean_claps.value;
    const drCard = core.cardOf("dr", drFew);
    run.eq(
        [drCard.retest, drCard.why, drCard.need],
        [true, "flow.cf.why.fewclaps", need],
        "D/R 拍手太少（报告）：要再测，写拍手原因，需要几次取 direct_ratio.min_clean_claps",
    );
    const drRes = flow.resultModel(drFew, "position").cards.find((c) => c.id === "dr");
    run.eq(
        [drRes.why, drRes.need],
        ["flow.cf.why.fewclaps", need],
        "D/R 拍手太少（距离步结果页）：需要几次同样取 direct_ratio.min_clean_claps",
    );
    run.check(
        Number.isFinite(drFew.live.tapsNeeded) && drFew.live.tapsNeeded !== need,
        "前提：夹具里自动收尾的下数（tapsNeeded）和判拍手太少的线不同，取错了能分出来",
    );
    run.eq(
        flow.prepModel({ ...s, steps: { ...s.steps, gain: { ...s.steps.gain, durationSec: 0 } } }, "gain").sec,
        0,
        "计划时长为 0：准备页模型给 0（界面不写“约 0 秒”）",
    );
}

// ---- ⑥b 评审补的：缺字段不写 NaN；方向动作占第 3 条；缺电流声的卡随噪声过期 ----
{
    const low = { ...withSection(measured(), "gain", { band: "quiet", tone: "amber" }), fixes: ["gain"] };
    const n = (st) => core.fixModel(st).acts[0].vars;
    run.check(Number.isFinite((n(low) || {}).n), "增益偏低、数据齐：动作里有 dB 数");
    const right = (st) => ({
        ...st,
        device: { ...st.device, layout: "stereo" },
        connect: { ...st.connect, analysedChannel: "right" },
    });
    const nan = right(withSection(low, "gain", { truePeakDbfsR: Number.NaN }));
    run.eq(
        core.fixModel(nan).acts.map((a) => a.key),
        ["flow.gr.retest"],
        "右声道峰值不是有限数：不写数字，只留重测一条",
    );
    const noConn = { ...right(low) };
    delete noConn.connect;
    run.check(Number.isFinite((n(noConn) || {}).n), "快照缺 connect：不抛错，按左声道算");
    const noBands = { ...low };
    delete noBands.bands;
    run.eq(core.fixModel(noBands).acts.length, 1, "缺 bands：不写数字");
}
// ---- 调整格的确认框：这次动作让哪几步过期；增益偏低时底噪卡的说明 ----
{
    const ready = SCENES.ready();
    run.eq(
        ["gain", "position", "room"].map((k) => core.changeSteps(k, ready)),
        [
            ["gain", "quiet"],
            ["gain", "quiet", "position"],
            ["gain", "quiet", "room", "position"],
        ],
        "调了增益过期增益与底噪；挪了位置多一个位置；换了房间再多房混（按步骤先后）",
    );
    run.eq(core.changeSteps("elsewhere", ready), [], "不认识的动作：没有要重测的步骤");
    const noRoom = measured();
    delete noRoom.results.reverb;
    run.eq(
        core.changeSteps("room", noRoom),
        ["gain", "quiet", "position"],
        "没测过房混：换了房间时只列有结果的几步（没结果的没有什么可过期）",
    );
    run.eq(
        core.changeSteps("gain", { ...ready, results: {} }),
        [],
        "一步都没测过：列表为空（确认框写“还没有需要重测的结果”）",
    );
    // 过期标记不影响列表：回执先到、快照后到，或者反过来，答案一样
    run.eq(
        core.changeSteps("gain", staled(ready, "gain")),
        core.changeSteps("gain", ready),
        "已经标了过期的结果仍在列表里：列表只看有没有结果，不看过期标记",
    );
    // 增益偏低：底噪卡带一句说明，重测按钮写“重测增益和底噪”，把增益也带上
    const low = withSection(measured(), "gain", { band: "quiet", tone: "amber" });
    const noiseCard = (st) => core.cardOf("noise", st);
    const original = noiseCard(measured());
    run.eq(
        noiseCard(low),
        { ...original, word: "flow.w.doubt", tone: "gray", doubt: true, note: { key: "report.cd.noise.low" } },
        "增益偏低：底噪卡灰色存疑，带存疑标记（卡底的可信度也写存疑），保留数字",
    );
    run.eq(original.doubt, undefined, "增益合适：底噪卡没有存疑标记，卡底仍写可信");
    run.eq(core.cardOf("noise", low, { ...low.results }), original, "上次的卡仍显示原生结论，不带存疑标记");
    run.eq(noiseCard(withSection(low, "noise", { stale: true })), { ...original, stale: true }, "底噪过期时不写存疑");
    const priority = { ...SCENES.maybeTooFar(), fixes: ["noise", "gain"] };
    const quiet = withSection(priority, "gain", { band: "quiet", tone: "amber" });
    run.eq(
        [noiseCard(quiet).tone, core.fixModel(quiet)],
        ["gray", { ...core.fixModel(priority), warn: { key: "report.fx.lowgain", vars: undefined } }],
        "原生把底噪排第一时，存疑不改变首项、建议、颜色或主按钮",
    );
    run.eq(
        [noiseCard(low).note && noiseCard(low).note.key, noiseCard(ready).note, core.cardOf("hum", low).note],
        ["report.cd.noise.low", null, core.cardOf("hum", measured()).note],
        "增益偏低：只有底噪卡带这句（卡片高度固定，用短一些的说法），电流声卡照旧（不带增益的话），增益合适时底噪卡也没有",
    );
    run.eq(
        [core.cardRetest("noise", low).steps, core.cardRetest("noise", low).key],
        [["gain", "quiet"], "flow.btn.retest.gainQuiet"],
        "增益偏低：底噪卡的重测先测增益再测底噪",
    );
    run.eq(
        [core.cardRetest("hum", low).steps, core.cardRetest("hum", low).key],
        [["quiet"], "flow.btn.retest.quiet"],
        "增益偏低：电流声卡的重测不动（电流声与增益无关）",
    );
    const lowStale = staled(low, "gain");
    run.eq(
        noiseCard(withSection(low, "gain", { stale: true })),
        { ...original, word: "flow.w.doubt", tone: "gray", doubt: true },
        "增益过期而底噪没过期：写存疑，但不说增益偏低（那是上次的读数）",
    );
    run.eq(noiseCard(lowStale).note, null, "增益已过期：底噪卡不再写“增益偏低”（过期的卡写已过期）");
    const tooQuiet = withSection(measured(), "gain", { band: "too-quiet", tone: "red" });
    run.eq(noiseCard(tooQuiet).word, "flow.w.doubt", "增益过低也显示存疑");
    run.eq(
        noiseCard(tooQuiet).note && noiseCard(tooQuiet).note.key,
        "report.cd.noise.toolow",
        "增益过低：同样带说明，写的是过低",
    );
    for (const patch of [
        { band: "too-loud", tone: "red" },
        { band: "too-loud", tone: "red", digitalClip: true },
        { band: "quiet", tone: "amber", maybeFlatTop: true },
    ])
        run.eq(
            [noiseCard(withSection(measured(), "gain", patch))].map((c) => [c.word, c.note]),
            [["flow.w.doubt", null]],
            `增益 ${JSON.stringify(patch)}：底噪卡写存疑，不说增益偏低`,
        );
}
// 增益排在“最该改”时，标题里的档位词就是增益卡上的那个词，四个档位各是各的
{
    const { makeT } = await at("web/shared/dom.js");
    for (const [band, tone, key] of [
        ["too-quiet", "red", "report.fx.gain.toolow.h"],
        ["quiet", "amber", "report.fx.gain.low.h"],
        ["loud", "amber", "report.fx.gain.high.h"],
        ["too-loud", "red", "report.fx.gain.toohigh.h"],
    ]) {
        const s = { ...withSection(SCENES.ready(), "gain", { band, tone }), fixes: ["gain"] };
        run.eq(headKey(s), key, `增益 ${band}：报告标题`);
        for (const lang of ["zh", "en", "fr"]) {
            const t = makeT(lang);
            const word = t(core.cardOf("level", s).word).toLowerCase();
            run.check(t(key).toLowerCase().includes(word), `${lang} ${band}：标题“${t(key)}”里有增益卡的词“${word}”`);
        }
    }
}
{
    const quiet = (s) => withSection(s, "gain", { band: "quiet", tone: "amber" });
    const ready = SCENES.ready();
    const low = quiet(ready);
    const warnKey = "report.fx.lowgain";
    const m = core.fixModel(low);
    run.eq(
        [m.tone, m.head.key, m.warn?.key, m.acts[0].key],
        ["green", "report.fx.ok.h", warnKey, "report.fx.ok.a1.low"],
        "四步测完、增益偏低：保留绿色结论，警告底噪存疑，建议只提房混和距离",
    );
    const normal = core.fixModel(ready);
    run.eq([normal.warn, normal.acts[0].key], [null, "report.fx.ok.a1"], "增益正常：沿用原来的建议，无警告");
    run.eq(core.fixModel(withSection(low, "noise", { stale: true })).warn, null, "底噪过期：无警告");
    run.eq(
        core.fixModel(withSection(low, "gain", { stale: true })).warn.key,
        "flow.doubt.stale",
        "增益过期：警告换成增益结果已过期，不再说增益偏低",
    );
    const noNoise = quiet(SCENES.ready());
    delete noNoise.results.noise;
    run.eq(core.fixModel(noNoise).warn, null, "没有底噪结果：无警告");
    for (const item of ["no-signal", "digital-clip", "gain", "noise"]) {
        const state = { ...low, fixes: [item], advice: SCENES.conflicting().advice };
        const fix = core.fixModel(state);
        run.eq(
            [fix.warn, fix.acts.at(-1)?.dir, fix.sec?.to, core.directionSlot(state)],
            [null, true, "direction", null],
            `${item} 已在说输入或增益：无警告，方向建议和次按钮仍在顶部卡`,
        );
        if (item === "noise") run.eq(fix.head.key, "report.fx.noisequiet.h", "底噪的增益偏低分支仍提示调高输入音量");
    }
    const roomState = quiet(SCENES.room1Dir());
    const room = core.fixModel(roomState);
    run.eq(
        [room.head.key, room.warn?.key, room.acts.map((a) => a.key)],
        ["report.fx.room1.h", warnKey, ["flow.rr.a1", "report.fx.closer"]],
        "房混优先：显示警告，保留前两条房混建议",
    );
    const roomFallback = core.fixModel({ ...roomState, advice: { ...roomState.advice, room: "unknown" } });
    run.eq(
        [roomFallback.head.key, roomFallback.acts.map((a) => a.key), roomFallback.dirToCard],
        ["report.fx.room0.h", ["flow.rr.a2"], true],
        "房混只有一条建议时，方向提示仍移到方向卡",
    );
    const grayKey = "report.fx.low.h";
    for (const [state, key] of [
        [roomState, "report.fx.room1.h"],
        [quiet(SCENES.conflicting()), "report.fx.ok.h"],
        [{ ...quiet(SCENES.lowConfidence()), advice: roomState.advice }, grayKey],
    ]) {
        const fix = core.fixModel(state);
        run.eq(fix.head.key, key, `${key}：顶部卡走预期分支`);
        if (key !== grayKey) {
            run.eq(
                [fix.acts.some((a) => a.dir || a.key === "report.fx.ok.a2"), fix.sec],
                [false, null],
                `${key}：顶部没有方向建议和次按钮`,
            );
        }
        run.eq(
            [fix.warn?.key, fix.dirToCard, core.directionSlot(state)],
            [warnKey, true, "go"],
            `${key}：有警告时，方向提示移到方向卡`,
        );
    }
    const farState = quiet(SCENES.maybeTooFar());
    const far = core.fixModel(farState);
    run.eq(
        [far.warn?.key, far.cta, far.sec, core.directionSlot(farState)],
        [warnKey, core.fixModel(SCENES.maybeTooFar()).cta, null, null],
        "底噪偏大且要靠近时，带警告的方向主按钮仍进方向准备页",
    );
    for (const [item, key] of [
        ["hum", "report.fx.hum.h"],
        ["direction", "report.fx.dir.h"],
    ]) {
        const fix = core.fixModel({ ...low, fixes: [item] });
        run.eq([fix.head.key, fix.warn?.key], [key, warnKey], `${item} 优先：保留结论和警告`);
    }
    const poor = quiet(SCENES.voicePoor());
    const voice = core.fixModel(poor);
    run.eq(
        [voice.tone, voice.head, voice.warn?.key, voice.acts],
        [
            "amber",
            { key: "report.fx.voice.low.h", vars: { n: 4 } },
            warnKey,
            core.fixModel(SCENES.voicePoor()).acts.slice(0, 2),
        ],
        "四项距离较差：标题只提房混和距离，保留前两条建议",
    );
    const one = withSection(quiet(SCENES.voiceMixed()), "click", { severity: "moderate", tone: "amber" });
    run.eq(headKey(one), "report.fx.voice.low.h.one", "只有一项距离较差：仍用单数标题");
    const partial = quiet(SCENES.ready());
    delete partial.results.reverb;
    partial.steps.room.status = "idle";
    for (const [state, key] of [
        [partial, "report.fx.part.low.h"],
        [withSection({ ...low, fixes: ["gain"] }, "reverb", { stale: true }), "report.fx.rs3.h"],
        [quiet(SCENES.lowConfidence()), "report.fx.low.h"],
    ]) {
        const fix = core.fixModel(state);
        run.eq([fix.tone, fix.head.key, fix.warn?.key], ["gray", key, warnKey], `${key}：灰色卡也有警告`);
    }
    run.eq(core.copyParts(low).warn, m.warn, "复制结果保留顶部警告");
    const copiedPartial = core.copyParts(partial);
    run.eq([copiedPartial.fix, copiedPartial.warn], [null, m.warn], "复制灰色卡时只接警告");
}
// 增益没过关，或底噪、房混、直混比是在增益调好之前测的：三项写存疑，顶部一条说明和重测的入口
{
    const DOUBT_CARDS = ["noise", "room", "dr"];
    const ITEMS = ["flow.doubt.i.quiet", "flow.doubt.i.room", "flow.doubt.i.dr"];
    const doubtCards = (s) => core.CARD_ORDER.filter((id) => core.cardOf(id, s).word === "flow.w.doubt");
    const steps3 = ["quiet", "room", "position"];
    for (const [scene, key, tone, head, retest, sec] of [
        // [场景, 说明, 颜色, 标题, 主按钮重测哪几步（null 是去别处）, 次按钮重测哪几步]
        ["doubtUntested", "flow.doubt.untested", "gray", "report.fx.part.low.h", null, ["gain", ...steps3]],
        ["doubtStale", "flow.doubt.stale", "gray", "report.fx.rs1.h", ["gain", "quiet"], null],
        ["doubtLow", "flow.doubt.bad", "red", "report.fx.gain.toolow.h", ["gain", ...steps3], null],
        ["doubtHigh", "flow.doubt.bad", "red", "report.fx.gain.toohigh.h", ["gain", ...steps3], null],
        ["doubtClip", "flow.doubt.bad", "red", "report.fx.clip.h", ["gain", ...steps3], null],
        ["doubtFlat", "flow.doubt.bad", "gray", "report.fx.doubt.h", ["gain", ...steps3], null],
        ["doubtBefore", "flow.doubt.before", "gray", "report.fx.doubt.h", steps3, null],
    ]) {
        const s = SCENES[scene]();
        const m = core.fixModel(s);
        // 报过调增益的那一种，底噪跟着过期：写已过期，不写存疑
        const from = scene === "doubtStale" ? 1 : 0;
        run.eq(core.cardOf("noise", s).stale, from === 1, `${scene}：底噪${from ? "已过期" : "没有过期"}`);
        run.eq(
            doubtCards(s),
            DOUBT_CARDS.slice(from),
            `${scene}：底噪、房混、直混比写存疑，电流声、喷麦、齿音、口水音、指向不标`,
        );
        // 报告的卡只写“存疑”：卡顶是“存疑”，不写结论，也不带结果页才有的原因（卡底据此只写“存疑”两个字）
        for (const id of DOUBT_CARDS.slice(from)) {
            const plain = core.cardOf(id, s, { ...s.results });
            const note = id === "noise" && scene === "doubtLow" ? { note: { key: "report.cd.noise.toolow" } } : {};
            run.eq(
                core.cardOf(id, s),
                { ...plain, word: "flow.w.doubt", tone: "gray", doubt: true, ...note },
                `${scene} ${id}：报告的卡写存疑，不写结论和原因`,
            );
        }
        run.eq(
            [m.warn.key, m.warn.vars.items.words],
            [key, ITEMS.slice(from)],
            `${scene}：顶部说明写清原因和哪几项（只有这一条，不和“增益偏低”同时出现）`,
        );
        run.eq([m.tone, m.head.key], [tone, head], `${scene}：顶部的颜色和标题`);
        run.eq(
            [m.cta.kind === "retest" ? m.cta.steps : null, m.sec?.steps ?? null],
            [retest, sec],
            `${scene}：重测的入口带上增益和存疑的几步`,
        );
        run.check(m.tone !== "green", `${scene}：不下“都合格”的结论`);
        run.eq(core.copyParts(s).warn, m.warn, `${scene}：复制结果带上同一句说明`);
    }
    // 增益之后又重测合格了几次（当时那份已经不在快照里）：照样存疑，不能变成“可以录”
    run.eq(
        core.fixModel(doubtBefore(3)),
        core.fixModel(SCENES.doubtBefore()),
        "增益重测合格几次都一样：之前测的仍存疑",
    );
    // 过期的那一条：建议里写的步骤就是按钮要测的步骤，存疑里一定要重测的也在里面
    const bad = { band: "too-quiet", tone: "red" };
    const gainRedone = (from, now) => {
        const s = staled(SCENES[from](), "gain");
        s.results.gain = withResult("gain", now);
        s.steps.gain.status = "done";
        return s;
    };
    for (const [label, s, warn, steps] of [
        ["增益好的时候测的，之后调了增益", SCENES.doubtStale(), "flow.doubt.stale", ["gain", "quiet"]],
        [
            "增益过低时测的，之后调了增益",
            staled(SCENES.doubtLow(), "gain"),
            "flow.doubt.stale",
            ["gain", "quiet", "room", "position"],
        ],
        [
            "增益过低时测的，单独重测增益后仍过低",
            gainRedone("doubtLow", bad),
            "flow.doubt.bad",
            ["gain", "quiet", "room", "position"],
        ],
        ["增益好的时候测的，重测增益后过低", gainRedone("ready", bad), "flow.doubt.bad", ["gain", "quiet"]],
        [
            "增益过低时测的，单独重测增益后合格",
            gainRedone("doubtLow", {}),
            "flow.doubt.before",
            ["quiet", "room", "position"],
        ],
    ]) {
        const m = core.fixModel(s);
        run.eq([m.head.key, m.warn.key], ["report.fx.rs1.h", warn], `${label}：标题说过期，横幅说存疑`);
        run.eq(m.cta.steps, steps, `${label}：按钮要测的步骤`);
        run.eq(m.acts[0].vars.steps, m.cta.steps, `${label}：建议里写的步骤和按钮一样`);
        run.check(
            m.warn.key !== "flow.doubt.before" || core.doubtModel(s).steps.every((id) => m.cta.steps.includes(id)),
            `${label}：横幅说请重测的几项，按钮都带上`,
        );
    }
    // “可能离远了”由信噪比和 T20 推出来：这两项存疑时报告不给这条提示，也不让人先靠近
    const farAway = (s) => {
        const o = withSection(withSection(s, "noise", { band: "bad", tone: "red", snrDb: 12 }), "distance", {
            kind: "maybe-too-far",
            empiricalLimitM: 0.41,
        });
        return {
            ...o,
            fixes: [...o.fixes, "noise"],
            advice: { ...o.advice, distance: "move-closer", directionPrompt: "main-button" },
        };
    };
    const farHint = (s) => {
        const d = core.distanceModel(s);
        return [d.hint, d.kind, core.fixModel(s).head.key, core.directionSlot(s)];
    };
    run.eq(
        farHint(farAway(SCENES.ready())),
        [true, "maybe-too-far", "report.fx.far.h", null],
        "增益合适：照常提示可能离远了",
    );
    run.eq(
        farHint(farAway(withSection(SCENES.ready(), "gain", { band: "quiet", tone: "amber" }))),
        [true, "maybe-too-far", "report.fx.far.h", null],
        "增益偏低：照旧",
    );
    run.eq(
        farHint(farAway(SCENES.doubtBefore())),
        [false, "unknown", "report.fx.doubt.h", "go"],
        "底噪和房混存疑：不提示离远了；检查指向的入口本来在那条建议的主按钮上，挪到指向卡",
    );
    {
        // 只有房混存疑：底噪照旧是最该改的，但不说离远了
        const s = farAway(SCENES.doubtBefore());
        s.steps.quiet.badGain = false;
        run.eq(
            farHint(s),
            [false, "unknown", "report.fx.noise.h", "go"],
            "房混存疑、底噪可信：只说底噪偏大，不让人先靠近",
        );
    }
    run.eq(
        core.directionSlot({ ...farAway(SCENES.doubtBefore()), micType: "headset" }),
        null,
        "耳机麦没有指向卡：不放入口",
    );
    // 只有一项较差时标题是完整的一句（法语的 oneReading 是词，不是数字）
    {
        const { makeT } = await at("web/shared/dom.js");
        const one = withSection(SCENES.doubtBefore(), "plosive", { severity: "heavy", tone: "red" });
        const m = core.fixModel(one);
        run.eq(m.head.key, "report.fx.voice.doubt.h.one", "存疑又有一项较差：单数的标题");
        run.eq(
            ["zh", "en", "fr"].map((lang) => makeT(lang)(m.head.key, m.head.vars).replace(/[\u00a0\u202f]/g, " ")),
            ["距离有 1 项较差", "1 of the distance readings is poor", "Distance : une mesure est médiocre"],
            "单数的标题三种语言都成句",
        );
    }
    // 原生把底噪、房混排在最该改：存疑时不拿它当结论
    const worst = { ...SCENES.doubtBefore(), fixes: ["room", "noise"] };
    run.eq(headKey(worst), "report.fx.doubt.h", "存疑的底噪、房混不当“最该改”的事");
    // 别的事照旧排第一，说明仍在
    const hum = core.fixModel({ ...SCENES.doubtBefore(), fixes: ["hum"] });
    run.eq(
        [hum.head.key, hum.warn.key],
        ["report.fx.hum.h", "flow.doubt.before"],
        "电流声不受影响：照旧排第一，下面说明哪些结果存疑",
    );
    const mute = core.fixModel({ ...SCENES.doubtHigh(), fixes: ["no-signal", "gain"] });
    run.eq(
        [mute.head.key, mute.warn.key, mute.sec],
        ["report.fx.nosig.h", "flow.doubt.bad", null],
        "没有声音进来：现在测不了，只写说明，不给重测按钮",
    );
    // 较差的距离读数：结论不说房混合格
    const poor = core.fixModel(withBadGain(SCENES.voicePoor(), "flat"));
    run.eq(
        [poor.head.key, poor.warn.key, poor.cta.steps],
        ["report.fx.voice.doubt.h", "flow.doubt.bad", ["gain", "quiet", "room", "position"]],
        "疑似削顶又有较差的距离读数：标题不说增益和房混合格，主按钮从增益开始",
    );
    // 单项重测
    const card = (id, s) => core.cardRetest(id, s).steps;
    run.eq(
        [card("noise", SCENES.doubtHigh()), card("noise", SCENES.doubtFlat()), card("hum", SCENES.doubtHigh())],
        [["gain", "quiet"], ["gain", "quiet"], ["quiet"]],
        "增益过高、疑似削顶：底噪卡的重测先带上增益，电流声卡不带",
    );
    run.eq(
        [card("room", SCENES.doubtHigh()), card("dr", SCENES.doubtHigh()), card("noise", SCENES.doubtBefore())],
        [["room"], ["position"], ["quiet"]],
        "房混、直混比只重测自己那一步（开始前有警告页）；增益已经合格时底噪也是",
    );
    // 上次的结果不改：只有现在的卡写存疑
    const prev = SCENES.doubtHigh();
    run.eq(core.cardOf("room", prev, { ...prev.results }).word, "flow.w.normal", "上次的卡保留原来的结论");
    run.eq(core.doubtModel(SCENES.ready()), null, "增益合适：没有存疑");
}
{
    const state = SCENES.room1Dir();
    const m = core.fixModel(state);
    run.eq(
        [m.acts.length, m.acts.map((a) => a.key).slice(0, 2), m.acts[2].dir, m.sec?.to, core.directionSlot(state)],
        [3, ["flow.rr.a1", "report.fx.closer"], true, "direction", null],
        "房间要换且提示是动作加按钮：最多 3 条，方向占第 3 条，原来的第 3 条（解释主按钮）让位",
    );
}
{
    const stale = withSection(measured(), "noise", { stale: true });
    delete stale.results.hum;
    const card = (st) => flow.resultModel(st, "quiet").cards[1];
    run.eq([card(stale).id, card(stale).stale], ["hum", true], "没给电流声结果：补的那张卡随噪声过期");
    const fresh = measured();
    delete fresh.results.hum;
    run.eq(card(fresh).stale, false, "噪声没过期：补的卡也不过期");
}

// ---- ⑦ 反例：检查要能变红 ----
{
    const VOICE = ["dr", "plosive", "sib", "mouth"];
    const TONE_OF = { "flow.w.v.good": "green", "flow.w.v.fair": "amber", "flow.w.v.poor": "red" };
    const mismatch = (c) => VOICE.includes(c.id) && (TONE_OF[c.word] || "none") !== c.tone;
    for (const name of ["ready", "voiceMixed", "voicePoor", "voiceFair", "sibNarrow"])
        run.eq(core.cardsOf(SCENES[name]()).some(mismatch), false, `正例：${name} 的位置四张卡词与颜色一致`);
    const good = core.cardsOf(SCENES.ready());
    for (const id of VOICE) {
        const colored = good.map((c) => (c.id === id ? { ...c, tone: "red" } : c));
        run.eq(colored.some(mismatch), true, `反例：把${id}卡的颜色改得和词不一致会被查出`);
    }
    const worded = good.map((c) => (c.id === "plosive" ? { ...c, word: "flow.w.ungraded" } : c));
    run.eq(worded.some(mismatch), true, "反例：优秀的喷麦卡写成“未分档”会被查出");
    const wrongRoom = {
        ...SCENES.veryBoomy(),
        advice: { room: "unknown", distance: "none", directionPrompt: "none" },
    };
    run.check(core.fixModel(wrongRoom).tone !== "green", "反例：fixes 说要改房间，advice 缺失时也不能给绿色");
    run.check(
        core.fixModel({ ...SCENES.ready(), fixes: ["gain"] }).tone !== "green",
        "反例：fixes 非空就不会是“可以录”",
    );
}

// ---- ⑧ 工程里存的上次结果 ----
{
    const now = new Date(2026, 11, 2, 9, 0).getTime();
    const at = new Date(2026, 10, 30, 14, 5).getTime();
    const zh = restoredFrom(SCENES.ready(), at);
    const en = { ...zh, lang: "en" };
    run.eq(core.restoredModel(SCENES.ready(), now), null, "不是读回来的结果：没有那一行");
    run.eq(core.restoredModel({ ...zh, restored: 1 }, now), null, "restored 不是 true 就不算");
    run.eq(core.restoredModel(zh, now), { when: "11月30日 14:05" }, "中文：月日加时刻，取最近做完的一步");
    run.eq(core.restoredModel(en, now), { when: "Nov 30, 14:05" }, "英文：Nov 30, 14:05");
    run.eq(
        core.restoredModel({ ...en, steps: { ...en.steps, gain: { ...en.steps.gain, doneAtMs: at + 3600000 } } }, now)
            .when,
        "Nov 30, 15:05",
        "时刻取各步里最近的那个，不是固定哪一步",
    );
    const lastYear = new Date(2025, 0, 3, 9, 7).getTime();
    run.eq(
        core.restoredModel(restoredFrom(SCENES.ready(), lastYear), now).when,
        "2025年1月3日 09:07",
        "不是今年：带年份",
    );
    // 各步不是同一天测的：只写最近的那天会让一个月前的增益卡看着像今天测的，改写日期范围（只写日期）
    const spread = restoredFrom(SCENES.ready(), at);
    spread.steps.gain.doneAtMs = new Date(2026, 10, 1, 20, 30).getTime();
    run.eq(core.restoredModel(spread, now), { from: "11月1日", to: "11月30日" }, "各步不在同一天：中文写日期范围");
    run.eq(
        core.restoredModel({ ...spread, lang: "en" }, now),
        { from: "Nov 1", to: "Nov 30" },
        "各步不在同一天：英文写日期范围",
    );
    spread.steps.gain.doneAtMs = new Date(2025, 11, 30, 8, 0).getTime();
    run.eq(
        core.restoredModel({ ...spread, lang: "en" }, now),
        { from: "Dec 30, 2025", to: "Nov 30, 2026" },
        "范围里有不是今年的：两头都带年份",
    );
    // 法语：fr-FR，月份写全名，一日写 1er，日与月、月与年之间是不换行空格（U+00A0），冒号是时刻的写法、前面不加空格
    const fr = { ...zh, lang: "fr" };
    run.eq(
        core.restoredModel(fr, now),
        { when: "30\u00a0novembre à 14:05" },
        "法语：同一天，30 novembre à 14:05（读进“mesurés le …”）",
    );
    const frAt = (...ymdhm) => ({ ...restoredFrom(SCENES.ready(), new Date(...ymdhm).getTime()), lang: "fr" });
    run.eq(
        core.restoredModel(frAt(2026, 11, 1, 9, 7), now).when,
        "1er\u00a0décembre à 09:07",
        "法语：每月一日写 1er，一位的时和分补零",
    );
    run.eq(
        core.restoredModel(frAt(2025, 0, 3, 9, 7), now).when,
        "3\u00a0janvier\u00a02025 à 09:07",
        "法语：不是今年，带年份",
    );
    run.eq(
        core.restoredModel(frAt(2025, 11, 31, 23, 59), now).when,
        "31\u00a0décembre\u00a02025 à 23:59",
        "法语：23:59 仍是当天",
    );
    const frSpread = { ...structuredClone(spread), lang: "fr" };
    frSpread.steps.gain.doneAtMs = new Date(2026, 10, 1, 20, 30).getTime();
    run.eq(
        core.restoredModel(frSpread, now),
        { from: "1er\u00a0novembre", to: "30\u00a0novembre" },
        "法语：跨天只写日期，不带时分",
    );
    frSpread.steps.gain.doneAtMs = new Date(2025, 11, 30, 8, 0).getTime();
    run.eq(
        core.restoredModel(frSpread, now),
        { from: "30\u00a0décembre\u00a02025", to: "30\u00a0novembre\u00a02026" },
        "法语：跨年，两头都带年份",
    );
    const newYear = frAt(2026, 0, 1, 9, 0);
    newYear.steps.gain.doneAtMs = new Date(2025, 11, 30, 8, 0).getTime();
    run.eq(
        core.restoredModel(newYear, now),
        { from: "30\u00a0décembre\u00a02025", to: "1er\u00a0janvier\u00a02026" },
        "法语：跨年，最近的一天是 1 日也写 1er",
    );
    run.eq(
        core.restoredModel({ ...zh, lang: "de" }, now),
        core.restoredModel(zh, now),
        "不认识的语言按中文写，与改前一样",
    );
    spread.steps.gain.doneAtMs = Number.NaN;
    run.eq(core.restoredModel(spread, now).when, "11月30日 14:05", "坏的时刻不算进范围");
    const connectLater = restoredFrom(SCENES.ready(), at);
    connectLater.steps.connect.doneAtMs = at + 86400000;
    run.eq(core.restoredModel(connectLater, now).when, "11月30日 14:05", "接通观察后来又做完一轮：时刻不跟着它变");
    const blank = restoredFrom(SCENES.ready(), at);
    for (const s of Object.values(blank.steps)) s.doneAtMs = 0;
    run.eq(core.restoredModel(blank, now), { when: null }, "没有做完的时刻：不写时刻");
    blank.steps.gain.doneAtMs = 2 ** 53 - 1;
    run.eq(core.restoredModel(blank, now), { when: null }, "超出日期范围：不写时刻，也不抛错");
    blank.steps.gain.doneAtMs = Number.NaN;
    run.eq(core.restoredModel(blank, now), { when: null }, "非数：不写时刻");
    const keys = (lang) => Object.keys(reportStrings[lang]).filter((k) => k.startsWith("report.restored"));
    run.eq(keys("zh"), keys("en"), "中英文都有那一行的词条");
    run.eq(keys("zh"), keys("fr"), "法语也有那一行的词条");
    run.check(
        ["zh", "en", "fr"].every((l) => reportStrings[l]["report.restored"].includes("{when}")),
        "词条里有时刻的占位符",
    );
    run.check(
        ["zh", "en", "fr"].every((l) => /\{from\}.*\{to\}/.test(reportStrings[l]["report.restored.range"] || "")),
        "日期范围的词条里两头的占位符都在",
    );
}

run.finish();
