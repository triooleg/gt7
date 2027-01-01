# Apex Radio on Windows 10 and 11

[Overview](../../README.en.md) · [Linux](../en/Linux.md) · [Discord](../en/Discord.md)

Use a 64-bit Windows PC with .NET Framework 4.8 and the Visual C++ x64 runtime. Connect the PC, phone and PS5 to the same home network. Keep the PC awake during the race. No Docker, WSL or separate Python installation is needed.

## Install

1. Download [ApexRadioSetup-3.41.0-beta.exe](https://ap-radio.yoleotard.com/ApexRadioSetup-3.41.0-beta.exe). The installer is unsigned. Compare the result of the PowerShell command below with the [published SHA-256](https://ap-radio.yoleotard.com/ApexRadioSetup-3.41.0-beta.exe.sha256).
2. Run the installer, choose **English** and select **Install**. Starting automatically when you sign in is optional.
3. Allow the first voice download and preparation to finish. The program checks the downloaded files against the shipped hashes. Keep internet access available for this step.

~~~powershell
Get-FileHash "$HOME\Downloads\ApexRadioSetup-3.41.0-beta.exe" -Algorithm SHA256
~~~

![Installer with English selected](../en/windows/setup.png)

## Pair your phone

Turn on the PS5 and start GT7. If several consoles appear, select yours and click **Connect PS5**. If discovery fails, enter the local IPv4 address shown in the console's network settings. **Demo** lets you explore the dashboard without a console.

![PS5 discovery](../en/windows/search.png)

Scan the QR code or open the address shown under **PC and phone remote**. Enter the current code if asked. The screenshots use sample values. Use **Copy link** to reopen the remote after pairing. **Unpair all remotes** revokes existing sessions. Use **New code** for a fresh pairing code.

![Server with a sample remote address](../en/windows/pair.png)

Select the remote language independently, then select the speech language under sound settings. Tap **Enable voice** once to allow browser audio. For the PS5 audio route, follow [Discord setup](../en/Discord.md). For installation on a phone, see [Phone setup](https://ap-radio.yoleotard.com/?lang=en#phone).

## Updates and recovery

The tray app checks GitHub at launch and every three hours. A red dot and version badge appear when an update is available. After leaving the race, select **Update**. Compatible installations download only the changed application package. A full installer is available if required.

![Update badge example](../en/windows/update.png)
![Tray menu example](../en/windows/tray.png)

Closing the window leaves the tray app running. Stop the server before switching to another computer. If the remote cannot connect, check the current address, private network firewall rules and Wi-Fi client isolation. Run only one telemetry server for the same console. Keep license codes, pairing codes and Discord credentials out of screenshots.
