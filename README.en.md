# Apex Radio · Voice coach for Gran Turismo 7

Track and Pace keep the same turn numbers when you change cars on a saved layout. Grey zones lack reliable comparison data. Enable Progress to let the coach learn when lifting off the throttle works on a dry track. Stability mode follows the reference lap.

**3.41.0 · Type C telemetry beta.** Start GT7 before connecting. Auto tries C, then falls back to A. Retry Auto in diagnostics before driving if necessary. Driver shows wheel surfaces and acceleration. Tap a lap in Pace for technique feedback. Braking performance estimates do not measure tyre wear.

**Remote 3.13** · Swipe between Track, Driver, Pace and Pits. In Pace, tap a lap and select a corner on the map. Red marks time lost and green marks time gained.

Android filters low-frequency rumble. For questions using your PC microphone, open Local AI remote from the Windows tray. Pair it, enable voice and questions, turn off wake listening and select Check device. Before driving, install one compatible engine (whisper.cpp or faster-whisper). Hold the button, ask a short question and release. Audio stays on this PC. This mode cannot change settings.

[Beta survey through 1 March 2027](https://ap-radio.yoleotard.com/beta?lang=en) · Open it from the server to fill in your serial number. Write at least 150 characters in the final answer. Your active trial or licence will be extended by 365 days.

**3.41.0** · Voice control. Enable voice, then open Session → Ask the engineer and enable questions and listening. Choose Coach, Jarvis or a custom wake name. Before driving, allow the microphone and wait for Vosk to download. Android with a local server can learn 3–5 spoken examples. Try “Coach, how much fuel?” or “Coach, pedals only”. For Windows and Linux keep the HTTPS remote open.

Before driving, enable voice and questions, then tap “Check device”. This check does not use the microphone. Review the size and tap “Install and listen”. For an existing model, just enable listening. Use unmetered Wi-Fi on Android. High-end Android devices may qualify for Ukrainian Vosk Small. An existing Nano model is kept.

Ask “When should I brake for the next turn?”, “Why am I slowing down?” or “Full summary”. Braking and throttle distances are relative to the reference turn entry. “Quiet for one lap” keeps pedal calls. “Speak earlier” and “Speak later” shift pedal calls in 25 ms steps, up to 100 ms either way for this session.

Choose two laps in your history to compare pedal inputs and driving lines on the map. The coach suggests practice goals based on recurring time losses. · Enable Virtual rival under Coach and turn on background reports to hear your gap on clear straights. After driving, open My driving in lap history. Ratings, drills and progress charts require comparable laps for this car and track.

[Official website](https://ap-radio.yoleotard.com/?lang=en) · [Discord on PS5](docs/en/Discord.md) · [Українська](README.md) · [Русский](README.ru.md)

Apex Radio turns live GT7 telemetry from your PS5 into spoken braking and throttle cues. It learns a reference lap for each car and track. Listen on your phone, through headphones or alongside game audio in a PS5 Discord call.

**My driving** is available in lap history after a session. Tap a map segment to compare time and exit speed, check your target for three consecutive successful laps and save a PNG result card. The engineer reports median race pace in the pits when at least three comparable laps are available.

**Laps to go** includes the current lap. For timed races, set the duration in the strategy panel. The ≈ symbol marks a pace estimate. The engineer calls 10, 5, 3, 2 and the final lap when there is room on a straight. Fuel range is calculated separately.

**Android remote without a certificate.** Install the APK, open the Windows or Linux remote in Chrome, then choose Quick → Install remote on home screen → Open in Apex Radio. Confirm the address and pair on first use. Pin the remote using the button above it. Only use HTTP on a trusted home network.

## Choose where to run the server

| Platform | Download | Get started |
|---|---|---|
| **Android 8+** · server and remote in one app | **[APK 3.41.0 · beta](https://ap-radio.yoleotard.com/ApexRadio-3.41.0-beta.apk)** | [Set up without a PC](android/README.md#english) |
| **Windows 10 / 11 x64** · no Docker or WSL required | **[Installer 3.41.0 beta](https://ap-radio.yoleotard.com/ApexRadioSetup-3.41.0-beta.exe)** | [Windows walkthrough](docs/windows/README.en.md) |
| **Linux** · Ubuntu 24.04 and Docker | **[Source ZIP with setup wizard](https://github.com/triooleg/gt7/archive/refs/heads/main.zip)** | [Install on Linux](docs/en/Linux.md) · [Local control panel](#linux-control-panel) |

**Use one active receiver per PS5.** Keep both devices on the same home network. For phone-only play, start the server in the app and choose **Remote → This phone**. If a desktop server is already running, select **Remote → PC / Linux** instead. Each server keeps its own history.

**Discord on Android.** We confirmed that calls sent from a Redmi Note 10 Pro running Android 13 were audible on PS5. Start the phone server, enable Coach and leave “Audio with screen locked” on. Once Discord shows “Live”, switch apps or lock the screen. Try the [12-second audio test](docs/en/Discord.md) before driving.

| Radio role | What you hear |
| --- | --- |
| Coach | Braking, throttle and full throttle cues, corner direction, target speed and time gained or lost |
| Race engineer | Lap times, pace, fuel range and pit strategy when enough data is available |
| Spotter | Confirmed position changes. Standard telemetry cannot reliably identify a car alongside you. |

The Windows tray app sends a random profile ID, version, running status, license state and expiry to the license service once a minute and on status changes. No race data is included.

## Your first laps

1. Start GT7 and open the remote. On Windows, scan the QR code in the server window. On Linux, use the address printed by the installer. On Android, tap **Remote**.
2. Select English on the remote. In the sound settings, choose English for speech and try **Alex**, **Sam** or **Jordan**. Set a separate voice for each role or use one throughout.
3. Enable voice, test it at a comfortable volume and turn on the coach. Complete a clean lap for the current car and track. The coach learns your braking and acceleration points.
4. Use the stable reference to practice consistency or enable progress mode to work on faster exits. After the run, compare laps and review your largest losses.

![Apex Radio remote in English](licensing/media/remote-en.png)

## Linux control panel

The optional local service on port 8793 can start or stop the receiver, change the panel password and show session counts, completed laps, CPU load, memory and free disk space. It stays available while the receiver is stopped. Use it on a trusted home network. [Deployment commands and service configuration (Russian)](linux-control/README.md).

## What to expect

The free trial lasts **30 days** from installation on Android or Windows, or first launch on Linux. Activate a code under **License** to continue. The server rechecks the license every three hours. After three consecutive unsuccessful checks, it pauses until verification succeeds.

Windows and Linux use local Piper speech. Windows downloads about 330 MiB of models during setup. The Android app includes short calls and uses Android offline speech for dynamic phrases. The Windows server and installer support English and Ukrainian. The remote and spoken calls also support Russian. You can change the server, remote and voice languages independently.

Timing depends on telemetry, your audio route and reaction time. Tire wear and changing grip are estimates. Apex Radio does not drive the car. This independent project is not affiliated with PlayStation or Polyphony Digital.

[Stable release](https://github.com/triooleg/gt7/releases/latest) · [Android beta](https://ap-radio.yoleotard.com/ApexRadio-3.41.0-beta.apk) · [Report a problem](https://github.com/triooleg/gt7/issues) · [Community chat](https://ap-radio.yoleotard.com/chat)

English speech uses [Piper LibriTTS-R medium](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/libritts_r/medium/MODEL_CARD), trained on [LibriTTS-R](https://www.openslr.org/141/) by Koizumi et al. ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). The demo clips are synthesized from original race instructions.

## Race storage

Starting in 2.16.0 the server compresses new telemetry without dropping frames and reads older recordings. Back up before upgrading. Older versions cannot read schema 3. With the server stopped, run `python scripts/compact_races.py data/homecat.sqlite data/compact.sqlite` to create a separate verified copy. Add `--legacy` for schema 2. The default brake hold for a stopped review is 5 seconds.
