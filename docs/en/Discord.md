# Listen to Apex Radio on PS5 through Discord

[Overview](../../README.en.md) · [Windows](../windows/README.en.md) · [Illustrated walkthrough](https://ap-radio.yoleotard.com/discord?lang=en)

Use the same personal Discord account to own the application and to join the voice channel on PS5. The bot checks that its owner is present. You can use browser audio without a Discord bot.

## Create the channel and bot

1. In your Discord server, create a **voice** channel. Turn on Developer Mode under User Settings → Advanced. Right-click or long-press the voice channel and copy its channel ID.
2. Open the [Discord Developer Portal](https://discord.com/developers/applications), select **New Application** and give the bot a name.
3. Under **Installation**, enable **Guild Install** and select **Discord Provided Link**. Add the bot and applications.commands scopes. Grant **View Channels**, **Connect** and **Speak**. Save the settings.
4. Use the install link to invite the bot to your server. Check that the channel inherits those permissions.
5. On the **Bot** page, generate the bot token. Keep it private and enter it only into your local Apex Radio server. If exposed, reset it in the portal.

## Connect and test

In the Windows app select **Discord**. Enter the voice channel ID and the bot token without a Bot prefix. Save the settings. Only one running server should use this bot.

![Windows Discord connection dialog](windows/discord.png)

On PS5 link your Discord account under Settings → Users and Accounts → Linked Services. Open **Game Base → Discord**, choose your server and join the voice channel. Select the Discord output on the Apex Radio remote, choose English speech and play a test phrase. Adjust the game and chat balance before starting a lap.

If you hear nothing, check that the application owner is in the selected voice channel, the bot can connect and speak, and no second instance is using its token. Confirm the local browser test works. If commands arrive late, adjust the voice delay in small steps between runs.

[PlayStation voice chat guide](https://www.playstation.com/en-us/support/games/discord-voice-chat/)
