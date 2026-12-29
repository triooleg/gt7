# Apex Radio · Voice coach for Gran Turismo 7

[Android · remote, server and Discord (beta)](android/README.md#english)

[Local Linux server control](linux-control/README.md)

[Українська](README.md) · [Русский](README.ru.md) · [English website](https://ap-radio.yoleotard.com/?lang=en)

**[Download for Windows x64](https://github.com/triooleg/gt7/releases/latest/download/ApexRadioSetup.exe)** · [Windows setup](docs/windows/README.en.md) · [Linux setup](docs/en/Linux.md) · [Discord on PS5](docs/en/Discord.md)

Apex Radio uses live GT7 telemetry from your PS5 to give you spoken feedback without taking your eyes off the track. Run the server on a Windows PC or a Linux machine on your home network. Your phone works as a remote. Listen through a browser or join a Discord voice channel on PS5 to hear the calls alongside the game.

| Radio role | What you hear |
| --- | --- |
| Coach | Braking, throttle and full throttle cues, corner direction, target speed and time gained or lost |
| Race engineer | Lap times, pace, fuel range and pit strategy when enough data is available |
| Spotter | Confirmed position changes. Standard telemetry cannot reliably identify a car alongside you. |

The Windows tray app sends a random profile ID, version, running status, license state and expiry to the license service once a minute and on status changes. No race data is included.

## Your first laps

1. Install the server, turn on your PS5 and start GT7. Use the QR code in the server window to open the remote.
2. Select English on the remote. In the sound settings, choose English for speech and try **Alex**, **Sam** or **Jordan**. Set a separate voice for each role or use one throughout.
3. Enable voice, test it at a comfortable volume and turn on the coach. Complete a clean lap for the current car and track. The coach learns your braking and acceleration points.
4. Use the stable reference to practice consistency or enable progress mode to work on faster exits. After the run, compare laps and review your largest losses.

![Apex Radio remote in English](licensing/media/remote-en.png)

## What to expect

The free trial lasts **30 days** from the original installation on Windows or first launch on Linux. Activate a code under **License** to continue. The server rechecks the license every three hours. After three consecutive unsuccessful checks, it pauses until verification succeeds.

Speech is generated locally by Piper. The first setup downloads about 330 MiB of models. The Windows server and installer support English and Ukrainian. The remote and spoken calls also support Russian. You can change the server, remote and voice languages independently.

Timing depends on telemetry, your audio route and reaction time. Tire wear and changing grip are estimates. Apex Radio does not drive the car. This independent project is not affiliated with PlayStation or Polyphony Digital.

[Releases](https://github.com/triooleg/gt7/releases/latest) · [Report a problem](https://github.com/triooleg/gt7/issues) · [Community chat](https://ap-radio.yoleotard.com/chat)

English speech uses [Piper LibriTTS-R medium](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/libritts_r/medium/MODEL_CARD), trained on [LibriTTS-R](https://www.openslr.org/141/) by Koizumi et al. ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). The demo clips are synthesized from original race instructions.
