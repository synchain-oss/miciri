**English** | [简体中文](README.zh-CN.md)

# Synchain Miciri

> Check your vocal recording setup before you record: gain, distance, mic direction, room reverb and noise.

<p align="center"><img src="docs/images/readme/miciri-report-en.webp" alt="The Miciri report page: a headline says the gain is high and to lower the input gain first, with two actions under it and nine result cards below" width="100%"></p>
<p align="center"><sub>The report names one thing to change first, with the readings below it. Real interface; the values come from a REAPER test session.</sub></p>

A vocal recording depends on several things at once, and when you are new to it, it is hard to know which one to fix first. Miciri is a plugin that walks you through a few short tests, then names the one thing worth changing first and shows the numbers behind it. It only listens, and your audio passes through unchanged.

*Miciri* is pronounced *MIC-i-ri*. The name comes from the Japanese 見切り, "judging the distance".

[Website](https://www.synchain.ca/) · [The test steps](#the-test-steps) · [User guide](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/USER_GUIDE.md) · [Privacy](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/PRIVACY.md)

> **Status: in development, not released.** There is nothing to download yet. The first release will be 0.1.0; it is being built and tested on the [`feature/v1` branch](https://github.com/synchain-oss/miciri/tree/feature/v1). Until then, the only way to try it is to [build it from source](#build-from-source).

## Why Miciri

- **One thing first.** The report opens with the one thing worth changing, and one to three concrete actions for it.
- **Short, guided tests.** There are six steps. Each takes a few seconds to about a minute, and the distance step about a minute and a half.
- **Retest only what you changed.** Move the mic or turn the gain, test that part again, and see "last time → now".
- **One word and one number.** Each result shows a single word and a single number. The readings and the evidence are one click deeper.
- **It only listens.** Audio passes through bit for bit. Nothing is recorded or uploaded, and Miciri makes no network requests. Your project stores the numbers and no audio.
- **Free and open source.** The licence is GPL-3.0-or-later. The window comes in English, Simplified Chinese and French (the French text has not been reviewed by a native speaker yet).

## The test steps

<p align="center"><img src="docs/images/readme/miciri-steps-en.webp" alt="Six small screens, one per step: Connect, Mic direction (optional), Gain, Noise floor, Room reverb and Distance, each with a short instruction and a countdown or a count of valid claps" width="100%"></p>
<p align="center"><sub>The six test steps; mic direction is optional. Real interface with demo data.</sub></p>

1. Put Miciri on the track you record into, turn on input monitoring, and wear headphones.
2. Open the window and speak. The level meter on the left should move.
3. Follow the steps. Then change the one thing the report names, and retest that part.

| Step | You do | Miciri looks at |
| --- | --- | --- |
| Connect | Pick your mic type (or skip) and speak | Whether signal arrives, left and right channels, sample rate and buffer size |
| Mic direction (optional) | Read aloud toward four directions of the mic | Whether the current direction is the loudest and brightest |
| Gain | Use your voice at your loudest, up to about 8 seconds | Peak level, clipping, how much to turn the gain up or down |
| Noise floor | Stay quiet, up to about 8 seconds | Noise floor, mains hum, signs that the device processes the sound |
| Room reverb | Clap hard from about 1 metre away | Reverberation time in four bands |
| Distance | From your recording spot: clap lightly, read the given material aloud, then read a short passage | Direct-to-reverb ratio (D/R), plosives, sibilance, mouth clicks, and whether you moved closer or farther |

<p align="center"><img src="docs/images/readme/miciri-retest-en.webp" alt="Two rows of distance results. In the first test the distance card says Not compared. After moving farther from the mic it says Farther, and each card shows the value before and now" width="100%"></p>
<p align="center"><sub>Distance results before and after moving farther from the mic. Real interface cards; the values come from a REAPER test session.</sub></p>

The distance result tells you whether you are closer or farther than in your last test. The 15 cm in the picture is common advice for condenser and USB mics, and Miciri does not measure it. For dynamic mics it suggests about 5 to 10 cm. The limits behind the words are rules of thumb, and many of them still wait to be checked against real recordings. Miciri helps you place the mic and set the gain; it does not replace treating your room.

After the tests, the Record page listens while you read or sing, and compares that with a reference phrase you gave it earlier. It keeps only numbers here too. For speech it looks at seven things (level, distance, lows, highs, tone, pitch and reading speed), for singing at two.

## Platforms and hosts

- **Windows 10 or 11 (x64):** VST3. It needs the WebView2 Runtime.
- **macOS on Apple silicon:** VST3 and Audio Unit.
- **Tracks:** mono and stereo.
- **Not available:** Intel Macs, Windows on ARM, Linux, AAX (Pro Tools), and a standalone app.

| Host | System | Format | Tested so far |
| --- | --- | --- | --- |
| REAPER 7.82 | Windows | VST3 | Automated tests (2026-11-26) |
| REAPER 7.86 | macOS | VST3 and Audio Unit | Automated tests on one Apple M1 (2026-12-25); later changes have not been re-tested on a Mac |
| Cubase 15 | Windows | VST3 | Tried by hand on a mono track: the window opens and the test steps run through (2026-11-24); offline export not tested |

Not tested yet: Cubase on macOS, FL Studio, GarageBand, Logic, and every other host. What each test covered is written down in [DAW_COMPATIBILITY](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/DAW_COMPATIBILITY.md) and [KNOWN_ISSUES](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/KNOWN_ISSUES.md).

## Build from source

There is no download yet, so building is the only way to try Miciri today. You need CMake, Ninja, a C++17 compiler and a JUCE 8.0.8 checkout. A plain `git clone` gives you the `dev` branch, which holds no source code, so ask for `feature/v1`:

```sh
git clone --branch feature/v1 https://github.com/synchain-oss/miciri.git
cd miciri
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DJUCE_PATH=<JUCE checkout>
cmake --build build
```

After the first release there will be an installer for newcomers and a zip for people who manage their own plugin folders. Neither will be signed or notarized.

## Documents

These documents live on the `feature/v1` branch:

- [User guide](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/USER_GUIDE.md): the steps, the report and the Record page
- [Privacy](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/PRIVACY.md)
- [Host compatibility](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/DAW_COMPATIBILITY.md) and [known issues](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/KNOWN_ISSUES.md)
- [Algorithms and thresholds](https://github.com/synchain-oss/miciri/blob/feature/v1/docs/ALGORITHMS.md) (in Chinese)
- [Changelog](https://github.com/synchain-oss/miciri/blob/feature/v1/CHANGELOG.md)

## License

Miciri is free and open source under the [GPL-3.0-or-later](LICENSE).

## More from Synchain

Miciri is made by [Synchain](https://www.synchain.ca/).

- [SCVB](https://github.com/synchain-oss/scvb): automatic pan and level balancing for many vocal tracks
- [Rinne](https://github.com/synchain-oss/rinne): a plugin pair that feeds a channel back into itself (in development)
