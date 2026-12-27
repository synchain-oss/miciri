<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

**English** | [简体中文](USER_GUIDE.zh-CN.md)

# Miciri user guide

Miciri (pronounced *MIC-i-ri*) checks your vocal recording setup. It runs a few short tests on the signal from your microphone,
names the one thing worth changing first, and shows the numbers behind it. Audio passes through unchanged: Miciri only
listens. Nothing is recorded or sent anywhere, see [PRIVACY.md](PRIVACY.md).

Contents: [Install](#install) · [Before you start](#before-you-start) · [The window](#the-window) · [The steps](#the-steps) ·
[The report and retesting](#the-report-and-retesting) · [If no signal arrives](#if-no-signal-arrives) · [Glossary](#glossary) · [FAQ](#faq)

## Install

There are two kinds of download for each system. New to plug-ins: use the **installer**. If you manage your plug-in folders
yourself: use the **zip**. Both are unsigned and not notarized. A release also provides a `SHA256SUMS` file; compare it with
the checksum of what you downloaded if you want to be sure the file is intact.

### Windows (x64, VST3)

1. Run `Miciri-v<version>-win64-setup.exe`. The wizard follows your Windows language (English or Simplified Chinese).
   Windows SmartScreen may say the publisher is unknown, because the installer is not signed; choose "More info", then "Run anyway".
2. The installer puts `Miciri.vst3` in the standard VST3 folder (normally `C:\Program Files\Common Files\VST3`) and the license
   texts, notices and the uninstaller in `Program Files\Miciri`.
3. Rescan plug-ins in your DAW.

Zip instead: copy the folder `Miciri.vst3` from the zip into `C:\Program Files\Common Files\VST3` (this needs administrator
rights) and rescan.

The plug-in window uses the Microsoft Edge WebView2 Runtime, which is part of current Windows 10 and 11. If it is missing, the
plug-in shows an explanation panel instead of its window; install the Evergreen runtime from Microsoft.

To uninstall, use Windows Settings > Apps > Miciri, or delete `Miciri.vst3` if you used the zip.

### macOS (Apple silicon, VST3 and Audio Unit)

1. Open `Miciri-v<version>-macos-arm64.pkg` and follow the installer. The VST3 goes to `/Library/Audio/Plug-Ins/VST3` and the
   Audio Unit to `/Library/Audio/Plug-Ins/Components`.
2. **macOS will block the package the first time**, because Miciri is not signed or notarized. This is expected. Do one of these:
   - Open **System Settings > Privacy & Security**, scroll to the Security section, find the message about Miciri being
     blocked, and click **Open Anyway** (the exact wording differs between macOS versions). Then open the package again.
   - Or clear the quarantine flag in Terminal first, with the path of the file you downloaded:
     `xattr -dr com.apple.quarantine <path to the downloaded .pkg>`
3. Rescan plug-ins in your DAW. If the DAW still reports the plug-in as blocked or damaged, clear the flag on the installed
   plug-ins too:

   ```sh
   xattr -dr com.apple.quarantine /Library/Audio/Plug-Ins/VST3/Miciri.vst3
   xattr -dr com.apple.quarantine /Library/Audio/Plug-Ins/Components/Miciri.component
   ```

Zip instead: copy `Miciri.vst3` to `~/Library/Audio/Plug-Ins/VST3` and `Miciri.component` to `~/Library/Audio/Plug-Ins/Components`
(create the folders if they do not exist), then run the two `xattr` commands above with those paths, and rescan. The `INSTALL.txt`
inside the zip and the installer repeats these steps in English and Chinese.

The plug-in window is also available in French. The installer wizard and this guide are not translated into French, and the
French window has not been reviewed by a native speaker (see [Known issues](KNOWN_ISSUES.md)).

To remove it, delete the installed items. A macOS package has no uninstaller.

## Before you start

- **Wear headphones.** With monitoring on and speakers playing, the microphone hears the speakers and the measurements suffer.
  If you must use speakers, turn them down.
- **Put Miciri on the track you record vocals on**, and make sure sound reaches it: the input is chosen, and monitoring is on if
  your DAW needs that. How to do this differs in every DAW and is not covered here; see your DAW's manual.
- Mono and stereo tracks work. On a mono track Miciri shows one level; on a stereo track it shows left and right and checks that they
  make sense.
- Pick a spot where you will actually record, and leave your gain and distance as you normally use them. Miciri measures what
  it hears, so it cannot tell what you meant to set.
- Leave the DAW playing or monitoring in real time while you test. Miciri does not run tests during an offline render.

The first time the window opens, it asks for the interface language: three rows (中文, English, Français) with your system
language preselected (English if your system uses another language). Click a row, or press Enter or Esc to take the
preselected one. It does not ask again; use the language buttons in the top-right corner to change it later.

After that the window shows a large level meter. Press Start and read the example sentence on screen. When the meter moves, the signal is arriving.

## The window

- **Left: the input panel.** The level meter (the liquid and the thin line above it are the true peak, with the target range; a paler core inside
  the liquid is the average level), the buffer size, a clip lamp that goes out by itself 5 seconds after the last clip (or when you
  click it), and the microphone type (dynamic, condenser, USB, headset or not sure; you can skip it). After tests, the meter also
  shows marks for the noise floor, hum and the loudest mouth click; hover over a mark to see what it is.
- **The step bar** across the top: Connect, Mic direction (optional), Gain, Noise floor, Room reverb, Distance, Report and Record. Each step is marked not started,
  in progress, done, stale or failed. Click a step, a card above or below, or "Next" to move; scrolling also turns the page.
  A small lock after Noise floor, Room reverb or Distance means the gain is not set well yet (see "When the gain is not set well"
  below); you can still click a locked step.
- **The corner buttons**: language (Simplified Chinese, English or French; you pick one the first time the window opens, your
  choice is remembered, and you can change it here at any time), window scale, the "?" button that opens the in-app guide, and
  "About". The window scale asks you to confirm and goes back by itself after about 10 seconds if you do not.

While a test runs, the window shows a single large instruction and a block of color, so you can read it from your recording
position. It is light purple while it waits for you to press Start and while it records, green for success and red for "try again".

Closing the window does not lose your results, and the window opens again on the page you left. A test started from the report (a
card's retest button, or "Re-run these tests") that is still running when you close the window is still running when you open it
again, and when it finishes you go back to the report. If it finishes while the window is closed, you land on the next step to
re-test, or on the report when there is none. A plug-in that has never been opened starts on the Connect page. The page is saved
with the project: open a saved project again and the window opens on the page you were on when you saved it (only the page; a test
that was running then is not resumed). If the signal is not fine when you open the window
(monitoring not on yet, for example), the page you left is still shown, and its start button stays locked with the reason
written beside it, with a button back to Connect.

## The steps

Each step is short, and some have several parts (for example the light claps, the plosive and sibilant material and the natural reading of the distance step). You start and finish each part yourself:

- The Start button on the preparation page starts the first part (except in the mic direction step, where the first direction also
  tells you how to set the microphone and waits for Start). Each later part first tells you what to do and waits for you to press
  Start. While it waits nothing counts down, so take your time.
- Once a part has enough (for example about 3 seconds of voice, or enough words), Finish becomes available and takes you to the
  next part. Until then Finish is grayed out and the page says what is still needed.
- The two parts that count claps (the room reverb claps and the light claps of the distance step) end by themselves once they have
  enough, so you do not need to come back to press Finish. While they run the big number is "n / N valid" instead of a
  countdown. One short of the end it says "It finishes by itself once enough audio is collected" (or "It moves on by itself once
  the measurement is done"); if Finish is already available, a line below says "We already have the audio we need. Press Finish to
  stop early."
- You do not have to press Finish: a part ends by itself at its time limit. The "about N seconds" in the title is that limit,
  and parts that run on time count down the seconds left.
- If a part has to be redone (for example because time ran out before there were enough valid light claps), it goes back to
  waiting; press Start when you are ready.

Colors follow the result: green is fine or signal present, amber is worth noticing, red is poor or the one to change first, gray
is not measured or stale, and purple is the current or next step.

### 1. Connect

Choose your microphone type if you know it (or skip), then press **Start**. The window switches to the large-type reading view; read the example sentence on screen with a short pause before and after (each round takes about 6 seconds, and you can press Cancel at any time). Miciri does not start listening automatically when the window opens or while you are on another page; it only listens when you press Start, Please read it again or Check again.
When a round finishes, the window returns to the Connect page with the result. Once a signal is detected, the card shows "Signal received" and "Next: Mic direction (optional)" becomes available (with the microphone type "headset" there is no mic direction step, and the button says "Start the gain test"). This step also
reports the sample rate and buffer size, and on a stereo track whether both channels carry sound.
The high-frequency check uses your voice, both here and during the reading in the Distance step. It works with other words
too. Press "Please read it again" for another check. You can carry on while the result is pending. A sharp drop in the background
noise spectrum can also indicate a cutoff in the audio path.

When a voice spectrum is measured, a 20 Hz–20 kHz spectrum chart appears below the conclusion (and also in the report
details and Distance results): the solid line is your voice and the faint line is the noise floor; pale green bands
look normal, pale red bands are missing, and a vertical dashed line marks the approximate cutoff frequency when one is
found. If almost none of your voice comes through above about 10–16 kHz, Miciri shows a "High-frequency anomaly" notice—this may
be the mic's own limit or an effect of the audio path (device, connection type, or sample rate), flagged as a heads-up to check.

Miciri also marks missing lows in pale red and shows a low-frequency cutoff when it is around 260 Hz or higher.
A lower cutoff may be from a low-cut filter you enabled and does not trigger a notice.

The high-frequency check catches clear high-frequency loss or an audio-path cutoff. It misses gradual roll-off, as with most
dynamic mics, speaking off-axis, or having something in front of the mic.

If something looks wrong, the card says what it may be; see [If no signal arrives](#if-no-signal-arrives).

### 2. Mic direction (optional, about 25 seconds)

This step comes right after Connect and before Gain, and it is optional. The first time you open it, a violet card says so: "Skip, go to gain" moves on to Gain, and "Test the mic direction" opens the preparation page, where you press Start yourself. The card appears once; after that the step opens straight on its preparation page, which also has "Skip, go to gain". You can come back and run it at any time, for example with the "Test now" button on the report's mic direction card. If the direction has not been tested yet, a new plug-in instance or a reopened project shows the card once more. The step compares the level of the four directions with each other, so the voice must not be recorded too loud or too quiet (see "When the voice is too loud or too quiet" below).

Speak toward the microphone for a few seconds in each of four directions, one part per direction: turn, press Start, speak,
press Finish when you have enough, then turn to the next one. The first direction works the same way: after the Start button on
the preparation page, sit back, set the microphone, then press Start. Directions are named by which side of the microphone faces
you: the side facing you at the start is the front, and each later direction is another quarter turn the same way, giving the
side, the back and the other side.
Keep the same distance from your mouth and the same voice level as in the first direction: the step compares the four
directions with each other, so leaning in or speaking louder would show up as a difference that is not the microphone's.
From the second direction on, a Redo the previous one button sits next to Start. Press it if a take went wrong or you turned the wrong way,
even halfway through: that take and the previous direction are both thrown away, and you go back to the previous direction,
turn that side towards you as shown, and press Start. After the fourth direction the step stops: press Done to see the result,
or Redo the last one to read it again in place, without turning. The confirming pair works the same way, and each take says which take it is and which side should face you.
Miciri only answers one question: is the current
direction the loudest and brightest one? If another direction is clearly louder it repeats that pair to be sure, and only then says the microphone may face the wrong way. It does not guess your microphone model. If you chose "headset" as the microphone
type, this step is hidden.
The number on the direction card is always positive: when the direction is right, it is how much louder it is than the loudest
other direction; when another direction is louder, the card says which side and by how much. It is the same difference the
radar shows, both from the first pass; when a repeat confirmed it, the card also says so.
Not testing direction never stops the report from saying you are ready to record.

**When the voice is too loud or too quiet.** The four directions are compared by relative level, and a gain that is not set properly distorts that difference. So Miciri first looks at the takes themselves and gives no verdict when they are not usable (the card says "Cannot tell"):

- A take in any direction clipped, or its true peak is too high: the reason is "Clipping detected"; lower the gain a little and test again.
- The take facing the front is too quiet, or the voice cannot be told from that take's own quiet moments: the reason is "The voice was too quiet"; raise the gain a little, or move closer to the microphone, and test again.

The result page has "Go to the gain card" and "Re-test" buttons, and the report and the details name the reason. The limits are starting values that still need calibrating on real recordings.

### 3. Gain (about 8 seconds)

Use your voice as loudly as you will when recording. After a few seconds Finish becomes available; if you do not press it, the step ends at its
time limit. Miciri reads the peak level (true peak) and whether the signal clipped. The target range is shown on the meter, and
the top of the blue liquid is the same true peak that the step judges, so your loudest should reach the range. If you clipped, lower the input volume by a good margin and test
again; if you are far below the range, raise it. Miciri does not tell you which knob to turn, because it cannot read your
hardware: for a USB microphone it is the system input volume.

**When the gain is not set well.** The noise floor, room reverb and distance results depend on the gain. In these cases, opening
one of those three steps shows a warning page first instead of its preparation page:

- the gain has not been tested yet, or its result is stale (you told the report that you changed the gain, the position or the
  room, or your host changed the sample rate): the warning is amber;
- the gain result is too low, too high, clipped or possibly clipped: the warning is red.

**Adjust the gain** takes you to the gain step; when there is a result, that page says how much to change. **Continue anyway** goes on
with the gain as it is: all three steps unlock, and you press Start yourself. After the gain is tested again, or after you press
*I changed the gain* on the report, Miciri judges the new situation. A result of low or high does not stop you.

A noise floor, room reverb or distance (D/R) result measured while the gain was not set well is uncertain, and its card turns gray:

- on the step's own result page, the card still shows the verdict and the number, and its bottom line gives the reason, for example
  "Uncertain: gain too low". Advice that depends on the verdict is left out;
- on the report and in the details, the card says "Uncertain" in place of the verdict and keeps the number. A red note at the top of
  the report names the uncertain results.

Testing only the gain again does not clear them: once the gain is set well, re-test those results too. When the gain is only low, just
the noise floor is uncertain, and its advice stays. Plosives, sibilance, mouth clicks, hum and mic direction are not marked.

### 4. Noise floor (about 8 seconds)

Press Start, then stay silent and still; after a few seconds you may press Finish. Miciri measures the noise floor (as a
signal-to-noise ratio against your voice level) and looks for mains hum. The step does not restart by itself when it hears a
sound: if someone spoke or something was bumped, test again afterwards. It also looks for signs that your device is processing the sound (a noise gate or heavy
noise reduction), which would make the other results look better than the room really is.

### 5. Room reverb (about 20 seconds)

Stand about 1 meter from the microphone and clap hard. Every clap gets feedback, and the card shows how many valid claps it has
out of four. With four valid claps the step ends by itself, and Miciri accepts up to eight; a round that is spoiled is marked
void. At the third valid clap it says one more clap finishes the step; Finish is available then too, if you can't get one more. From the decay of
each clap it estimates how long the room rings (T20) in four bands. Clapping hard is what this step wants, so loud claps are fine.
If the card says the device may have a noise gate or noise reduction on, turn it off and clap again.

### 6. Distance (about 1.5 minutes)

Go back to the place where you record, at the distance you normally use. There are four parts. The first one starts with the
Start button on the preparation page; for each later part press Start, and press Finish when you are done. You may finish a part as soon as you have read the material, without waiting for the time to run out.

1. Clap lightly three times. After pressing Start you can walk back to where you record before you clap: this part keeps
   listening, gives feedback on every clap (valid, clap softer, not measured) and moves on by itself once it has three valid
   ones, so you do not need to come back to press Finish. Claps that clipped or could not be measured do not count; just clap
   again. At two valid ones it says one more moves on by itself, and Finish is available if you can't get one more. If it does
   not have enough after about 20 seconds, it asks you to clap the set again.
2. Read the plosive material twice, each word on its own, at the strength you will record at. You do not need a rhythm. For example
   "pop pick pay / top tea key".
3. Read the sibilant material twice in the same way. For example "see say so / she shoe show".
4. Read a passage the way you normally speak, for 30 seconds: when you reach the end, start again from the top. It ends by itself
   and counts down the seconds left; after about 20 seconds of voice you may also press Finish. If you pause a lot and have
   less than 20 seconds of voice at 30 seconds, it still ends, and mouth clicks are counted over what it heard.

You do not need to memorize the material and Miciri does not judge whether you said them correctly. It measures how much of what the
microphone hears is the direct voice versus the room (D/R), plosives (the puffs of air on p, t, k), sibilance (the hiss on s and sh),
and mouth clicks. Each is graded excellent, fair or poor against two lines that are rules of thumb, not a standard; the lines are in
the card's details. A poor card gives one short tip. Plosives are graded on the most prominent sample, but poor needs at least two
words over the poor line; with only one it is fair, and the card says how many words went over the line.
The sibilance card shows "6–12 kHz vs vowel": how loud the high hiss of s and sh is against the vowel right after it, in decibels;
the higher the number, the more the sibilance stands out. The levels of the two bands (3–6 kHz and 6–12 kHz) are only in the
details. They move with gain and distance, so on their own they are neither good nor bad, and are only for comparing with last
time at the same gain. The mouth-click card shows the clicks per minute and how many seconds of recording they were counted over
(the reading material together, pauses included); the most prominent sample is in the details.
Miciri also shows a suggested distance for your microphone type: about 15 cm for condenser and USB microphones, about 5–10 cm for
dynamic ones, and none for a headset. It is common practice, not a measurement.
After you move and measure the distance again, Miciri compares D/R, plosives and sibilance with last time and says whether you
seem closer, seem farther, or have not changed noticeably. The first time it can only hint that you may be too far.

## The report and retesting

The first screen of the report is **the suggested adjustment**, with one to three concrete actions. Below it are the
result cards. Each shows one word and one main number; click a card to open its detail (readings, ratios and the evidence behind them).

A detail with a sample waveform can be zoomed. **Ctrl + scroll wheel** zooms in time around the pointer, **Alt + scroll wheel**
(Option on a Mac) zooms the height in steps of 1×, 2×, 4×, 8× and 16×, and the plain wheel moves left and right. Click the waveform
and the keyboard works too: + and − zoom in time, ↑ and ↓ zoom the height (use these if your host takes the Alt key for its menu),
← and → move, and 0 resets both. Where a zoomed-in waveform is cut off at the top or bottom edge, a short red line marks the cut.
The two readouts above the waveform show the current zoom in time and in height, and the markers stay on the same moments either way.

- **Retest only what you changed.** After "Report" you will see "Any adjustments?" with three buttons: *I changed the gain*, *I moved my position*,
  *I changed the room*. They mark the affected cards stale, and one click retests only those.
- **Retest one item.** Every card with a result, except the distance card, has a small retest button in its top-right corner,
  and its detail has the same button at the bottom. It reruns the whole step that produced the card, then brings you back to the
  report to compare last time and now. The button names the step: the four distance cards (direct-to-reverb ratio, plosives,
  sibilance, mouth clicks) all rerun the whole distance step (about 1.5 minutes), and noise and hum rerun the noise floor step. If the
  gain result is missing or stale, noise and hum run the gain step first and the button says *Re-test gain and noise floor*, because
  the noise reading needs your speaking level from it. When the gain is low, only the noise card retests the gain as well; the hum
  card still reruns just the noise floor step. The same goes for a gain that is too high or clipped. When the gain is not set well,
  retesting hum, room reverb or distance shows the warning page first; if you go and adjust the gain from there, that step and the
  ones queued after it are kept and follow once the gain is done. Mic direction opens its preparation page first so you can set up the mic.
  Cancel during a retest takes you back to the report, and the previous results stay.
- **Last time → now.** Each card keeps the previous value so you can see whether the change helped. When one problem is solved,
  the next one moves up, and at the end the report says you can start recording. While any of the four distance readings is
  poor, the top of the report says how many are poor instead, with their tips; they never become the first suggested adjustment.
- **Distance has no good or bad range.** The first test can only say "maybe too far". After you move and retest the distance,
  the distance card compares the readings with last time. It never becomes the first suggested adjustment.
- **Copy results** puts a one-line summary on the clipboard to paste into a message or a forum post.
- A stale card means its measurement no longer applies, for example after the sample rate changed or you moved the microphone.
- **Reference phrase (the "Record" page).** The **Record** item sits after **Report** in the top step bar, and the report shows a **Next: Record** button (hidden while no audio is arriving, when you need to go back to the Connect page first) so you can open the reference-phrase page at any time (once a reference exists, the "Reference phrase" button also stays under *Any adjustments?* and on the Connect page). When no reference exists and the report still has items to fix, the page reminds you to address the report first, while keeping the build button clickable. Pressing start switches to the same large-type reading view as the other steps, starts listening right away (no pre-take quiet countdown), and reminds you to stay consistent and not touch the gain knob; when finished, it returns directly to the Record page.
- **Choose what to assess.** On the Record page, each item is a button: click it to turn it on, click again to turn it off. **Speech** turns on all seven: level, distance, lows, highs, tone, pitch and reading speed. **Singing** turns on distance and highs. You can change the selection between takes. At least one item stays on; the last one cannot be turned off (it shows a small lock). When the selection matches neither preset, a **Custom** tag appears next to the presets. Changes apply immediately to the latest result and are saved with the project. The same two reference takes are used. Each selected item shows its result and reading, and a chart of the pass range with where this take landed: the middle means the same as the reference, green is the pass range, and a dot past the end stops there with a small arrow. Hover over a row (or move to it with Tab) to see the exact value and pass range; press Esc to hide it. All selected items must pass to match the reference. Items that are off and reverb at word endings are under **More readings**. Distance uses the level difference and the change in lows together. Its scale shows the level difference, and inside the middle part it never counts as moved. Past the threshold on either side, it only counts as moved if the lows also changed past their threshold in the same direction; that side is then marked closer or farther. A side drawn with light stripes means the lows did not follow, so a level change there still passes. The Singing preset shares the speech thresholds pending calibration with singing recordings.
- **Results are saved with the project.** When you save the project, the results go with it (numbers and the evidence envelope,
  not audio). Reopen it and the report is still there, with a line at the top saying these are the saved results and when they
  were measured. If you changed the gain, moved your position or changed the room since then, press the matching button under *Any adjustments?*
  and retest. If the project now runs at a different sample rate or channel count, the affected cards are marked stale for you.
  The line goes away once you finish a new test. The window opens on the page you were on when you saved, so a project saved on
  the report opens on the report.

## If no signal arrives

Miciri cannot read your DAW's monitoring or arm state, so these hints always say "possibly".

| What the connect card sees | What it may mean |
|---|---|
| No audio callbacks for about 2 seconds | Monitoring may be off, or the plug-in may be asleep or bypassed |
| Audio arrives but is silent from the start (exactly zero, or only a residue below about −160 dBFS) | Monitoring may be off, the track may not be armed, or the wrong input is selected |
| Signal was there, then silence (as above) | The sound may have been muted, a noise gate may have closed, or the host may have stopped |
| Audio arrives, but there is almost no sound (even the loudest moment of the check is below about −80 dBFS) | The microphone may be disconnected, phantom power may be off, or the mic gain may be at its lowest; or you were simply not speaking during the check |
| Very low noise that does not rise when you speak | The path works, but the microphone may be disconnected, phantom power may be off, or the gain may be at zero |
| Only one channel on a stereo track | The recording may only land on one side: use a mono track, or check the input |
| The two channels are opposite in phase | The two channels carry the same voice but one is inverted; a mono mix-down could cancel. Check the cable and the interface's phase switch |

The almost-no-sound and very-low-noise cases cannot be told apart from a very quiet room with nobody speaking, so they only say "possibly".
With very low noise, the button that moves on from the Connect page ("Next: Mic direction (optional)", or "Start the gain test" with a headset) stays usable.
With almost no sound it is locked until sound arrives, just as when no audio callbacks arrive, when the input is silent from the start, or when a signal was
there and then went silent. If you were simply not speaking, press "Check again" and read the example sentence aloud.
While the button is locked, "Start" on the other steps is locked as well, with "Back to Connect" next to it.
If sound comes back after such a check, the page says so and asks you to press "Check again"; the button unlocks once that check
hears you.

## Glossary

- **dBFS**: decibels relative to digital full scale. 0 dBFS is the loudest level a digital signal can hold; quieter levels are negative.
- **Peak / true peak (dBTP)**: the highest level of the signal. True peak also catches the peaks that fall between samples.
  The level meter shows it. The paler core inside the liquid is the average level (RMS), which for a voice sits well below the peaks.
- **Clipping**: the signal hit the ceiling and was flattened. It sounds harsh and cannot be repaired afterwards.
- **Gain**: how much the input is amplified. Too low drowns the voice in noise; too high clips.
- **Noise floor / SNR**: the steady background noise, and how far your voice sits above it. A larger signal-to-noise ratio is better.
- **Hum**: a steady low tone (and its harmonics) at the mains frequency, 50 or 60 Hz, usually from wiring or power supplies.
- **T20 (reverberation time)**: an estimate of how long a sound takes to die away in the room, taken from the first 20 dB of the
  fade after a clap. Longer means a livelier, more echoey room.
- **D/R (direct-to-reverb ratio)**: how loud the direct voice is compared with the room's reflections at your position. It falls as you
  move away. +12 dB or more is excellent and under +5 dB is poor (rules of thumb); when it is poor, move a little closer. When only a
  lower bound under +12 dB is known, it is not graded. Miciri also uses it to compare before and after you move.
- **Plosive**: the puff of air on p, t and k that overloads the microphone with a low thump. Graded on the most prominent sample: 9 dB or
  less is excellent, and at least two words over 15 dB is poor (one alone is fair; rules of thumb); when it is poor, add a pop filter or step back within the suggested distance.
- **Sibilance**: the sharp hiss on s and sh. Too much sounds piercing. Miciri gives it as how loud the 6–12 kHz hiss is against
  the vowel right after it. −3 dB or less is excellent and over +2 dB is poor (rules of thumb); when it is poor, angle the microphone
  slightly off the front of your mouth and say the s a little softer. The further off-axis, the duller the sound.
- **Mouth noise**: small clicks and wet sounds from the mouth. They are usually worse when you are very close. The count over the reading material is turned into a rate per minute. 45 per minute or less is excellent and over 75 is poor (rules of
  thumb; breathy t and k can be counted by mistake). When it is poor, step back a little within the suggested distance; if it is
  still poor the next time, drink some water, because a dry mouth makes it worse.
- **Dynamic / condenser microphone**: a dynamic microphone is rugged and needs more gain; a condenser is more sensitive and needs
  phantom power from the interface. USB microphones have the interface built in.
- **Phase**: the timing of a wave. Two channels in opposite phase cancel each other when they are added into mono.
- **Stale**: a result that no longer matches your setup and should be measured again.

## FAQ

**Does Miciri change my sound?**
No. Audio passes through bit for bit. Miciri only analyzes a copy of what arrives and never mutes, filters or processes the signal.

**Does it record my voice or send it anywhere?**
No. Audio is analyzed in memory while it arrives and is not kept. The plug-in makes no network requests. The test results
(numbers and the evidence envelope, not audio) are saved in your DAW project. See [PRIVACY.md](PRIVACY.md).

**Why does macOS say the plug-in cannot be opened or is damaged?**
Miciri for macOS is not signed or notarized, so Gatekeeper blocks downloaded files. Follow the steps in [Install](#install) to allow
the package and to clear the quarantine flag on the plug-ins.

**The level meter does not move. What now?**
Check that you are wearing headphones, that the track's input is selected and monitoring is on if your DAW needs it, and that the plug-in is not bypassed.
Then read [If no signal arrives](#if-no-signal-arrives). Miciri can only say "possibly", because it cannot see those DAW settings.

**Does it work in my DAW?**
Any host that loads VST3 (Windows, macOS) or Audio Units (macOS) can try to load it, but only REAPER has automated test
results so far (the VST3 on Windows, the VST3 and the AU on macOS), and only Cubase 15 on Windows has been tried by hand (the UI starts and the tests run through).
The compatibility table is in
[KNOWN_ISSUES.md](KNOWN_ISSUES.md), with the details in [DAW_COMPATIBILITY.md](DAW_COMPATIBILITY.md), and every untested host says
"Not tested".

**A part went back and asks me to redo it. Is that a bug?**
No. When something spoils a part, it goes back to waiting so you can redo it: time ran out before there were enough valid light
claps (clipped ones do not count), or room reverb claps cut short
by a noise gate in your device. The card says why; press Start when you are ready.

**Why does it say it cannot test while I render?**
Miciri tests only during real-time playback or monitoring. In an offline render the plug-in would measure the project's audio, not
your microphone. Known limits are in [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

**How accurate are the results?**
The readings are real measurements, but the cut-offs between "excellent", "fair" and "poor" are starting values that have not yet been
calibrated on real recordings. Use them as guidance and trust your ears for the final word.
