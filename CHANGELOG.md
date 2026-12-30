<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# Changelog

All notable changes are recorded here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/). Each release also gets a bilingual (English and Chinese) note on
its GitHub release page.

## [Unreleased]

There is no release yet. The first one will be `0.1.0`. Work so far:

### Added

- When the gain has not been tested, is out of date, too low, too high or clipped, the Noise floor, Room reverb and Distance steps now open on a warning page before their preparation page, with "Adjust the gain" and "Continue anyway"; the step bar shows a small lock on them. The warning is amber when the gain has not been tested or is out of date, and red when the result itself is too low, too high or clipped. The gain result page shows the same warning. Noise floor, room reverb and distance (D/R) results measured with such a gain turn gray: the result pages keep the verdict and the number and give the reason at the bottom of the card ("Uncertain: gain too low"), while the report, the details and the copied text mark them "Uncertain". They stay marked after the gain is fixed until they are measured again, also in a reopened project. The bridge's `nav` gains `gainAck` and `steps.*` gains `badGain`, which is stored with the project ([contract change](docs/contract-changes/20261223-gain-lock.md)).
- The first time you open the Mic direction step, a violet card now says that the step is optional, with "Skip, go to gain" and "Test the mic direction", before the preparation page. It appears once per plug-in instance, and not when the step already has a result or when you ask for the test from the report or a card's details. The bridge's `nav` gains `dirSeen` ([contract change](docs/contract-changes/20261223-direction-intro.md)). The button on the report's Mic direction card now just says "Test now".
- The first time the plug-in window opens, it asks for the interface language before anything else: three rows (中文, English, Français), each written in its own language, with the system language preselected (English when the system language is none of the three). Enter or Esc takes the preselected row, the arrow keys move between rows, and the first-launch guide opens afterwards in the chosen language. The language switch in the top-right corner still changes it at any time. The bridge snapshot gains `langChosen` ([contract change](docs/contract-changes/20261218-first-run-lang.md)).
- Clicking "I changed the gain", "I moved my position" or "I changed the room" on the report now opens a dialog that says what was noted and which results are now out of date, with "Re-test these now" (re-tests those steps) and "Later".
- The input meter now also marks the loudest plosive and the loudest sibilant from the Distance step, as dots outside the tube next to the mouth-click dot. Both are absolute peak levels measured during analysis: the unfiltered sample peak of the heaviest plosive, and the sample peak of the loudest sibilant above 3 kHz. The bridge and saved projects carry them as `loudestDbfs`; projects saved by older versions show no dots until the step is run again ([contract change](docs/contract-changes/20261206-meter-plosive-sibilance-peaks.md)).
- Show a gentle note when voice highs are rated normal but sound dark. The note uses a −26 dB spectral ratio threshold, below which fewer than 1% of unfiltered natural voices fell in corpus simulations ([contract change](docs/contract-changes/20261206-voice-hf-dark-hint.md)).

- Show missing lows in the voice spectrum with pale-red shading, a dashed cutoff marker, and localized guidance on Connect, Distance, the report, and the input meter.

- Added independent voice low-cut detection to bandwidth results, with cutoff and fundamental-frequency estimates, spectrum shading, and project-state support. Above 96 kHz, a longer analysis window preserves low-frequency resolution, and unavailable results distinguish unsupported sample rates, short inputs, and invalid samples.

- Added Speech and Singing presets and seven selectable checks to the Record page. Each selected item shows its result and tolerance. Changing the selection immediately rechecks the latest take against the existing reference. Selections are saved with the project.
- Distance checks use level and low-frequency changes. Pitch and reading speed have individual tolerances. Singing shares the speech thresholds pending calibration with singing recordings.

- A 20 Hz–20 kHz 1/3-octave voice spectrum chart (showing voice and noise-floor curves, green/red per-band shading, and an
  approximate cutoff marker) on the Connect page, Distance results, and report details, together with localized copy in
  Chinese, English, and French for high-frequency anomalies (10–16 kHz) and voice cutoff frequencies.
- A standalone reference-phrase page for capturing two reference takes and checking the microphone setup between recordings.
  Read once or loop, with tolerance gauges and gain or distance advice, in Chinese, English, and French.
- Reference-phrase session, bridge, and project-state support: standalone two-take reference capture (3 s of silence with the
  first 0.3 s dropped via `phrase.silence_drop_s`, followed by 1–15 s of speech). Only manual speech stop drops the tail via
  `session.click_guard_s`; speech can also end automatically after ~1 s of trailing silence. The reference is saved when both
  takes align and no change was reported during capture. The feature also adds a
  continuous comparison loop updating `results.phrase` after every take without affecting the main workflow steps or report
  completion. Reference features are stored quantized in a new `PHRF` project-state chunk alongside the latest `RSLT` phrase
  section, with preview mock scenarios for UI development.
- The noise-floor results show the high-frequency limit and an illustration of the noise spectrum. When a cutoff is detected,
  the input card and report prompt users to check the input device and sample rate.
- Reference-phrase analysis aligns a reading with two references and reports consistency and measured differences.
  Gain and distance hints require reliable quiet segments, and distance hints also require a supporting spectral change.
  Missing speech level or spectral ratios make the result inconclusive unless another measured difference exceeds its tolerance.
  Pitch and room readings are informational. Thresholds await calibration on recordings.
- Recording-chain high-frequency cutoff check. The noise-floor step gives the result, and reading in the distance step can
  add a warning. The bridge snapshot includes the result, and the plugin saves it with the project.
- Analysis core (no JUCE dependency, double precision): peak, true peak and clipping; noise floor; mains hum; channel check on
  stereo tracks; room reverberation (T20); direct-to-room ratio at the recording position; direction check; plosives,
  sibilance and mouth noise; and the choice of "the one thing worth changing first".
- Distance is a before/after comparison, not a scale: the first time there is only a weak "maybe too far" hint, and after a retest
  at another position the direct-to-room ratio, plosives and sibilance are compared with last time.
- Three grades (good, fair, poor) for the direct-to-room ratio, plosives, sibilance and mouth noise, each against two lines that
  are rules of thumb, not a standard. A poor card gives a short tip, and the top of the report no longer says you are ready to
  record while one is poor; these four never become the one thing to change first. Plosives are graded on the heaviest single
  pop, but poor needs at least two words over the poor line (one alone is fair), and the card counts the words over the line. A recommended distance by microphone type.
- Readings that no longer depend on where the analysis window starts: mouth noise, plosives, sibilance and the direction levels.
  A plosive needs a real vowel after its onset, so a low thump with only room noise behind it is not counted as a syllable.
- Every threshold carries a state (pending, synthetic, calibrated) and its evidence; `docs/ALGORITHMS.md` explains each reading,
  the limits of the real recordings behind it, and lists the thresholds, generated from `thresholds.json`.
- Plug-in: VST3 for Windows and macOS, Audio Unit for macOS, with bit-for-bit pass-through. Tests do not run while the host
  renders offline. A host-test build option writes counters to a JSON file; releases do not contain it.
- French plug-in window: every string of the window, the in-app guide and the native fallback panel, using "vous". The language
  switch gets a third button; the first launch picks French when the system language is French. Numbers use a decimal comma and a
  no-break space before units, through one shared formatter, and the text follows French punctuation (a narrow no-break space
  before `:`, `;`, `?`, `!` and inside « »). The bridge accepts `"fr"` for `setLang` and stores it as the global default;
  see `docs/contract-changes/20261130-french-ui.md`. The line at the top of the report that says when the saved results were
  measured is in French too, with the date written in French ("30 novembre à 14:05", "1er décembre", a range as "du … au …").
  The French text has not been reviewed by a native speaker, and the installer and the user guide are not translated.
- Plug-in window (English, Simplified Chinese and French): the step bar and stacked cards, the level meter with result marks, the
  large-type mode for testing from a distance, the report with retest and "last time → now", the detail view with evidence
  waveforms (Ctrl + wheel zooms in time; Alt or Option + wheel, or the up and down arrow keys, zoom the height), and a
  seven-step in-app guide that opens once on first launch.
- Report: each item can be retested on its own, from a small retest button in the top-right corner of its card or from the
  button at the bottom of its detail, which is now there for every card with a result (it used to appear only on stale cards
  and on cards that needed a retest). The distance card has no retest button. The button reruns the whole step that produced
  the card and names that step, so the four position cards say "Re-test position" and noise and hum say "Re-test noise floor", or
  "Re-test gain and noise floor" when the gain step has to run first. When the step is done, the report shows last time → now.
  Direction opens its preparation page first and also returns to the report when done. The English name of the
  direct-to-room card is shortened to "Voice/room D/R" so the button fits beside it.
- Test results are saved with the DAW project (the plug-in state; format in `docs/contracts/STATE.md`): the numbers and verdicts,
  last time → now, the step states, which cards are stale, the microphone type, the evidence envelopes and the page the window was
  on, but no audio. Reopen the project and the report is still there, with a line at the top saying these are the saved results and
  when they were measured (the range of dates when the steps were done on different days); the window opens on the page you were on
  when the project was saved (only the page: a retest that was under way is not resumed), or on Connect when none was saved or this
  version does not know it. After a test the plug-in tells the host that the project
  changed, so the host asks to save on close (not in the macOS Audio Unit). If the project now runs at another sample rate or
  channel count, the affected cards are marked stale. A state saved by a newer version, including one that uses a value this
  version does not know, is not read and is written back unchanged.
- Opening screen of the plug-in window: until the page draws its first frame, the plug-in paints the page's own purple-to-pink
  gradient with its three soft halos, instead of a pale grey that looked like a white window. A page smoke test checks that its
  colours, angle and halo positions match the page's design tokens.
- Offline fonts for the window: subsets of Space Grotesk, Source Sans 3 (Miciri Sans), DM Mono (Miciri Mono) and Noto Sans SC under
  the SIL Open Font License, compiled into the plug-in. They are rebuilt by `scripts/fetch_fonts.py` and checked by the local checks.
- Installers and zips: Windows installer (with a Simplified Chinese wizard) and zip, macOS package and zip. All unsigned.
- Documentation: README (English and Chinese), user guide, privacy page, known issues, third-party notices with the full
  license texts that the binaries need.
- Local checks and CI: formatting, license and privacy checks, a golden-data test for the analysis, a page smoke test with
  an accessibility scan.
- Tools: `miciri-analyze` prints the continuous readings of a WAV file, with `--mode` for the room, direct-to-room ratio,
  plosives, sibilance, mouth noise and direction. The host-test build can run the test steps from a script and write the readings
  of each step to a file ([docs/HOST_PROBE.md](docs/HOST_PROBE.md)); releases do not contain it.

### Changed

- The report heading, the red note on the Noise floor result page and the note on the report's Noise floor card now use the same word for the gain as the Gain card: low or too low, high or too high. Before, a gain that was too low was called low there, and one that was too high was called high. The heading now asks you to raise or lower the input gain instead of the input volume.
- Wording after the maintainer's final review of the strings. In Chinese, low gain is now written 偏低 instead of 偏小. The language page, Connect, the report and the Record page also have small wording changes; English and French follow where the meaning changed.
- When no audio is arriving, the report no longer shows the Next: Record button, because you need to go back to the Connect page first.
- The folded Direction card shows only the result, such as Aimed correctly, without repeating the step name. The two mains-hum explanations no longer start by calling the noise floor good or fair, which could contradict the rating.
- English and French labels and headings use Source Sans 3. Readings and their units use DM Mono. Small headings keep their original case.
- Connect now asks you to turn on input monitoring for the track in your host. Connect and the Gain preparation page explain why you should stay in your usual recording position and keep the mic, stand and gain knob steady once the gain is set.
- Before each of the four mic directions starts, the large display tells you not to worry about the countdown: read at a normal pace, and it is fine not to finish.
- The Gain recording screen shows "Wahahahahahahaha!" in large type and suggests singing or reading your own material. The example appears only during recording.
- When gain is low, the Noise floor card turns gray and keeps the measured value. On the result page it still shows the verdict, and the line at the bottom of the card reads "Uncertain: gain low"; on the report the card says "Uncertain" in both places. A red warning on the result page says that the noise floor may rise once the gain is set properly, and points to "Re-test gain and noise floor". The report keeps the same conclusion and priorities, adds a red warning to the top card, and no longer says gain and noise floor are in range.
- On the Record page, larger buttons explain how many times to read the example, and Continuous check starts with one click.
- The Speech preset now selects all seven checks, including reading speed, and is what new projects start with. A selection already saved in a project is kept as it is, so the earlier Speech selection without reading speed shows as Custom ([contract change](docs/contract-changes/20261223-phrase-speech-rate.md)).
- Re-tests started from the report now stop on each step's result page with a "Continue re-testing: next step" or "Back to the report" button, instead of moving on by themselves; closing and reopening the window while stopped there keeps the button.
- The target level text beside the input meter moved slightly to the right, so a result marker at the same height no longer covers its minus sign.
- The Chinese name next to the title is now 見切り (written in Japanese, meaning "judging the distance"), replacing 见切.
- The large-type remote mode now uses the main window's pink-and-lavender gradient with two soft lights instead of a flat colour.
  The success and error screens are a green or red tint over the same gradient, and text keeps a contrast of at least 7:1
  on every screen.
- Hover notes are now drawn by the plug-in instead of the system tooltip: a small ink-coloured box, lavender inside
  the report's distance card, with an arrow at the spot you pointed to. The wording and screen-reader text are unchanged.
- Distance results: the right column lists at most two suggestions. "Move a little closer" always comes first and the
  rest follow the card order, as in the report. When there are more, an unnumbered line below says how many more
  there are and points to the red cards in the report: each of those suggestions is in the details of its red (poor)
  card there. The "you may be far from the mic" note is shortened to "You may be a bit far from the mic. Just a
  reminder." The column now also uses its tighter spacing whenever it lists suggestions. Together, with zero to four
  suggestions and any voice finding, the column no longer needs scrolling and the suggested distance stays in view in
  Chinese, English, and French. Screen readers now read the full voice findings in the column's red bar instead of
  the short sentences shown on screen; hovering over the bar still shows the full findings.
- Connect page and Distance results: the voice high- and low-frequency findings are no longer plain text. Problems
  (dark highs, high-frequency anomaly, missing highs, missing lows) appear in a red warning bar; "the highs could not be
  checked" notes are not a problem and appear in an amber bar. Each color gets one bar, in the order of the findings,
  and findings of the same color share it, one per line. "High frequencies in your voice look normal" stays plain text
  above the bars. When an amber and a red bar appear together on the Connect page, the voice spectrum is drawn a little
  shorter so the buttons stay on the card. The Distance page's right column also holds the suggestions, the voice
  spectrum and the suggested distance, so its red bar states each problem in one short sentence, such as "Your voice
  clearly lacks lows below about 300 Hz."; hovering over the bar shows the full findings, and missing highs,
  high-frequency anomalies and missing lows are also described in full at the top of the report. While that column
  shows a bar it uses compact padding and tighter spacing. The voice spectrum keeps its height. The Connect page
  wording and the screen-reader announcement are unchanged.
- Input meter: the mouth-click, plosive and sibilance dots are all absolute levels from the same Distance run, so they expire together whenever that run's sibilance result expires, for example after you report a gain change. The meter now checks this on the dots themselves instead of relying only on the Distance step's status. In the plug-in the three dots already expired together, because a gain change marks the whole Distance step as expired; the bridge contract wrongly said that the plosive and mouth-click dots stay as they were, and is corrected. The plosive and mouth-click results, their cards and the report stay as they were ([contract change](docs/contract-changes/20261207-meter-dots-stale-after-gain.md)).
- Report: the distance card leads with its conclusion: an icon, one word (Closer, Farther, Consistent, Mixed, Not comparable,
  Not compared) and a short note such as "2/3 readings agree" or "Adjust position, then re-test". On the ruler, "Last" and "Now" are
  written on the dots with an arrow from last to now, replacing the "dashed last · solid now" legend; hovering over the ruler
  says "Near on the left, far on the right; shows relative distance". The three readings are
  compact chips (name, arrow, dB, or a dash before there is anything to compare); their full names, what they measure and
  why a reading cannot be compared are in the hover note and the screen-reader text, which also keeps the full sentence.
  The recommended distance is one chip, "Suggested 15 cm" with its range. The "maybe too far" hint is a short amber tag and
  line, with the full sentence on hover. The card uses light lavender gradients, a mauve for farther, and amber only for that
  hint. Chinese, English, and French changed together.
- Record page: a check that is on is now a whiter glass button with a thin lavender-to-pink gradient ring, a faint
  violet-pink glow, deep violet text and a filled violet-to-pink dot, instead of solid deep violet with white text. The
  Speech and Singing switch uses the same look, and the locked last item has a dashed mauve border.
- The voice low- and high-frequency notices now say that almost none of the voice comes through below or above the
  estimated frequency, instead of "almost no sound", since these checks look at the voice itself.
- Record page: the items to assess are now glass toggle buttons; when on, a button lights up and its indicator dot fills
  in, so it stands out from the glass of the buttons that are off (the last one left on is locked and shows a small lock). Speech and Singing
  form a segmented control, and a small read-only "Custom" tag appears when the selection matches neither preset. Every
  selected item now draws its pass range and where this take landed, using the same scale as before (zero in the middle,
  ±1× tolerance in green, ends at ±2×, an arrow when off the end). Reading speed is drawn on a log2 scale. Distance uses
  the same one-line scale for the level difference: a side beyond the threshold is drawn as a failing area only when
  this take's change in lows went past its threshold in the same direction, and is otherwise drawn as a lighter striped
  pass area that a legend under the results explains, so the dot lands in a failing area exactly when the take counts
  as moved. The ends of the scale carry no text; whether to move closer or farther is said by the hint at the top of the
  results. When a result is out of date because the settings changed, each row reads "Not tested" instead of Pass or
  Fail. Hovering over a row,
  or moving to it with Tab, lifts it slightly and shows the exact value and pass range (Esc hides it); the always-visible tolerance line
  moved into that popover. The pitch hint now says to turn Pitch off instead of unchecking it. Chinese, English, and
  French changed together.
- Wording after the maintainer's review of the new strings: the input pill's hint for a cutoff found in the noise floor
  names call mode instead of Bluetooth or phone mode; the audio-path notices without a frequency, and the noise-floor
  cutoff line, use the same word order as the ones with one ("… seem to be cut off in the audio path"); the low-cut hint
  says a built-in low-cut filter is the common cause; on the Record page the check list is titled "Items to assess", a
  check without a result reads "Not recognized", and the pitch hint was reworded. Chinese, English, and French changed
  together.
- The high-frequency anomaly and audio-path notices now ask you to check the connection type instead of naming
  Bluetooth, and the cutoff lines read "above about N kHz they seem to be cut off in the audio path". The Connect page
  asks you to pause briefly before and after reading, and the Record page suggests making the report's adjustments
  before building a reference. Chinese, English, and French changed together.
- Reference-phrase ("Record" page): removed the 3-second pre-take silence segment so every take starts directly in speech
  (moving the 0.3 s `phrase.silence_drop_s` click guard to the start of each speech take), removed gain-change detection and
  noise-floor comparison (distance hints now rely on level plus low/high spectral support alone), and switched reference
  building and comparison to the full-window large-type view with consistency and "do not touch the gain knob" reminders,
  returning directly to the Record page when finished. Bumped `BRIDGE_API_VERSION` to 6 while preserving `STATE` ABI 1
  compatibility for previously saved references and results.
- Voice high-frequency analysis now detects steep low-pass cutoffs from both the pause noise floor (path) and the speech spectrum (mic): cutoffs below 10 kHz report missing highs even without sibilants, and 10–16 kHz cutoffs report a dedicated high-frequency anomaly (`cutoff`, cause `path` or `mic`). The bridge snapshot and project state now include the 30-band 1/3-octave voice/noise spectrum, per-band tones, cutoff frequency, and lacking-from frequency.
- Connect step: Miciri no longer starts listening automatically when the window opens or while on other pages. The Connect
  page now uses the preparation layout with a **Start** button; pressing **Start**, **Please read it again**, or **Check again**
  immediately switches to the large-type reading view showing the example sentence, countdown, level meter and Cancel button,
  then returns to the Connect result view when the round finishes.
- Reference-phrase entry: added a **Record** item after **Report** in the step bar so the reference-phrase page is always
  reachable, replaced the conditional "Set reference" button on the report with a **Next: Record** button,
  and added a reminder on the reference-phrase page when no reference exists and the report still has items to fix.
- Reworded the high-frequency hints (a cutoff is now described as being in the audio path), and the connect step’s
  test sentence is now called the example sentence.
- High frequencies are now judged from the voice. The connect step asks for a short test sentence (it can be read again),
  and the reading in the distance step checks again. A noise floor that looks complete no longer counts as normal: the
  noise-floor cliff reports a path cutoff only when the voice gives no result, and helps tell a path cutoff from the mic.
  The report and the level card point out clearly missing high frequencies; the detail view lists the readings. Mics that
  roll off gently (many dynamics, off-axis, something in front of the mic) are not detected.
- Updated interface copy following the maintainers’ third review, replaced the English and French reference phrases,
  displayed reading speed as a percentage, and revised the privacy wording.
- Report: the distance ruler and its three readings (D/R, plosives, sibilance) are always shown. Before there is a
  before/after comparison they show an empty track, a dash for each reading and a short note to move and retest.
- Step order: Mic direction (optional) now comes right after Connect and before Gain (Connect, Mic direction, Gain, Noise floor,
  Room reverb, Distance, Report), in the step bar, the "Step n of 7" line, the cards above and below, "Next" and the report's cards.
  It compares the level of the four directions with each other, so it is best done before the gain is set, and skipping it
  goes straight to Gain; not testing it is not a problem and never becomes the one thing to change first. The Connect page's button
  is now "Next: Mic direction (optional)" (still "Start the gain test" with a headset, which has no direction step). The step ids,
  and the page names saved with a project, do not change, so a project saved before reads back as it was.
- Mic direction gets a level guard, because it now runs before the gain is checked. If a take in any direction clipped (or its true
  peak is too high), or the take facing the front is too quiet or cannot be told from its own quiet moments, the result is
  inconclusive with the reason "The recording clipped" or "The voice was too quiet", instead of comparing the four directions.
  The result page offers "Go to gain" and "Re-test", and the card, report and details name the reason. New retest reason
  `too-quiet` and new starting thresholds `direction.quiet_percentile`, `guard_min_level_dbfs`, `guard_min_over_quiet_db` and
  `guard_quiet_check_below_dbfs` (all pending, to be calibrated on real recordings; the own-quiet check only applies below
  the last one, so continuous reading at a normal level is not called too quiet); see `docs/contract-changes/20261130-direction-first.md`.
- Window wording revised after the maintainer's review (first batch; the later pages are still being reviewed). Chinese: the
  steps are now called 连接 and 底噪 (they were 接通 and 安静), shown in the step bar, buttons, report and guide; English calls the
  second one "Noise floor" (it was "Quiet") and French "Bruit de fond" (it was "Silence"). The two sides of a stereo track are
  always the left and right channel (左声道 and 右声道, never 路 or 通道; French "canal" instead of "voie"). The text no longer assumes
  the user is singing: it says to use your voice (发声), and "where you record" instead of "where you sing". Chinese writes
  "峰值" instead of "真峰值" (English and French keep "True peak"; the detail view, which also shows the sample peak, keeps the
  distinction). On a step's own result page the retest button and the "after adjusting" line say "Re-test" without the step name;
  the report, the detail view and the report's advice still name the step ("Re-test gain", "Re-test noise floor"), as before.
  Other wording follows the review: status words (未开始, 进行中), the about box (a free plugin under the GPL, with no warranty,
  and a new line "© 2026 Synchain" above it, the same in all three languages), the footer, the connect page and its diagnoses,
  the gain page and the input panel. Four terms are now one word each: the level range is the "target range" (目标区间; French
  "plage cible"; it was 目标区 and 目标区域, "target zone" and "zone cible"), the microphone is 话筒 and never 麦克风, the meter is
  the "level meter" (电平表; it was also called 电平条 and "level bar" in the guide), and a complete sentence ends with a full
  stop while buttons, titles, pills, labels and short hints do not.
- Window wording revised after the maintainer's second review, in all three languages. Steps and results are named for what they
  measure: the room step is 房混 ("Room reverb", French "Réverb"; the word 房间 now only means the actual room), the position
  step is 距离 ("Distance"), and the direction step is 指向 ("Mic direction", French "Orientation"), which is now "optional"
  (可选, it was "advanced"). Chinese reads aloud with 朗读 (it was 念) and calls the word lists "material" (素材). The grade words are
  优秀 and 良好 (the top grade is Excellent in all three languages), 房混较大 and 房混严重, 无法得出结论, 指向正确 and
  话筒可能指向错误. The hum lines say how far a peak stands above the background noise (背景噪声), the waveform is the sample
  waveform and the plosive reading takes the most prominent sample, and A-weighting has a one-line explanation. The long note about the
  distance comparison was removed from the sibilance detail, and the native fallback panel text was reworded as well. One clap before
  the claps end by themselves, the large-type page now says "It finishes by itself once enough audio is collected" ("It moves on by itself
  once the measurement is done" for the light claps), and when Finish is already available the line below says "We already have the audio
  we need. Press Finish to stop early."
- You start and finish each part of a test step. The Start button on the preparation page starts the first part; every later
  part waits for Start, with no countdown and no time limit on the wait. Finish becomes available once the part has the minimum
  it needs (for example a few seconds of voice, a few good claps, or six syllables of a word list), so a word list can end as soon
  as it is read, and each of the four directions is started and finished by hand. A part still ends by itself at its old time
  limit, and a part that has to be redone goes back to waiting instead of restarting after a countdown. A short stretch right
  after Start and right before Finish is left out of the analysis, so the mouse click is not taken for a mouth click or a clap.
  The host-test probe keeps the automatic timeline.
- The light claps of the position step are no longer timed when you start and finish parts yourself. The part keeps listening,
  so you can walk back to where you record after pressing Start; every clap gets feedback on the spot (valid, clap softer, not
  measured), and the part moves on to the word list by itself once it has three valid claps. A clap that clipped no longer
  sends the whole part back at the end: it just does not count. Only if there are still fewer than two valid claps after
  20 seconds (`session.soft_clap_max_s`, new) does the part go back to waiting.
- The room claps and the light claps show the count of valid claps as the big number instead of a countdown. One clap before they
  end by themselves they say "one more and it finishes (moves on) by itself", with a line below that Finish is available now if
  you can't get one more, instead of "that is enough, press Finish".
- Room claps and light claps: a clap shown on screen is never taken back, moved or judged again when louder claps follow, and the
  count and the automatic finish follow what is shown. With a speech level from the gain step, a clap must also peak above that
  level plus `clap.voice_rel_db` (new, pending), so a mouse click or footsteps before the first clap no longer show up as a clap
  that was too soft.
- Natural reading in the position step, when you start and finish parts yourself, lasts 30 seconds (`session.natural_read_s`,
  new) and ends by itself. The passage is longer, and you read it again from the top until time is up. Finish becomes available
  after 20 seconds of voice (`session.natural_min_voice_s`, was 8). The host-test probe keeps 15 seconds.
- Direction step: from the second direction on, Back one goes back to the previous direction, before or during a take, and
  throws away both takes; the prompt says which side should face you, not how to turn. After the fourth direction the step stops
  on "All four directions are done": Done analyses, Redo the last one says it again in place. The confirming pair works the
  same way, and each of its takes says which take it is and which side should face you. Every direction page, and the preparation page, reminds you to keep the distance from your mouth and the voice level
  of the first direction. Bridge version 4.
- Direction step: the first direction also waits for Start, so you can sit back and set the microphone after the preparation page.
  Directions are named by which side of the microphone faces you (front, side, back, other side), each a further quarter turn the
  same way, instead of by angles. The number on the direction card is always positive: when the direction is right, it is how much
  louder it is than the loudest other direction; otherwise the card says which side is louder and by how much. It is the same
  difference the radar shows (first pass); a repeat that confirmed it only adds "confirmed by a repeat".
- Sibilance card: its number is now "6–12 kHz vs vowel", the value it is graded on. The absolute levels of
  the 3–6 kHz and 6–12 kHz bands, which only compare with an earlier test at the same gain, are now only in the details, and
  "last time → now" on the card compares the same number as the card shows.
- Mouth-click card: it says how many seconds of recording the rate per minute was counted over (both word lists and the natural
  reading, pauses included). The loudest click, measured above 2 kHz, is now only in the details, where it is given against your average speech
  level; the details used to call that level the speech peak.
- The distance card names what each reading compares (in each reading's hover note): plosives take the heaviest pop, and
  sibilance compares the 6–12 kHz level (3–6 kHz when the high band is off) at the same gain, not the ratio to the vowel. The sibilance details say why: closer to the
  mic the vowel grows more than the hiss, so the ratio can even rise when you move back.
- Bridge API version 3: the position readings carry their grade, the old reference flags and reference values are gone, and the
  snapshot gives the two lines of each grade instead.
- Small text in the plug-in window is easier to read. On the light glass, text of 11.5 px or less and the steps of the step
  bar that are not the current one are drawn at weight 500 instead of 400. In Chinese that covers all of it: labels, the
  mic-type and zoom pickers, status pills, chips, meter scale and marks, card notes, small secondary buttons and the footer.
  In English and French, small labels, pickers, pills, chips and meter scales use at least weight 500 on light surfaces.
  The small labels and the values of the two pickers are one step darker.
- The embedded body font (Miciri Sans) is now a variable font with weights 400 to 600, so English text that asks for medium
  or semibold is drawn with real glyphs; before, every weight looked like 400. In the detail view this makes the highlighted
  entry of the evidence legend semibold in English, as it already was in Chinese.
- Miciri Mono ships as two static files, Regular (400) and Medium (500).
- Opening the plug-in window again puts you back on the page you left (a step or the report), instead of always starting at
  Connect. The page is reported to the plug-in each time it changes and kept with it, so closing the window loses nothing; a
  plug-in that has never been opened starts at Connect, and a project you load again opens on the page saved with it (see the
  saved results above). A retest started from the report (a card's retest button, "Re-run these tests", or a queued "Re-test gain and quiet")
  that is still running when you close the window is still running when you open it, and when it finishes you go back to the
  report as before; if it finished while the window was closed, you land on the next step to re-test, or on the report. If the
  signal is not fine when you open the window, you stay on the page you left; its Start button is locked as before, with the
  reason and a button back to Connect. New bridge function `setNav` and snapshot field `nav`
  ([contract change](docs/contract-changes/20261130-reopen-page.md)).

### Fixed

- When the page inside the plug-in window disappeared while the window was open, the window could stay white; we saw this once on macOS and have not found out why. The plug-in now notices when the web process ends (macOS), when the page turns blank and when it stops answering. It shows the placeholder background, loads the page again and returns to the page you were on. A measurement in progress is not interrupted. When this happens three times within a minute, the window shows the explanation panel with a Retry button instead. The page that caused it is closed, so a hung page does not keep using the processor behind the panel. The panel's diagnostics and the log say how often the page was lost and why.
- When the host blocked its UI thread for a long time while the plug-in window was opening, the window could show the explanation panel before the page had a chance to load. That time no longer counts towards the start-up limit.
- On macOS, the window now shows the placeholder background until the page has drawn its first frame, as on Windows, so that no white shows while the page loads.
- Hiding the plug-in window no longer replaces the page with a blank one, so there is nothing to load again when the window is shown.
- On macOS, turning a page could slide the new page out of view and leave only its bottom button. We saw this when an accessibility tool pressed the buttons; plain mouse clicks did not trigger it in our tests. The parts of the window that only clip their content can no longer be scrolled by focus or by a script. Pages that are meant to scroll, such as the report and Record, still do. Where the system web view is older than Safari 16, the page-turn animation is left out for the same reason.
- The page no longer uses two JavaScript functions that a system web view older than Safari 15.4 does not have. On such a Mac the page could fail to start; this comes from reading the code, not from a test on that version.
- On macOS, the English step bar touched the product name on the left and the language switch on the right, and the French one was wider still. The system web view adds a margin around every button, which the page now removes. Both sides keep the same gap.
- The recommended distance in Chinese no longer splits a clause such as 不大于 30 cm across two lines, and "re-test" in English no longer breaks at its hyphen.
- On the input meter, the "Target level" label ran together with the dot labels right above or below it. There is now a clear gap between them.
- On the Connect page, the "Level" row now says "Very low signal", the same words as the message above it, instead of "Signal too low". The Chinese hint for a silent track no longer uses the English word "arm".
- When you spoke with almost no pauses, the Gain step read your speech level too high: on the maintainer's own recordings of non-stop speech it was typically 1.5 to 4 dB too high, and almost 6 dB at worst. The step also counted too few seconds of voice, so Finish stayed unavailable for longer, and the signal-to-noise ratio looked better than it was. The quiet reference for speech was the 10th percentile of the take, which sits on the voice itself when pauses take up less than a tenth of the time. It now drops to the 1st percentile when the take clearly is speech without pauses. The Distance and Mic direction steps count seconds of voice by the same rule. Speech with normal pauses reads almost exactly as before. Music, or noise that rises and falls unevenly, is now more likely to be counted as voice. The new limits are starting values that still need calibrating on more recordings ([contract change](docs/contract-changes/20261230-speech-floor.md)).
- With the mic gain at its lowest and phantom power off, the Connect page said "Very low signal" and let you move on. When even the loudest moment of the check stays below −80 dBFS (average level over 100 ms, ignoring any DC offset of the interface), it now says that no signal was detected and lists what to check; the next step and the other steps' Start buttons stay locked until a check hears you. You can see the same message with a working microphone in a quiet room if nobody spoke during the check: check again and read the example sentence aloud. Between −80 and −70 dBFS the page still says "Very low signal", now also when the interface has a larger DC offset, which used to pass as a normal signal ([contract change](docs/contract-changes/20261227-near-silence.md)).
- On a stereo track, a silent channel with a large DC offset could hide the other channel's sound when the Connect page checked whether there is a signal. That check now compares the channels without their DC offset. Which channel is analysed is still decided as before.
- After a check that found no signal, a large DC offset from the interface could make the page say that sound is detected. A constant offset on the meter no longer counts as sound.
- With no input at all, the Connect page could say "Very low signal" and let you move on, when another plug-in earlier on the track left a residue nobody can hear, even while bypassed (about −200 dBFS in our case). Samples below about −160 dBFS now count as zero, so the page says that no signal was detected; that is less than the smallest step of a 24-bit converter, and less than what a gate or noise reduction usually leaves in pauses. The same rule now applies to a silent channel on a stereo track, the noise-gate hint, gated claps, the noise floor reading, and the automatic end of a reading ([contract change](docs/contract-changes/20261226-silent-residual.md)).
- When a noise gate mutes the pauses between words completely, the Gain step could say that a clean recording may be clipped. If such a gate fades out slowly, the Connect page could also say that the signal had ended although you had only just stopped speaking.
- On macOS, the signature of the VST3 and Audio Unit bundles did not cover every file in them, so `codesign --verify` failed: `moduleinfo.json` was added to the VST3 after signing, and the Audio Unit only had the linker's signature on its executable. The plug-ins loaded normally all the same. Signing the whole bundle (ad-hoc, without a publisher identity) is now the last build step, and packaging stops if a signature does not verify. The plug-ins are still not notarized.
- On Windows, a screenshot or screen recording taken while the input meter was moving could be missing the input panel, the page behind it or an open dialog. This happened with tools that copy the picture from the screen; in our measurements, made on one 60 Hz display, we never saw a panel missing from the picture sent to the display. The panels no longer use the browser effect that caused it. They look the same as before; readings were never affected.
- On macOS, the Chinese title and text on the gain warning page and on the Mic direction card ran out of the card and under the column on the right. The system web view does not break lines after Chinese punctuation where the page asks for whole clauses to stay together; the page now marks those places itself.
- On macOS, turning a page with the mouse left purple arcs at the corners of the card: a keyboard focus ring, cut off by the edge. The ring around a whole page now shows only while you are using the keyboard, and is drawn inside the card.
- On the input meter, the labels of the plosive, sibilant and mouth-click dots could sit on the wrong side of the "Target level" label (a −3.5 dBFS plosive below −12..−6), and drifted down from their dots near full scale. Labels now always follow the order of the levels and line up with their dots.
- After a check that found no signal, the Connect page and the pill kept saying "No signal" while the meter was already moving. They now say that sound is detected and ask you to check again. The next step still stays locked until a check hears you.
- The Connect page's results no longer show the word "Callbacks", which had been left untranslated in Chinese and French; the row is now called "Audio stream". The report's advice for a clipped input now says to lower the input gain rather than the input volume.
- Re-testing a step from the report while the input had gone silent (digital zeros, or one constant value) measured the silence: gain reported a trusted "too quiet −300.0 dBTP" and advised raising the gain by about 291 dB, the noise floor could report an inflated signal-to-noise ratio, and the status pill kept saying "Signal OK". Every measurement step now watches the analysed channel; once a segment has closed with nothing but silence, the step stops without a result, the earlier results stay as they were, the pill turns to "No signal", the page goes back to Connect with the existing "Signal transmission has ended" diagnosis, and the report's top card asks to check the mic and input ([contract change](docs/contract-changes/20261220-no-signal-in-steps.md)).
- In English and French, the space between a reading and its unit ("about 12 s", "4 dB", "15 cm") was drawn in the monospace number font and looked like two spaces. It is now drawn at ordinary text width; the text and accessible names are unchanged.

- Distance preparation page: when Start is unavailable, the reason below the buttons no longer runs past the bottom of the card; in French it covered the Report card underneath. The word lists now sit on the same line as their step while a reason is shown. In French the Start button also stays clear of the bottom edge when the test can start.
- In English and French, the decimal mark in readings inside a sentence ("9.0 dB", "7,5 kHz") was drawn as wide as a digit and looked like it had spaces around it. It is now drawn at ordinary text width.
- Low-frequency check: for lower voices (fundamental about 180–210 Hz) recorded through a high-pass filter around 300 Hz, the Connect page often reported missing lows while the Distance step judged the same voice normal. Both now agree. The pause guard that runs before low-cut detection was being blocked by the low cut itself, which is fixed. The pale-red "missing" tint on the spectrum at 1 kHz and below now appears only when missing lows are detected, and always comes with text ([contract change](docs/contract-changes/20261208-lowcut-pause-guard.md)).

- D/R ratio card: with too few usable soft claps, the card on the Distance results page and in the report, and its detail, said "Fewer than undefined valid claps". They now give the number of usable claps the measurement needs.

- Record page: changing a check or switching between the Speech and Singing presets no longer makes "Read aloud", "Loop readings", "Rebuild reference" and "Delete reference" flash dimmed for a moment. While the command is on its way to the plug-in, these buttons keep their look but ignore clicks, so a second command cannot be sent. They are still dimmed when they truly cannot be used, such as while recording or without a signal.

- Voice high-frequency analysis: voices with a naturally steep top end recorded on a dull-sounding device are no longer reported as a microphone cutoff. The speech-spectrum cutoff check now needs the voice at least 24 dB above the noise floor in the 4–9 kHz band (was 15 dB) before it reports one; the new value was checked on public real recordings (DAPS, VibraVox). The trade-off is that about 1.6% of true cutoffs in the synthetic test set are no longer reported; this was measured on synthetic signals only.

- The Distance page now draws its voice spectrum from its own reading. When the high-frequency result expires, the spectrum hides the expired voice and noise-floor curves ([contract change](docs/contract-changes/20261206-speech-bandwidth-snapshot.md)).

- Voice high-frequency analysis now catches a 4–8 kHz cutoff even when hiss above the cutoff fills in the noise-floor cliff, reporting missing highs with an unknown cause and an approximate cutoff. When the bands from 16 kHz up never rise above the pauses, it reports the new unknown reason `hf-masked` instead of a possibly wrong "ok". The interface shows a dedicated notice for it (the highs are masked by ambient or device noise, so it cannot be judged whether they are complete) rather than the generic "read the whole sentence and pause" prompt. Very dark recordings without usable pauses (for example in-ear or throat pickups and narrowband audio) are reported as missing highs instead of unknown, but only in the Distance step, where the example sentence is read; the Connect step does not use this rule, so test tones, low harmonics or hum there stay unknown. A cutoff seen only in the pauses, as left by noise suppression that lowers the highs between phrases, is no longer reported as a path cutoff unless the voice drops off as well ([contract change](docs/contract-changes/20261206-voice-hiss-edge.md)).

- Voice high-frequency analysis: full-band speech in high background noise (especially when the noise floor itself rolls off in the highs) is no longer falsely reported as a ~12–13 kHz cutoff; the noise-cliff branch now requires confirmation from the upper speech band.

- Keep report cards readable with low-frequency guidance in Chinese, English, and French. A fresh low-frequency warning stays visible when the high-frequency result expires.

- Voice high-frequency analysis: short, continuous readings without a real pause no longer mistake trailing voice for an
  audio-path cutoff or falsely report that the recording level is too low.
- The report no longer says the recording position moved after a gain-only or channel-layout change.
- The preview marks distance results stale after a gain change and invalidates all result sections after a room change,
  matching the native session.
- Evidence waveform: after Alt + wheel (vertical zoom), Ctrl + wheel no longer stops working until you click the waveform again.
  Pressing and releasing Alt on its own puts a Windows host into menu mode, which takes keyboard focus away from the plug-in
  window, and the Alt + wheel gesture always ends with releasing Alt. The window now blocks a bare Alt key; Alt with any other
  key, and Ctrl, Shift or Cmd with Alt, still reach the host.
- Connect page: it never started listening by itself, so even with sound coming in it stayed on "Waiting for sound" and "Start
  the gain test" stayed grayed out. It now listens as soon as the plug-in window opens, one round after another until the
  signal is fine, on whichever page you are, and stops when you close the plug-in window. If the plug-in cannot start yet (for
  example before the host has started its audio), it tries again a few seconds later. The connect step counts as passed only
  while the signal is fine (or only very low): with no audio, or with samples that are exactly zero, the step bar and the folded
  summary say what is wrong instead of "Signal OK", and "Start" on the other steps is locked as on the connect page.

- Level meter: the blue liquid was the average level of only the last audio block while the peak line and the scale were the
  peak, so a voice's liquid sat far below the line (and below what the gain step then judged). The liquid is now a peak meter:
  it follows the true peak (4x oversampled, the same interpolation as the gain step) between two reads, rises at once and falls
  slowly, and the peak line is kept. The average level (RMS over the same interval) is a paler core inside it. The large-type
  bar in the test view reads the true peak too.
- Clip lamp: it used to stay on until clicked. It now goes out 5 seconds after the last clip, and a click still clears it at once.
- Direction card: when the repeat did not confirm that another direction was louder, the card showed 0 dB. It now shows the
  difference from the first measurement.
- Plug-in window: the UI never finished starting in any host (first seen in Cubase 15 on Windows, then reproduced in REAPER).
  The JUCE front-end bridge script was compiled in without the file it imports, so the page could not make a single call to the
  plug-in and switched to the fallback panel after 15 s. Both files are compiled in now, and a test starts the real page through
  the real bridge in WebView2.
- Plug-in window start-up: the page reports its start-up stages, so a failure switches to the fallback panel at once instead of
  after the 15 s watchdog, and the diagnostics show which stage was reached (`script … > frame … > bridge … > ready …`). The
  window is revealed as soon as the shell is drawn instead of after a 3 s timeout. The fallback panel follows the UI language
  (English, Simplified Chinese or French).
- Host-test build: the probe JSON also counts `uiReady`, `uiFallback` and `bridgeRoundTrips`.
- Status pills (for example "Signal OK" in the left column): a style rule for the green, amber and red tones also replaced the
  pill background and text colour, so the text sat on the bare glass at about 2.4:1. The pills now keep their light backing and
  darker text, about 6.9:1.
- Cancelling a retest of a step that had already been done showed "Good, this step is done", because the plug-in puts the step
  back as it was before and the page took that for a finished step; in a retest of several steps it then went on to the next
  one. Cancel now never shows the success screen and stops the retest: a retest started from the report goes back to the
  report, and one started from a step's preparation page stays on that step.
- After a retest started from the report, the success screen said "Next:" with the following step in the step bar, then went
  back to the report. It now names where it really goes: the next step of the retest, or back to the report.
- Retesting noise or hum from a card's detail while the gain result was stale always gave a noise reading to measure again,
  because a stale gain result no longer carries your speaking level. The gain step now runs first in that case, and also when
  there is no gain result, and the button says so.
- Report: after a retest, a result card in French (for example Plosives) could be taller than its slot, so its bottom line
  ("Fiable") was cut off by the card edge. Cards now give up their bottom padding first, French cards use slightly tighter
  spacing, and the "Avant … → Maintenant …" line breaks at the arrow. If the page is still too short (a notice line at the top,
  or a long note on a card that was retested), the cards grow to fit their content and the report scrolls, so no line is cut.
  No wording or text size changed.
- A weak buzz was shown as a full "Buzz" warning, although the check had marked it as slight. It now gets the same mild word and
  advice as a slight hum. What is detected, and when it counts as slight, did not change.

### Known limits

- Most thresholds are starting values or have only been checked on synthetic signals; a few are calibrated on real recordings,
  and those come from a small batch (3 rooms, 2 speakers, 2 microphones). The bands are starting judgements, not a certification.
- Only REAPER has automated host test results. On Windows (VST3) they cover audio, the UI start-up and, with a synthetic input,
  screenshots of the level meter and the clip lamp. On macOS (VST3 and AU, one Apple M1) they cover audio passthrough, the UI
  start-up and the test flow in the Chinese UI, with recordings in place of a microphone. Cubase 15 on Windows has been tried by hand (which found the start-up defect
  above; the fixed build passed the re-test: the UI starts and the test flow runs through, while transport, arm and monitoring
  states and offline export were not tested); no other host has been tested by hand.
  See [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md) and [docs/DAW_COMPATIBILITY.md](docs/DAW_COMPATIBILITY.md).
