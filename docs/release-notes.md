# Cem v0.1.0-alpha.1 — A Minecraft teammate you can talk to

Cem joins your Minecraft Java world as a player. Ask him to gather wood, suggest a place to build or talk through a plan while you explore. He can start projects of his own, remember what happened in this world and write small scripts to control his character.

This first alpha is for trusted groups testing a backed-up world. Cem can make mistakes and change your builds.

## What to download

1. **Server owner** — Extract `Cem-Server.zip` into a new folder on Windows x64 or Linux x64/ARM64. This sets up a managed Fabric server and requires permission to run multiple processes. The server includes the Cem voice bridge. Use the normal Minecraft whitelist for players.
2. **One Windows x64 host** — Extract `Cem-Host-Windows.zip` and open `Cem.cmd`. The host needs Codex signed in with ChatGPT, plus SSH access if the server is remote. Copy the server’s `Host.cem` file to this PC privately. Never post it in an issue or send it to players.
3. **Friends** — Join with the matching Java version. Install [Simple Voice Chat](https://modrinth.com/mod/simple-voice-chat) if you want proximity speech. Only the host needs Codex.

Read the [setup guide](https://github.com/MalachyFox/Cem/blob/v0.1.0-alpha.1/README.md) for the walkthrough. The two named ZIPs are the installers. First launch downloads required components. The host can choose text only, CPU speech or NVIDIA GPU speech.

## Before you play

- Cem runs continuously while connected and uses the host’s Codex allowance, including between conversations. Press Ctrl+C in the host window to disconnect him.
- Tell everyone before they join. Nearby voice audio goes to the host PC for local transcription. Transcripts, public chat, player locations and game observations can go to Codex and persist in history.
- Try 1.21.10 or 26.1.2 first. Support for 26.4.1 is experimental. Protocol translation can affect how Cem perceives newer blocks and items.
- Local tests covered joining, movement, the generated player view and the voice connection. Remote multiplayer voice and the Linux setup still need field testing.

## Feedback

Please include the Minecraft version, server and host operating systems, voice setting, what you asked Cem to do and what happened. Remove addresses, private chat, credentials and player details before sharing logs.

Much of the new code and documentation was generated with AI under human direction. Cem also uses generative AI during play. Built with adapted code from [Mindcraft](https://github.com/mindcraft-bots/mindcraft), using [Mineflayer](https://github.com/PrismarineJS/mineflayer). Cem’s original code is MIT licensed. See the included notices for credits.

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
