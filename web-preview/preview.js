// SPDX-License-Identifier: GPL-3.0-or-later
//
// 预览器：把假后端放进 window.__MICIRI_MOCK__，再用同源 iframe 装载真源页面，并扮演宿主：
// iframe 的尺寸是设计盒乘档位，setUiScale 被接受后 iframe 跟着变，页面里的 shell-fit 随之重算倍率。
// 先放 mock 再给 iframe 赋 src，页面求值时 bridge.js 一定读得到父窗口上的 mock，没有时序问题。
// web/ 是页面代码的唯一真源，这里不复制任何界面代码。必须经 http 打开（node web-preview/serve.mjs）：
// file:// 下 iframe 变成跨源，读不到父窗口。
//
// 查询参数：lang=zh|en|fr 开窗语言；scale=档位（须在档位表里）；locked=1 模拟缩放被锁（setUiScale 回 scale-locked）；guide=fresh 演首次启动（指南未看，开窗后自动打开一次）；
// langPick=1 演第一次打开时还没选过界面语言（先出选语言页，选完才轮到指南）；
// autorun=1 让模拟的测试自己走（每秒一步）；phases=auto 让各段自动推进（宿主测试的探针那样），缺省像插件一样手动开始各段。

import { DESIGN } from "../web/shared/design-box.js";
import { LANGS } from "../web/shared/i18n.js";
import { createMockBackend } from "./mock/backend.js";
import { SCENES } from "./mock/report-fixtures.js";
import { PHRASE_SCENES } from "./mock/phrase-fixtures.js";
import { defaultNav } from "./mock/nav.js";

const query = new URLSearchParams(location.search);
const lang = LANGS.includes(query.get("lang")) ? query.get("lang") : "zh";
const asked = Number(query.get("scale"));
const uiScale = DESIGN.shell.presets.includes(asked) ? asked : 1;
const frame = document.getElementById("frame");

function resize(f) {
    frame.style.width = `${DESIGN.shell.w * f}px`;
    frame.style.height = `${DESIGN.shell.h * f}px`;
}

resize(uiScale);
window.__MICIRI_MOCK__ = createMockBackend({
    lang,
    uiScale,
    guideSeen: query.get("guide") !== "fresh",
    langChosen: query.get("langPick") !== "1",
    onResize: resize,
    scaleLocked: query.get("locked") === "1",
    phases: query.get("phases") === "auto" ? "auto" : "manual",
});
// scene=bandwidth… 打开预置的带宽检查场景；scene=staleGain 打开报告过调增益之后的位置页（电平管上三个圆点都过期）。
// scene=gate… 是增益没过关、后面三步还没测（缺省看底噪的警告页），scene=doubt… 是三步都测过、结论存疑（缺省看报告）；
// 再加 page=<页面> 换一页看，比如 scene=gateLow&page=gain 是增益自己的结果页，scene=doubtLow&page=room 是房混的结果页。
const fixturePages = {
    gateUntested: "quiet",
    gateStale: "quiet",
    gateLow: "quiet",
    gateHigh: "quiet",
    gateClip: "quiet",
    gateFlat: "quiet",
    doubtUntested: "report",
    doubtStale: "report",
    doubtLow: "report",
    doubtHigh: "report",
    doubtClip: "report",
    doubtFlat: "report",
    doubtBefore: "report",
    staleGain: "position",
    bandwidthOk: "connect",
    bandwidthDark: "connect",
    bandwidthLowCut: "connect",
    bandwidthPhone: "connect",
    bandwidthMic: "connect",
    bandwidthPath: "connect",
    bandwidthPath4k: "connect",
    bandwidthVoiceCutoff: "connect",
    bandwidthUnknown: "connect",
    bandwidthCutoff: "quiet",
    bandwidthReport: "report",
    bandwidthSpeech: "position",
};
const scene = query.get("scene");
const mock = window.__MICIRI_MOCK__;
// 套场景快照时这几项界面字段保持开窗时的样子：场景自带的是缺省值，套上去会把查询参数给的盖掉
const keepUi = (s) => ({ lang, uiScale, guideSeen: s.guideSeen, langChosen: s.langChosen });
if (Object.hasOwn(PHRASE_SCENES, scene)) {
    const snapshot = PHRASE_SCENES[scene]();
    const { mode, status, hasReference, refCreatedAtMs, refSampleRate } = snapshot.phrase;
    if (status === "running") {
        // 先把模拟器推进到这段，再换上夹具的结果与读数，让运行中的预览也能操作。
        mock.mutate((s) => Object.assign(s.phrase, { hasReference, refCreatedAtMs, refSampleRate }));
        mock.sim.startPhrase(mode);
        const { round, phaseElapsedSec } = snapshot.live;
        for (let prior = 1; prior < round; prior++) mock.sim.advance(Infinity);
        mock.sim.advance(phaseElapsedSec);
    }
    mock.mutate((s) => Object.assign(s, snapshot, keepUi(s)));
    mock.setNavRaw(snapshot.nav);
} else if (Object.hasOwn(fixturePages, scene)) {
    mock.mutate((s) => Object.assign(s, SCENES[scene](), keepUi(s)));
    mock.setNavRaw({ ...defaultNav(), page: query.get("page") || fixturePages[scene] });
}
frame.src = "../web/app/shell/index.html";

// autorun=1：每秒把流程模拟推进 1 秒，手动点开始就能看完整的一轮（冒烟不用它，直接调 sim.advance）；
// 接通观察的一轮结束时当作听到了声音，接通页随之变成信号正常
if (query.get("autorun") === "1") {
    window.__MICIRI_MOCK__.sim.setInput("ok");
    setInterval(() => window.__MICIRI_MOCK__.sim.advance(1), 1000);
}
