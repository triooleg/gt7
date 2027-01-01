# Apex Radio on Linux

[Overview](../../README.en.md) · [Windows](../windows/README.en.md) · [Discord](Discord.md)

Use Ubuntu 24.04 LTS with Docker Engine and Compose, internet access for setup, and the same home network as your PS5. The server uses host networking and the Compose project name homecat80. Check TCP ports 8787 and 8788 and UDP port 33740 before installing. Stop your other Apex Radio server first.

~~~sh
sudo apt update
sudo apt install git
git clone https://github.com/triooleg/gt7.git
cd gt7
sh deploy/easy-linux.sh
~~~

The interactive installer uses Ukrainian prompts. If Docker is missing it offers to install it. Docker group access grants administrative privileges. If you have Docker already, you can instead run the following command from the project directory. Replace the sample address with the PS5 IPv4 address.

~~~sh
sh deploy/install.sh --ps5 192.0.2.25
~~~

Enter the console address in the wizard and confirm with **y** after leaving the race. Wait for the model downloads and voice preparation. Open the displayed address on your phone and enter the pairing code. Select English on the pairing page and in the sound settings.

## Server serial number and beta reward

Open **License** in the settings of your paired remote. Wait for **Server serial number**, then press **Copy**. If your browser blocks clipboard access, select and copy the number manually. Paste it into the [beta survey](https://ap-radio.yoleotard.com/beta?lang=en). You do not need to share your activation code or pairing code.

Through March 1, 2027, inclusive (Kyiv time), participants with an active license or trial can receive 365 extra days once. The server checks online for an extension every three hours. During a trial, you can also reopen **License** to collect the reward. Keep your `data` directory when updating Docker. It holds the installation identity.

## Checks and maintenance

- Run **docker compose ps** and wait for the engineer service to become healthy. Check the latest messages with **docker compose logs --tail 30 engineer**.
- Start a lap to confirm live telemetry. A healthy server alone does not confirm reception from the PS5.
- Stop after the race with **docker compose stop engineer**. Resume with **docker compose start engineer**.
- Keep a backup of your data, settings and credentials before changing versions. Retain the original directory so the next installation can reuse the models and race history.

## Optional offline voice questions

Speech output works without a microphone. For local question recognition install vosk-browser@0.0.8 in a separate folder with npm install --ignore-scripts. Place the original [English](https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip), [Ukrainian](https://alphacephei.com/vosk/models/vosk-model-small-uk-v3-nano.zip) and [Russian](https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip) Vosk archives there. From the repository run **python3 scripts/prepare_wake.py /path/to/folder data**. Use a trusted HTTPS connection on the phone for microphone access.
