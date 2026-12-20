// SPDX-License-Identifier: GPL-3.0-or-later
//
// 共享件用到的词条：缩放确认与展开菜单。键必须与 scale-ui.js 的 SCALE_KEYS 一致。
// 各页面的词条放在页面自己的目录，合并时键重名会抛错，所以共享件的键统一以 common. 开头。

export default {
    zh: {
        "common.cancel": "取消",
        "common.close": "关闭",
        "common.scale.title": "窗口缩放",
        "common.scale.overflow": "超出当前屏幕",
        "common.scale.confirmBody": "窗口已按新档位缩放。{s} 秒内不保存，会自动回到原来的档位。",
        "common.scale.keep": "保存",
        "common.scale.lockedLegacy": "当前系统版本只支持 {fullScale}% 缩放。",
    },
    en: {
        "common.cancel": "Cancel",
        "common.close": "Close",
        "common.scale.title": "Window scale",
        "common.scale.overflow": "Larger than this screen",
        "common.scale.confirmBody":
            "The window now uses the new scale. If you do not keep it within {s} seconds, it returns to the previous one.",
        "common.scale.keep": "Keep",
        "common.scale.lockedLegacy": "This system version only supports {fullScale}% scale.",
    },
    fr: {
        "common.cancel": "Annuler",
        "common.close": "Fermer",
        "common.scale.title": "Échelle de la fenêtre",
        "common.scale.overflow": "Plus grande que cet écran",
        "common.scale.confirmBody":
            "La fenêtre utilise la nouvelle échelle. Si vous ne la conservez pas dans les {s}\u00a0s, elle revient à la précédente.",
        "common.scale.keep": "Conserver",
        "common.scale.lockedLegacy": "Cette version du système ne prend en charge que l’échelle {fullScale}\u00a0%.",
    },
};

// 词条里的固定读数。保留各语言原有的数字或拼写形式，纯文本与带数值节点的显示共用。
// 带 {…} 占位符的键只能经 makeT / fmtNodes 渲染，不能写成 data-t：applyI18n 不做占位符替换。
export function readingValues(lang) {
    const fr = lang === "fr";
    return {
        fullScale: 100,
        hzLow: 50,
        hzHigh: 60,
        decay: 60,
        resetKey: 0,
        minRate: 40,
        zero: 0,
        metres: 1,
        firstTake: 1,
        secondTake: 2,
        angle: "15–30°",
        highBand: "6–12",
        midBand: "3–6",
        agreementTotal: 3,
        oneMore: fr ? "Un" : 1,
        oneItem: fr ? "un" : 1,
        oneReading: fr ? "une" : 1,
        figureEight: fr ? "huit" : 8,
        threeReadings: fr ? 3 : lang === "en" ? "three" : "三",
    };
}
