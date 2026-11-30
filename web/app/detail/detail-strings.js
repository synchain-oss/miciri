// SPDX-License-Identifier: GPL-3.0-or-later
//
// 详情面板的词条。键以 detail. 开头；zh 与 en 的键和占位符必须一致（smoke-i18n 核对）。
// 数字一律走占位符，来自快照与常量，不写在文案里。

export default {
    zh: {
        "detail.open": "查看{name}的详情",
        "detail.stale": "这是你调整之前的读数，重测后更新。",
        "detail.none": "这一项还没测。测完之后，这里会写出具体读数。",
        "detail.go": "去测这一项",
        "detail.dir.go": "去测方向",
        "detail.u.times": "次",
        "detail.col.item": "项目",
        "detail.col.abs": "实测值",
        "detail.col.val": "数值",
        "detail.col.target": "相对目标中心",
        "detail.col.speech": "低于说话电平",
        "detail.col.floor": "高出本底",
        "detail.col.mean": "相对平均值",
        "detail.col.peak": "比说话电平",
        "detail.col.loud": "电平",
        "detail.col.bright": "亮度（高频相对中频）",
        "detail.r.tp": "真峰值，最响处",
        "detail.r.sp": "采样峰值",
        "detail.r.clip": "数字削波次数",
        "detail.r.flat": "被削平的波峰",
        "detail.r.nA": "底噪，A 计权",
        "detail.r.nU": "底噪，未计权",
        "detail.r.f1": "主频",
        "detail.r.fh": "最高谐波",
        "detail.r.share": "占噪声能量（参考）",
        "detail.r.avg": "平均 T20",
        "detail.r.band": "{hz} 频段",
        "detail.r.dr": "D/R",
        "detail.r.pmax": "最重的一下，比同一个字的元音高",
        "detail.r.count": "检测到的次数",
        "detail.r.vowel": "{b} 比元音",
        "detail.r.lv": "{b} 电平（减去底噪）",
        "detail.r.secs": "录音时长",
        "detail.r.bw": "有效带宽",
        "detail.r.rate": "折算每分钟",
        "detail.r.loud": "最响的一次（只看 {f} kHz 以上）",
        "detail.level.e": "最响的一段是 {v} dBTP。目标区间是 {lo}..{hi} dBTP，中心是 {c} dBTP。",
        "detail.level.e0": "最响的一段是 {v} dBTP。",
        "detail.noise.e": "说话电平比底噪高 {v} dB(A)。",
        "detail.hum.e":
            "{f} Hz 处比本底高 {v} dB，占噪声能量约 {p}%，这个占比只作参考。像是电源干扰，但这里只能说像，来源要自己排查。",
        "detail.hum.none": "没有找到明显的电流声。",
        "detail.room.e": "声音落下去要 {v} s，这是中频几个频段 T20 的平均。",
        "detail.room.none": "这一遍没有给出可用的 T20，原因写在下面。",
        "detail.dr.e": "直达声比房间声高 {v} dB。数值越大，离话筒越近，或者房间越干。",
        "detail.plosive.e": "取最重的一下：念爆破音字时，低频最强的一次冲击比同一个字的元音高 {v} dB。",
        "detail.plosive.over": "{n} 个字里 {k} 下超过 {v} dB",
        "detail.plosive.over0": "{n} 个字里没有一下超过 {v} dB",
        "detail.sib.e":
            "念齿音字时，s、sh 这类嘶声在 {b} 的能量和紧跟着的元音比，是 {v} dB（{n} 处齿音的中位数）。数越大，齿音相对元音越突出；0 dB 是一样响。",
        "detail.sib.n": "这条录音链路的有效带宽只有 {bw} kHz，{b} 没法测，也就没法和元音比，只给 {a} 的电平。",
        "detail.sib.v0": "这一遍没找到后面跟着元音的齿音，没法和元音比，只给两个频段的电平。",
        "detail.sib.lv": "频段的电平会随增益和距离变，单看没有好坏，只用来和同一增益下的上次比。",
        "detail.sib.dist":
            "重测位置后的距离对比里，齿音一行比的是同一增益下的电平，不是这里的“比元音”：离话筒越近，元音涨得比齿音多，挪远时比元音反而可能变大，说明不了距离。",
        "detail.mouth.e": "按 {s} 秒录音（两张字表加自然念，含停顿）算，口水音折算每分钟 {n} 次。",
        "detail.mouth.e0": "折算下来口水音每分钟 {n} 次。",
        "detail.mouth.0": "{s} 秒录音（两张字表加自然念，含停顿）里没有检出口水音。",
        "detail.mouth.none": "这一遍没有检出口水音。",
        "detail.mouth.loud":
            "最响的一次只看 {f} kHz 以上的声音，口水音主要在这个频段。表里是它的峰值电平，以及比你说话时的平均电平高多少（负数是低多少）。",
        "detail.dir.none": "还没做方向检查。它是进阶项，只回答一个问题：现在的方向是不是最响最亮。",
        "detail.n.dbfs": "这里的 dBFS 是相对数字满刻度的数，不是声压级 dBA，不能和噪声计的读数直接比。",
        "detail.n.noise": "信噪比高于 {hi} dB(A) 算好，低于 {lo} dB(A) 算差。",
        "detail.n.hum": "50 Hz 或 60 Hz（及整数倍）常见于电源干扰；房间里有稳定的音乐或机器声时也可能这样。",
        "detail.n.t20": "T20 取衰减曲线的前一段拟合，再外推到 60 dB。",
        "detail.n.sens": "低音调时灵敏度会下降，读数可能偏小。",
        "detail.n.graded": "三档的线是经验值，不是标准，也没有验证为质量界线；数值也用来对比前后两次。",
        "detail.n.nograde": "这一次比不了，所以不分档；数值仍可以用来对比前后两次。",
        "detail.n.dr.lower":
            "只知道下限，而且下限低于优秀的线：真值可能在任何一档，所以不分档；数值仍可以用来对比前后两次。",
        "detail.ev.title": "证据波形",
        "detail.ev.zoom": "缩放 {z}×",
        "detail.ev.vzoom": "纵向 {z}×",
        "detail.ev.reset": "复位",
        "detail.ev.hint":
            "Ctrl + 滚轮横向缩放，Alt（Mac 上是 Option）+ 滚轮纵向放大，滚轮左右移动。键盘：+ 放大，- 缩小，↑ 纵向放大，↓ 纵向缩小，← → 移动，0 两个方向都复位。纵向放大后超出画面的部分在边缘截断，用红线标出。",
        "detail.ev.aria": "录音的波形包络，时长 {d} 秒。可以放大看细节。",
        "detail.ev.aria.ev": "录音的波形包络，时长 {d} 秒，上方标出喷麦、齿音和口水音的位置。可以放大看细节。",
    },
    en: {
        "detail.open": "Open details for {name}",
        "detail.stale": "This is the reading from before your change. It updates after a re-test.",
        "detail.none": "Not tested yet. Once it is, the exact readings show up here.",
        "detail.go": "Test this now",
        "detail.dir.go": "Test the direction",
        "detail.u.times": "times",
        "detail.col.item": "Item",
        "detail.col.abs": "Measured",
        "detail.col.val": "Value",
        "detail.col.target": "Vs target center",
        "detail.col.speech": "Below speech level",
        "detail.col.floor": "Above the noise floor",
        "detail.col.mean": "Vs the mean",
        "detail.col.peak": "Vs speech level",
        "detail.col.loud": "Level",
        "detail.col.bright": "Brightness (highs vs mids)",
        "detail.r.tp": "True peak, loudest point",
        "detail.r.sp": "Sample peak",
        "detail.r.clip": "Digital clip count",
        "detail.r.flat": "Flattened peaks",
        "detail.r.nA": "Noise floor, A-weighted",
        "detail.r.nU": "Noise floor, unweighted",
        "detail.r.f1": "Main frequency",
        "detail.r.fh": "Highest harmonic",
        "detail.r.share": "Share of noise energy (for reference)",
        "detail.r.avg": "Mean T20",
        "detail.r.band": "{hz} band",
        "detail.r.dr": "D/R",
        "detail.r.pmax": "Heaviest pop, above the vowel of the same word",
        "detail.r.count": "Detected",
        "detail.r.vowel": "{b} vs vowel",
        "detail.r.lv": "{b} level (noise floor removed)",
        "detail.r.secs": "Recording analysed",
        "detail.r.bw": "Usable bandwidth",
        "detail.r.rate": "Per minute",
        "detail.r.loud": "Loudest one (above {f} kHz only)",
        "detail.level.e": "The loudest part is {v} dBTP. The target range is {lo}..{hi} dBTP, centered on {c} dBTP.",
        "detail.level.e0": "The loudest part is {v} dBTP.",
        "detail.noise.e": "Your speech level sits {v} dB(A) above the noise floor.",
        "detail.hum.e":
            "The {f} Hz peak is {v} dB above the noise floor. It holds about {p}% of the noise energy, which is only a side note. It looks like mains interference, but that is only a guess: check the source yourself.",
        "detail.hum.none": "No clear hum was found.",
        "detail.room.e": "Sound takes {v} s to die away. This is the mean T20 of the mid bands.",
        "detail.room.none": "This take gave no usable T20. The reason is below.",
        "detail.dr.e":
            "The direct sound is {v} dB above the room sound. A bigger number means you are closer or the room is drier.",
        "detail.plosive.e":
            "The heaviest single pop: on plosive words the strongest low-frequency thump is {v} dB above the vowel of the same word.",
        "detail.plosive.over": "{k} of {n} words went over {v} dB",
        "detail.plosive.over0": "None of {n} words went over {v} dB",
        "detail.sib.e":
            "On the sibilant words, the hiss of s and sh in the {b} band is {v} dB against the vowel right after it (the median of {n} sibilants). The higher the number, the more the sibilance stands out from the vowel; 0 dB means equally loud.",
        "detail.sib.n":
            "The usable bandwidth of this recording chain is only {bw} kHz, so {b} cannot be measured and there is no vowel comparison. Only the {a} level is given.",
        "detail.sib.v0":
            "No sibilant in this take had a vowel right after it, so there is no vowel comparison. Only the two band levels are given.",
        "detail.sib.lv":
            "Band levels move with gain and distance, so on their own they are neither good nor bad. They are only for comparing with last time at the same gain.",
        "detail.sib.dist":
            "After a position re-test, the sibilance row of the distance comparison uses the level at the same gain, not the “vs vowel” number here: closer to the mic the vowel grows more than the sibilance, so the vowel ratio can even rise when you move back and says nothing about distance.",
        "detail.mouth.e":
            "{n} mouth clicks per minute, counted over {s} s of recording (both word lists and the natural reading, pauses included).",
        "detail.mouth.e0": "That comes to {n} mouth clicks per minute.",
        "detail.mouth.0":
            "No mouth clicks were found in {s} s of recording (both word lists and the natural reading, pauses included).",
        "detail.mouth.none": "No mouth clicks were found in this take.",
        "detail.mouth.loud":
            "The loudest one looks only at sound above {f} kHz, where the clicks mostly are. The table gives its peak level and how far it sits above your average speech level (a negative number means below).",
        "detail.dir.none":
            "The direction check has not been run. It is an advanced step that answers one question: is the current direction the loudest and brightest.",
        "detail.n.dbfs":
            "Here dBFS is relative to digital full scale. It is not sound pressure level in dBA and cannot be compared with a sound level meter.",
        "detail.n.noise": "A signal-to-noise ratio above {hi} dB(A) counts as good, below {lo} dB(A) as bad.",
        "detail.n.hum":
            "50 Hz or 60 Hz (and multiples) is common with mains interference; steady music or machine noise in the room can look the same.",
        "detail.n.t20": "T20 is fitted on the early part of the decay curve and extrapolated to 60 dB.",
        "detail.n.sens": "Sensitivity drops for low-pitched voices, so the reading may be low.",
        "detail.n.graded":
            "The grade lines are rules of thumb, not a standard, and have not been validated as quality limits. The number is also used to compare one take with the next.",
        "detail.n.nograde":
            "This take cannot be compared against the lines, so it is not graded. The number can still be compared with the next take.",
        "detail.n.dr.lower":
            "Only a lower bound is known, and it is below the good line: the true value could be in any grade, so it is not graded. The number can still be compared with the next take.",
        "detail.ev.title": "Evidence waveform",
        "detail.ev.zoom": "Zoom {z}×",
        "detail.ev.vzoom": "Height {z}×",
        "detail.ev.reset": "Reset",
        "detail.ev.hint":
            "Ctrl + scroll wheel zooms in time, Alt (Option on a Mac) + scroll wheel zooms the height, the wheel pans. Keyboard: + zooms in, - zooms out, ↑ raises the height zoom, ↓ lowers it, ← → pan, 0 resets both. Where the height zoom cuts the waveform off at the edge, a red line marks it.",
        "detail.ev.aria": "Waveform envelope of the recording, {d} seconds long. Zoom in for detail.",
        "detail.ev.aria.ev":
            "Waveform envelope of the recording, {d} seconds long, with plosives, sibilance and mouth clicks marked along the top. Zoom in for detail.",
    },
    fr: {
        "detail.open": "Ouvrir les détails\u202f: {name}",
        "detail.stale": "Voici la mesure d’avant votre changement. Elle sera mise à jour après un nouveau test.",
        "detail.none": "Pas encore testé. Une fois le test fait, les mesures exactes s’affichent ici.",
        "detail.go": "Tester maintenant",
        "detail.dir.go": "Tester l’orientation",
        "detail.u.times": "fois",
        "detail.col.item": "Élément",
        "detail.col.abs": "Mesuré",
        "detail.col.val": "Valeur",
        "detail.col.target": "Écart au centre de la cible",
        "detail.col.speech": "Sous le niveau de la voix",
        "detail.col.floor": "Au-dessus du bruit de fond",
        "detail.col.mean": "Écart à la moyenne",
        "detail.col.peak": "Écart au niveau de la voix",
        "detail.col.loud": "Niveau",
        "detail.col.bright": "Brillance (aigus par rapport aux médiums)",
        "detail.r.tp": "True peak, point le plus fort",
        "detail.r.sp": "Crête d’échantillon",
        "detail.r.clip": "Écrêtages numériques",
        "detail.r.flat": "Crêtes aplaties",
        "detail.r.nA": "Bruit de fond, pondération A",
        "detail.r.nU": "Bruit de fond, non pondéré",
        "detail.r.f1": "Fréquence principale",
        "detail.r.fh": "Harmonique le plus élevé",
        "detail.r.share": "Part de l’énergie du bruit (indicatif)",
        "detail.r.avg": "T20 moyen",
        "detail.r.band": "Bande {hz}",
        "detail.r.dr": "D/R",
        "detail.r.pmax": "Pop le plus fort, au-dessus de la voyelle du même mot",
        "detail.r.count": "Détecté",
        "detail.r.vowel": "{b} par rapport à la voyelle",
        "detail.r.lv": "Niveau {b} (bruit de fond retiré)",
        "detail.r.secs": "Durée analysée",
        "detail.r.bw": "Bande passante utile",
        "detail.r.rate": "Par minute",
        "detail.r.loud": "Bruit le plus fort (au-dessus de {f}\u00a0kHz seulement)",
        "detail.level.e":
            "Le passage le plus fort est à {v}\u00a0dBTP. La plage cible va de {lo} à {hi}\u00a0dBTP, centrée sur {c}\u00a0dBTP.",
        "detail.level.e0": "Le passage le plus fort est à {v}\u00a0dBTP.",
        "detail.noise.e": "Le niveau de votre voix se situe {v}\u00a0dB(A) au-dessus du bruit de fond.",
        "detail.hum.e":
            "Le pic à {f}\u00a0Hz est {v}\u00a0dB au-dessus du bruit de fond. Il contient environ {p}\u00a0% de l’énergie du bruit, ce qui n’est qu’une indication. Cela ressemble à une interférence du secteur, mais ce n’est qu’une hypothèse\u202f: cherchez vous-même la source.",
        "detail.hum.none": "Aucun ronflement net n’a été trouvé.",
        "detail.room.e": "Le son met {v}\u00a0s à s’éteindre. C’est la moyenne des T20 des bandes médiums.",
        "detail.room.none": "Cette prise n’a donné aucun T20 exploitable. La raison est indiquée ci-dessous.",
        "detail.dr.e":
            "Le son direct est {v}\u00a0dB au-dessus du son réverbéré. Un nombre plus grand veut dire que vous êtes plus près, ou que la pièce est plus sèche.",
        "detail.plosive.e":
            "Le pop le plus fort\u202f: sur les mots à plosives, le choc grave le plus fort est {v}\u00a0dB au-dessus de la voyelle du même mot.",
        "detail.plosive.over": "Mots au-dessus de {v}\u00a0dB\u202f: {k} sur {n}",
        "detail.plosive.over0": "Aucun des {n} mots ne dépasse {v}\u00a0dB",
        "detail.sib.e":
            "Sur les mots à sibilantes, le sifflement des s et des ch dans la bande {b} est à {v}\u00a0dB par rapport à la voyelle qui suit (médiane de {n} sibilantes). Plus le nombre est grand, plus la sibilante ressort par rapport à la voyelle\u202f; 0\u00a0dB veut dire aussi fort.",
        "detail.sib.n":
            "La bande passante utile de cette chaîne d’enregistrement n’est que de {bw}\u00a0kHz\u202f: {b} ne peut pas être mesuré et il n’y a pas de comparaison avec la voyelle. Seul le niveau {a} est donné.",
        "detail.sib.v0":
            "Aucune sibilante de cette prise n’était suivie d’une voyelle\u202f: pas de comparaison avec la voyelle. Seuls les niveaux des deux bandes sont donnés.",
        "detail.sib.lv":
            "Les niveaux de bande varient avec le gain et la distance\u202f: pris seuls, ils ne sont ni bons ni mauvais. Ils servent seulement à comparer avec la fois précédente, au même gain.",
        "detail.sib.dist":
            "Après un nouveau test de position, la ligne des sibilantes de la comparaison de distance utilise le niveau au même gain, et non le chiffre «\u202fpar rapport à la voyelle\u202f» d’ici\u202f: plus vous êtes près du micro, plus la voyelle monte par rapport à la sibilante, donc le rapport à la voyelle peut même augmenter quand vous reculez et ne dit rien de la distance.",
        "detail.mouth.e":
            "Bruits buccaux par minute\u202f: {n}, comptés sur {s}\u00a0s d’enregistrement (les deux listes de mots et la lecture naturelle, pauses comprises).",
        "detail.mouth.e0": "Bruits buccaux par minute\u202f: {n}.",
        "detail.mouth.0":
            "Aucun bruit buccal trouvé sur {s}\u00a0s d’enregistrement (les deux listes de mots et la lecture naturelle, pauses comprises).",
        "detail.mouth.none": "Aucun bruit buccal trouvé dans cette prise.",
        "detail.mouth.loud":
            "Pour le bruit buccal le plus fort, seul le son au-dessus de {f}\u00a0kHz compte\u202f: c’est là que se trouvent surtout les bruits buccaux. Le tableau donne son niveau de crête et de combien il dépasse le niveau moyen de votre voix (un nombre négatif veut dire en dessous).",
        "detail.dir.none":
            "La vérification d’orientation n’a pas été lancée. C’est une étape avancée qui répond à une seule question\u202f: l’orientation actuelle donne-t-elle le son le plus fort et le plus brillant\u202f?",
        "detail.n.dbfs":
            "Ici, la valeur en dBFS est relative à la pleine échelle numérique. Ce n’est pas un niveau de pression acoustique en dBA\u202f: on ne peut pas la comparer à la mesure d’un sonomètre.",
        "detail.n.noise":
            "Un rapport signal/bruit supérieur à {hi}\u00a0dB(A) est classé «\u202fbien\u202f», inférieur à {lo}\u00a0dB(A) «\u202fmédiocre\u202f».",
        "detail.n.hum":
            "50\u00a0Hz ou 60\u00a0Hz (et leurs multiples) sont courants dans les interférences du secteur\u202f; une musique stable ou un bruit de machine dans la pièce peuvent aussi y ressembler.",
        "detail.n.t20":
            "Le T20 est ajusté sur le début de la courbe de décroissance, puis extrapolé jusqu’à 60\u00a0dB.",
        "detail.n.sens": "La sensibilité baisse pour les voix graves\u202f: la mesure peut être trop basse.",
        "detail.n.graded":
            "Les seuils sont des repères empiriques, pas une norme, et n’ont pas été validés comme limites de qualité. Le nombre sert aussi à comparer une prise à la suivante.",
        "detail.n.nograde":
            "Cette prise ne peut pas être comparée aux seuils\u202f: elle n’est donc pas classée. Le nombre peut toujours servir à la comparer à la prise suivante.",
        "detail.n.dr.lower":
            "Seule une borne inférieure est connue, et elle est sous le seuil «\u202fbien\u202f»\u202f: la vraie valeur pourrait être dans n’importe quel niveau, donc rien n’est classé. Le nombre peut toujours servir à la comparer à la prise suivante.",
        "detail.ev.title": "Forme d’onde annotée",
        "detail.ev.zoom": "Zoom {z}×",
        "detail.ev.vzoom": "Hauteur {z}×",
        "detail.ev.reset": "Réinitialiser",
        "detail.ev.hint":
            "Ctrl + molette zoome dans le temps, Alt (Option sur Mac) + molette zoome en hauteur, la molette fait défiler. Clavier\u202f: + zoome, - dézoome, ↑ augmente le zoom en hauteur, ↓ le diminue, ← → font défiler, 0 réinitialise les deux. Là où le zoom en hauteur coupe la forme d’onde au bord, une ligne rouge l’indique.",
        "detail.ev.aria":
            "Enveloppe de la forme d’onde de l’enregistrement, durée {d}\u00a0s. Zoomez pour voir le détail.",
        "detail.ev.aria.ev":
            "Enveloppe de la forme d’onde de l’enregistrement, durée {d}\u00a0s, avec les plosives, sibilantes et bruits buccaux repérés en haut. Zoomez pour voir le détail.",
    },
};
