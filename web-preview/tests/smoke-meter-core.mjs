// SPDX-License-Identifier: GPL-3.0-or-later
//
// 左栏电平表弹道的纯逻辑冒烟（不要浏览器）：
//   ① 液面是峰值表：瞬时升到真峰值、慢落；峰值线保持后才回落；液面不会越过峰值线；
//   ② 均方根只是淡色内层：不影响液面和峰值线，且不高于液面；
//   ③ 人声式的读数序列（每次读取间的峰值忽高忽低）：液面最高处与峰值线一致，不再被均方根拉低一截；
//   ④ 远距离条的接线：液面只看峰值，源码里不再用均方根喂液面；
//   ⑤ 反例：把液面改回按均方根画，这里的断言会变红；
//   ⑥ 管外的圆点（口水音、喷麦、齿音）：出现、不出现（没做完、0 次、旧工程没有这一项）、过期（调过增益三个一起过期，
//      经模拟宿主走调增益前、调增益后、重测位置步三种情形）、标签错开与不出管顶。
//
// 用法：node web-preview/tests/smoke-meter-core.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { readText } from "./lib/files.mjs";

const ROOT = repoRoot();
const run = createRun("电平表弹道");
const meter = await import(pathToFileURL(path.join(ROOT, "web/app/meter/meter-core.js")).href);
const { advance, rest, atRest, FLOOR, FALL_DB_S, PEAK_HOLD_MS, PEAK_FALL_DB_S } = meter;
const FRAME = 33; // 原生每 1/30 秒读一次

// ---- ① 液面是峰值表 ----
let s = advance(rest(), -4, FRAME);
run.eq([s.db, s.peakDb], [-4, -4], "第一次读到 −4 dBTP，液面和峰值线都在 −4");
s = advance(s, -30, FRAME);
const fell = -4 - (FALL_DB_S * FRAME) / 1000;
run.check(Math.abs(s.db - fell) < 1e-9, "峰值落下去之后液面按固定速度慢落，不是立刻掉到新值");
run.eq(s.peakDb, -4, "峰值线保持");
run.check(s.db <= s.peakDb, "液面不高于峰值线");
for (let ms = 0; ms <= PEAK_HOLD_MS; ms += FRAME) s = advance(s, -80, FRAME);
const afterHold = advance(s, -80, FRAME);
run.check(afterHold.peakDb < -4, "保持时间过后峰值线才开始回落");
run.check(
    Math.abs(afterHold.peakDb - Math.max(afterHold.db, s.peakDb - (PEAK_FALL_DB_S * FRAME) / 1000)) < 1e-9,
    "保持之后按 PEAK_FALL_DB_S 回落",
);
run.eq(advance(rest(), 12, FRAME).db, 6, "超过显示上限的读数夹在上限");
run.eq(advance(rest(), Number.NaN, FRAME).db, FLOOR, "非数值当作底");
run.check(atRest(rest()), "初始在底");

// ---- ② 均方根内层 ----
const withRms = advance(rest(), -6, FRAME, -20);
run.check(withRms.db === -6 && withRms.peakDb === -6 && withRms.rmsDb === -20, "均方根只给内层，不动液面和峰值线");
run.check(advance(rest(), -20, FRAME, -6).rmsDb <= -20, "内层不高于液面（均方根不会比峰值大）");
run.check(atRest(advance(rest(), -80, FRAME, -40)), "液面在底时内层也夹在底");
let tail = advance(rest(), -6, FRAME, -6);
tail = advance(tail, -80, FRAME, -80);
run.check(tail.rmsDb < -6 && tail.rmsDb > FLOOR, "内层同样慢落");

// ---- ③ 人声式的读数 ----
// 每个读取间隔的真峰值：音节里在 −9 到 −2 之间起伏，音节之间落到 −40；均方根比峰值低约 12 dB。
const syllable = [-9, -3, -2, -2.5, -6, -14, -40, -40, -40, -40, -40, -40];
let lv = rest();
let liquidMax = FLOOR;
let rmsMax = FLOOR;
for (let rep = 0; rep < 3; rep++)
    for (const peak of syllable) {
        lv = advance(lv, peak, FRAME, peak - 12);
        liquidMax = Math.max(liquidMax, lv.db);
        rmsMax = Math.max(rmsMax, lv.rmsDb);
    }
run.eq(liquidMax, -2, "液面最高处就是最响音节的真峰值，不再低一截");
run.check(rmsMax <= liquidMax - 10, "均方根内层比液面低一截（正常的峰均比），不拿它当液面");

// ---- ④ 远距离条与左栏同源 ----
// 按峰值推进弹道的行为由 smoke-flow-page 在页面里断言（均方根很低、峰值很高时液面跟峰值走）；这里只守住源码不再读均方根
const remote = readText(ROOT, "web/app/flow/remote-ui.js");
run.check(!/levelDbfs/.test(remote), "远距离条不读 levelDbfs（均方根），液面只看峰值");

// ---- ⑤ 反例 ----
// 若液面按均方根画（旧做法），同一串读数里液面最高处会比真峰值低一大截，③ 的断言就会红。
let old = rest();
let oldMax = FLOOR;
for (const peak of syllable) {
    old = advance(old, peak - 12, FRAME);
    oldMax = Math.max(oldMax, old.db);
}
run.check(oldMax < -2 - 10, "反例：按均方根喂液面，最高处低于真峰值一大截");

// ---- ⑥ 管外的圆点：口水音、喷麦、齿音各自最响一次的峰值 ----
const { markList, layoutLabels, ratio, LABEL_GAP, ZONE_GAP, TUBE_PAD } = meter;
const sec = (extra) => ({ tone: "green", reliability: "trusted", retestReason: "none", stale: false, ...extra });
const withSteps = (results, status = "done") => ({ steps: { position: { status } }, results });
const DONE = {
    click: sec({ count: 3, loudestDbfs: -32.4 }),
    plosive: sec({ events: 12, loudestDbfs: -4.2, tone: "amber" }),
    sibilance: sec({ events: 8, loudestDbfs: -24.8, tone: "none" }),
};
const ids = (state) => markList(state).map((m) => m.id);
run.eq(
    markList(withSteps(DONE)).map((m) => [m.id, m.kind, m.mean, m.tone, m.stale]),
    [
        ["mouth", "dot", -32.4, "green", false],
        ["plosive", "dot", -4.2, "amber", false],
        ["sibilance", "dot", -24.8, "gray", false],
    ],
    "位置步做完：三个管外圆点在各自的峰值上，颜色跟卡片档位，不分档（无色）的画灰色",
);
run.eq(ids(withSteps(DONE, "idle")), [], "位置步没做完：没有圆点");
run.eq(ids({ results: DONE }), [], "没有步骤状态：没有圆点");
run.eq(
    ids(withSteps({ ...DONE, plosive: sec({ events: 0, loudestDbfs: 0 }) })),
    ["mouth", "sibilance"],
    "喷麦 0 次：原生留的 0 不是测量值，不画（不然会画在满刻度上）",
);
run.eq(
    ids(withSteps({ ...DONE, sibilance: sec({ events: 0, loudestDbfs: 0, reliability: "retest", tone: "none" }) })),
    ["mouth", "plosive"],
    "齿音 0 次、要再测：不画",
);
run.eq(
    ids(withSteps({ ...DONE, plosive: sec({ events: 12, loudestDbfs: null }), sibilance: sec({ events: 8 }) })),
    ["mouth"],
    "旧工程读回没有最响一次（null 或没有这个键）：不画",
);
run.eq(ids(withSteps({ click: DONE.click })), ["mouth"], "没有喷麦、齿音区段：只有口水音");
// 三个圆点都是位置步那一次的绝对电平：齿音区段随增益过期，三个圆点就都过期（喷麦、口水音的区段本身不过期）
run.eq(
    markList(withSteps({ ...DONE, sibilance: { ...DONE.sibilance, stale: true } })).map((m) => m.stale),
    [true, true, true],
    "齿音区段过期（调过增益）：三个圆点都过期，位置步仍是 done 也一样",
);
run.eq(
    markList(withSteps({ ...DONE, sibilance: { ...DONE.sibilance, stale: true, events: 0, loudestDbfs: 0 } })).map(
        (m) => [m.id, m.stale],
    ),
    [
        ["mouth", true],
        ["plosive", true],
    ],
    "齿音 0 次不画圆点，它的区段过期照样让另外两个圆点过期",
);
// 只测 markList 自己的规则：真实快照里口水音区段过期时位置步已是 stale（三个圆点都会过期），这里位置步仍是 done
run.eq(
    markList(withSteps({ ...DONE, click: { ...DONE.click, stale: true } })).map((m) => m.stale),
    [true, false, false],
    "只有口水音自己的区段过期：只有它的圆点过期（各自区段的过期照旧生效）",
);
run.check(
    markList(withSteps(DONE, "stale")).every((m) => m.stale),
    "位置步过期（挪过位置）：三个圆点都过期",
);
{
    // 反例：只看位置步与各自区段（旧做法），同样的状态里喷麦、口水音的圆点不过期
    const st = withSteps({ ...DONE, sibilance: { ...DONE.sibilance, stale: true } });
    const oldStale = (sec) => !!sec.stale || st.steps.position.status === "stale";
    run.eq(
        [st.results.click, st.results.plosive].map(oldStale),
        [false, false],
        "反例：旧做法在齿音过期后仍把喷麦、口水音画成不过期",
    );
}

// 经模拟宿主走一遍：调增益前不过期 → 报告页“我调了增益”后三个都过期、喷麦与口水音的结果不变 → 重测位置步后恢复
{
    const { createMockBackend } = await import(pathToFileURL(path.join(ROOT, "web-preview/mock/backend.js")).href);
    const b = createMockBackend();
    const dots = async () =>
        markList(await b.requestInitialState())
            .filter((m) => m.kind === "dot")
            .map((m) => [m.id, m.stale]);
    const fresh = [
        ["mouth", false],
        ["plosive", false],
        ["sibilance", false],
    ];
    b.sim.complete(["gain", "quiet", "room", "position"]);
    run.eq(await dots(), fresh, "模拟宿主：调增益前三个圆点都不过期");
    const before = await b.requestInitialState();
    b.sim.complete(["gain"]);
    run.eq(await dots(), fresh, "模拟宿主：只重测增益步、没报调过增益：圆点不过期（与齿音同一口径）");
    run.eq(await b.reportChange("gain"), { ok: true }, "模拟宿主：报告调过增益");
    const after = await b.requestInitialState();
    run.eq(
        await dots(),
        fresh.map(([id]) => [id, true]),
        "模拟宿主：调过增益，三个圆点都过期",
    );
    run.eq(
        [after.results.plosive, after.results.click],
        [before.results.plosive, before.results.click],
        "模拟宿主：调过增益，喷麦、口水音的结果原样不变（不过期，档位与颜色不变）",
    );
    run.eq([after.results.plosive.stale, after.results.click.stale], [false, false], "前提：两项结果自己没有过期");
    b.sim.complete(["position"]);
    run.eq(await dots(), fresh, "模拟宿主：调增益后重测位置步，三个圆点恢复不过期");
}

// 标签错开：三个峰值很接近时按 LABEL_GAP 往上错开；挤到满刻度附近时从管顶往下排，不推出管
const TUBE = 356;
const gapsOk = (ys) => {
    const s = [...ys].sort((a, b) => a - b);
    return s.every((y, i) => i === 0 || y - s[i - 1] >= LABEL_GAP - 1e-9);
};
const near = layoutLabels([{ mean: -24.8 }, { mean: -25.3 }, { mean: -25.6 }], TUBE);
run.check(gapsOk(near), "电平很接近的三个标签互相错开 LABEL_GAP");
run.eq(near[2], TUBE_PAD + ratio(-25.6) * (TUBE - 2 * TUBE_PAD), "最低的那个留在自己的电平上");
run.check(near[0] > near[1] && near[1] > near[2], "错开后上下次序与电平一致");
const top = layoutLabels([{ mean: -0.3 }, { mean: -0.8 }, { mean: -1.1 }, { mean: -57 }], TUBE);
run.check(Math.max(...top) <= TUBE - TUBE_PAD + 1e-9, "挤在满刻度附近：最上面的标签停在管顶");
run.check(gapsOk(top), "挤在满刻度附近仍互相错开");
run.check(top[0] > top[1] && top[1] > top[2], "从管顶往下排，次序不变");
run.eq(top[3], TUBE_PAD + ratio(-57) * (TUBE - 2 * TUBE_PAD), "离得远的标签不受影响");
// 反例：只往上推不往回排（旧做法），最上面的标签会出管
{
    const ys = [-0.3, -0.8, -1.1].map((db) => TUBE_PAD + ratio(db) * (TUBE - 2 * TUBE_PAD)).sort((a, b) => a - b);
    for (let n = 1; n < ys.length; n++) if (ys[n] - ys[n - 1] < LABEL_GAP) ys[n] = ys[n - 1] + LABEL_GAP;
    run.check(ys[2] > TUBE - TUBE_PAD, "反例：只往上推时最上面的标签超出管顶");
}

// 上次检测没有信号之后，电平表上有没有声音
{
    const { liveSound } = meter;
    const quiet = { peakDbfsL: -80, peakDbfsR: null };
    let s = liveSound(null, quiet, 0);
    run.eq(s.heard, false, "没有声音");
    s = liveSound(s, { ...quiet, peakDbfsL: -62 }, 100);
    run.eq(s.heard, false, "只有底噪：不算有声音");
    s = liveSound(s, { ...quiet, peakDbfsL: -11.4 }, 200);
    run.eq(s.heard, true, "响过 −60 dBTP：有声音");
    s = liveSound(s, { ...quiet, peakDbfsL: -71 }, 9000);
    run.eq(s.heard, true, "说话停下、只剩底噪：仍算有声音");
    s = liveSound(s, quiet, 11900);
    run.eq(s.heard, true, "落到地板不到 3 秒：还不变");
    s = liveSound(s, quiet, 12000);
    run.eq(s.heard, false, "连续 3 秒落在地板：又没有了");
    run.eq(liveSound(null, { peakDbfsL: -80, peakDbfsR: -20 }, 0).heard, true, "只有右声道有声音也算");
    run.eq(liveSound(null, null, 0).heard, false, "没有电平事件时没有声音");

    // 声卡恒定的直流不是声音：真峰值和均方根一样高。直流上叠着说话声仍要听得到，说完又回到没有声音
    const amp = (db) => 10 ** (db / 20);
    const over = (dc, peak, rms) => ({
        peakDbfsL: 20 * Math.log10(amp(dc) + amp(peak)),
        levelDbfsL: 10 * Math.log10(amp(dc) ** 2 + amp(rms) ** 2),
        peakDbfsR: null,
        levelDbfsR: -80,
    });
    for (const dc of [-94.3, -60, -40, -20]) {
        const idle = over(dc, -88, -100);
        let d = null;
        for (let ms = 0; ms <= 20000; ms += 50) d = liveSound(d, idle, ms);
        run.eq(d.heard, false, `直流 ${dc} dBFS：只有直流和底噪，不算有声音`);
        d = liveSound(d, over(dc, -30, -45), 20050);
        run.eq(d.heard, true, `直流 ${dc} dBFS：叠着说话声，算有声音`);
        run.eq(liveSound(d, idle, 23050).heard, false, `直流 ${dc} dBFS：说完满 3 秒，又没有了`);
    }
    run.eq(
        liveSound(null, { peakDbfsL: -20, levelDbfsL: -20, peakDbfsR: -30, levelDbfsR: -45 }, 0).heard,
        true,
        "左声道只有直流、右声道有声音：算有声音",
    );
}

// 绕开目标区的标签（−12..−6，中心 −9 dBFS，半高 17 px）：标签中心不落进它上下各加半个 LABEL_GAP 再加 ZONE_GAP 的范围
const AV = { y: TUBE_PAD + ratio(-9) * (TUBE - 2 * TUBE_PAD), half: 17 };
const BELOW = AV.y - AV.half - LABEL_GAP / 2 - ZONE_GAP;
const ABOVE = AV.y + AV.half + LABEL_GAP / 2 + ZONE_GAP;
const clear = (ys) => ys.every((y) => y <= BELOW + 1e-9 || y >= ABOVE - 1e-9);
const at = (db) => TUBE_PAD + ratio(db) * (TUBE - 2 * TUBE_PAD);
run.check(at(-9.6) > BELOW && at(-9.6) < ABOVE, "前提：−9.6 dBFS 的标签不挪就压在目标区的标签上");
const inZone = layoutLabels([{ mean: -32.4 }, { mean: -9.6 }, { mean: -24.8 }], TUBE, AV);
run.check(clear(inZone) && gapsOk(inZone), "峰值落在目标区里：标签挪开，仍互相错开");
run.eq(inZone[1], BELOW, "离下沿近：挪到目标区标签的下面");
run.eq([inZone[0], inZone[2]], [at(-32.4), at(-24.8)], "不碰目标区的标签不动");
const upper = layoutLabels([{ mean: -7 }], TUBE, AV);
run.eq(upper[0], ABOVE, "离上沿近：挪到目标区标签的上面");
const crowded = layoutLabels([{ mean: -14 }, { mean: -9.6 }], TUBE, AV);
run.eq(crowded, [BELOW - LABEL_GAP, BELOW], "下面已有标签：往下让出位置，不越过目标区的标签");
run.check(clear(crowded) && gapsOk(crowded), "让位后不碰目标区，仍互相错开");
const topZone = layoutLabels([{ mean: -0.3 }, { mean: -0.8 }, { mean: -1.1 }], TUBE, AV);
run.check(clear(topZone) && gapsOk(topZone), "挤在满刻度附近时不碰目标区的标签，仍互相错开");
run.check(topZone[0] > topZone[1] && topZone[1] > topZone[2], "挤在满刻度附近时次序不变");
run.eq(topZone[2], ABOVE, "三个都比目标区响：都排在目标区标签上面，最上面的可以高出管顶");

// 上下次序总和电平一致：比目标区中心响的在它的标签上面，轻的在下面。−3.5 dBFS 曾被排到“目标电平”下面
{
    const wrong = (ms, ys) =>
        ms.some(
            (a, i) =>
                (a.mean > -9 ? ys[i] < AV.y : ys[i] > AV.y) || ms.some((b, j) => a.mean > b.mean && ys[i] <= ys[j]),
        );
    const seen = [{ mean: -3.5 }, { mean: -8.2 }, { mean: -25.6 }];
    run.check(!wrong(seen, layoutLabels(seen, TUBE, AV)), "−3.5 与 −8.2 dBFS 都在目标区标签上面，−25.6 在下面");
    let bad = 0;
    for (let a = -30; a <= 0; a += 0.7)
        for (let b = -30.2; b <= 0; b += 0.9)
            for (const c of [-26.1, -12.3, -8.9, -1.3]) {
                const ms = [{ mean: a }, { mean: b }, { mean: c }];
                if (Math.min(Math.abs(a - b), Math.abs(a - c), Math.abs(b - c)) < 0.01) continue; // 同一电平没有先后
                const ys = layoutLabels(ms, TUBE, AV);
                if (wrong(ms, ys) || !clear(ys) || !gapsOk(ys)) bad++;
            }
    run.eq(bad, 0, "三个标签的各种电平：次序对、不碰目标区、互相错开");
    // 反例：哪边近挪哪边、放不下就跳到另一边（旧做法）得到的位置会被认出来
    run.check(wrong([{ mean: -3.5 }], [BELOW]), "反例：−3.5 dBFS 排到目标区标签下面，判据认得出");
}
run.eq(layoutLabels([{ mean: -9.6 }], TUBE), [at(-9.6)], "没有目标区（avoid 缺省）时不挪");
// 反例：不传 avoid，−9.6 dBFS 的标签就落在目标区标签的范围里
run.check(!clear(layoutLabels([{ mean: -9.6 }], TUBE)), "反例：不绕开时标签和目标区的标签相交");

run.finish();
