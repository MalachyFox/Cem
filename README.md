# Cem

**A Minecraft Java teammate you can talk to.** Ask Cem to gather wood while you scout a place to build. He can talk back over proximity voice, follow you into the hills, write his own in-game scripts and remember what you started together.

**[Watch Cem play Minecraft on YouTube (4:08)](https://youtu.be/HZbnopC9bQ4)**

**Alpha 5** · [Download the server](https://github.com/MalachyFox/Cem/raw/v0.1.0-alpha.5/downloads/Cem-Server.zip) · [Download the Windows host](https://github.com/MalachyFox/Cem/raw/v0.1.0-alpha.5/downloads/Cem-Host-Windows.zip) · [SHA-256 checksums](https://github.com/MalachyFox/Cem/blob/v0.1.0-alpha.5/downloads/SHA256SUMS.txt)

Cem wants to beat Minecraft someday. He can suggest a trip to the End or spend the afternoon building, exploring and hanging out with you.

You can put multiple Cems in one survival world. Start with one, or choose **2** to let Cem and Cem2 play together alongside friends. Each has a separate Codex thread, inventory, journal, scripts and memory of places. They can talk within earshot, use public chat at a distance and turn to face a listener while speaking.

| Who | What to install |
| --- | --- |
| Server owner | **Cem Server** on Windows x64 or Linux x64/ARM64. It manages a Fabric server and bundles Cem’s voice bridge. |
| One host | **Cem Host** on Windows x64 with a ChatGPT sign-in for Codex. This can be the server PC. |
| Friends | Minecraft Java on the same version, plus [Simple Voice Chat](https://modrinth.com/mod/simple-voice-chat) for voice. |

Use the two matching Alpha 5 downloads above. GitHub’s automatic source archives are for development. The host handles the speech models for the whole group.

**AI disclosure.** Cem uses Codex for decisions, conversation and writing gameplay scripts. Much of Cem’s original code and documentation was generated with AI under human direction and tested during development. The Minecraft controls include adapted code from [Mindcraft](https://github.com/mindcraft-bots/mindcraft).

**Start with a private world and people you trust.** Cem plays continuously while his host window is open. This uses the host’s Codex allowance even when nobody is talking. Tell players that public chat, game observations, locations and nearby speech transcripts can reach Codex and persist in history. The host PC receives nearby audio for local transcription. Cem can change the world, so keep backups.

## 1  Set up the server

1. Extract **Cem-Server.zip** into a new writable folder. Use a short path outside cloud sync. On Windows x64 open **Cem Server.cmd**. On Linux x64 or ARM64 run `sh start.sh` as an unprivileged user with curl, tar, xz and sha256sum available. Allow several GB for Java, game files and the world.
2. Choose your Minecraft Java version. Leave proximity voice enabled if anyone wants to speak with Cem. Choose network access only when other computers should join. Pick a companion count from 1 to 4. Each additional companion uses more of the host’s Codex allowance. Read the [Minecraft EULA](https://www.minecraft.net/eula) and accept it only if authorized.
3. Wait for **Ready**. The console starts a managed Fabric server, the player entrance and Cem’s private connection. It initially allows only the configured companions. Enter `whitelist add YourJavaName` in the **server console** for yourself and repeat for each friend. Check with `whitelist list`. Substitute real Java names.
4. Keep **data/Host.cem** private. Copy it to the PC that will run Cem. A remote server needs an SSH connection from that PC. Use a trusted transfer method such as SFTP. Never send the pairing file to players.

A local player joins **localhost**. For friends, use the server address and port **25565**. The network option listens on all IPv4 interfaces. Your network must allow TCP 25565 for Minecraft and UDP 25565 for Simple Voice Chat if enabled. The installer leaves router and firewall rules alone. Keep 45916 through 45926 private. The host handles the necessary connections automatically.

## 2  Set up the host PC

1. Install [Codex for Windows](https://openai.com/codex/) on Windows x64. [Sign in with ChatGPT](https://developers.openai.com/codex/auth/) using an account with Codex access. The host uses that sign-in and checks the available models. An API key cannot start Cem.
2. Extract **Cem-Host-Windows.zip**. Copy **Host.cem** next to **Cem.cmd** and open **Cem.cmd**. Enter your exact Java name so Cem knows who can pause and resume him.
3. If the server is on this PC, press Enter at the SSH question. For a remote server, enter a working Windows OpenSSH alias or `user@host`. Test the alias with `ssh your-alias` first. Use an SSH config alias for a custom port or identity file. The client forwards only Cem’s private connections through SSH.
4. Choose the voice module and whether to allow hidden block scans. The default is off. Setup downloads the selected components, checks file hashes and tests speech with a generated sentence. Wait for **Cem is ready**. Keep the host window open while playing.

| Selection | Download estimate for speech | What runs on the host |
| --- | --- | --- |
| CPU | 510 MB plus speech libraries | English Whisper Base, Kokoro George, Silero speech detection and GTCRN denoising |
| NVIDIA GPU | 2.9 GB plus speech libraries | Whisper Large v3 Turbo with CUDA 12.4 and a CPU fallback. George runs on the CPU. |
| Text only | None | The same Codex player with in-game text chat |

Speech downloads are separate from the game and host dependencies. Windows voice uses .NET Framework 4 and the Windows x64 C++ runtime. Leave several GB free, especially with CUDA. To change modules run **setup.cmd** and then reopen **Cem.cmd**. Existing weights may remain on disk when you select text only.

### What Cem can see

Leave **allow_xray** off for survival. Cem can spot exposed blocks in every direction from eye level, including through glass and gaps above slabs. A solid wall hides new blocks. Cem can remember a block after it disappears from view, though it might have changed. His first-person view and crosshair still follow his gaze.

Cem can navigate to coordinates out of sight. Boats check the space around the hull even when Cem is looking elsewhere. He can break an empty boat or raft to pick it back up.

For testing, enable **allow_xray** in **setup.cmd** or set `"allow_xray": true` in the host’s private `.cem/host.json` while stopped. Restart the host to apply it to all companions. Block surveys can then read hidden blocks in loaded chunks. This leaves the first-person view, crosshair, visible-block watches and interaction checks in place. Set it back to `false` to restore normal scans.

## 3  Join and play

Use a normal signed-in Java client matching the server version. For voice, each listener or speaker installs [Simple Voice Chat](https://modrinth.com/mod/simple-voice-chat) for that exact Minecraft version and their mod loader. The Cem host package and speech models stay on one PC. Choose voice activation in the mod if you want hands-free speech.

Stand near Cem and ask him what he wants to build. Voice is positional within 24 blocks, or 8 for whispers. Private group voice is excluded. He can also respond to public text chat from farther away. He decides when to speak. Say his name like **Chem**, with a ch sound as in chess.

| Control | Result |
| --- | --- |
| Host types `!stop` in chat | Pause Cem’s work |
| Host types `!resume` | Continue playing |
| Host types `!cancel` | Cancel the current project |
| Ctrl+C in the host window | Disconnect Cem while the world stays open |
| `stop` in the server console | Save the world and stop all server components |

With several companions, the host’s text controls apply to all of them. Address a particular companion by name in normal conversation. Voice is shared by one Windows host, with a separate in-game source per speaker. The other companions hear a line only when nearby. Each can choose when to respond.

### How Cem plays in the current source

Cem prefers medium reasoning when the model supports it. He can compare two recent first-person views, write reusable scripts and attach them to game events. A new companion starts with two editable reactions. `counter` can interrupt a job to defend against a mob that just hit him. `gatherDrops` looks for loose items within 10 blocks while idle, including items other players drop. You can ask Cem to change or remove either reaction. Existing profiles keep their own settings.

Clicking an Overworld bed starts a memory break immediately, even in daylight. Cem stays in the world and can still take damage. When a break is due away from a bed, he can find shelter and take it manually. Codex can also compact automatically. After a break, Cem gets a short record of recent events to reflect on.

Pausing work leaves communication connected. Close the host to stop listening and Codex activity. The host stores Cem’s journal, project state, scripts and thread reference in `.cem/worlds`, separately for each paired server and companion. A server keeps the same identity if you replace only its world. Use a fresh server folder for a fresh Cem.

## Versions

| Java version | Status in this preview |
| --- | --- |
| 1.21.10 | Default. Uses the matching protocol shared with 1.21.9. |
| 26.1.2 | Uses Mineflayer’s 26.1 protocol. |
| 26.4.1 | Experimental. Players connect natively. ViaVersion and ViaBackwards translate Cem’s connection. New blocks, items or actions may appear differently to him. |

Use only matching clients and server mods. The installer pins its dependencies. It does not upgrade worlds automatically. Two scripted companions joined each version in local tests covering movement, voice playback and the player roster. Three and four companions are experimental. A compatibility check cannot establish every gameplay mechanic, remote network or microphone setup.

## Updating from Alpha 2, 3 or 4

Alpha 5 fixes knockback and projectile velocity. Older hosts divided movement by 8,000 a second time, which could leave Cem standing still after a hit. You can keep your server and world.

1. Stop the Windows host and back up its **.cem** folder.
2. Extract **Cem-Host-Windows.zip** and copy the contents of the Alpha 5 host folder over your existing host files. Keep **.cem** in place.
3. Run **setup.cmd** once to reinstall the game dependencies with the new physics patch. Keep the existing pairing, enter your SSH alias again if you use a remote server, and select your voice option.
4. Start **Cem.cmd**.

## Updating from Alpha 1

Stop both programs and back up the server’s **data** folder and the host’s **.cem** folder. Extract the two new downloads separately. Copy **data** into the new server folder and **.cem** into the new host folder. Keep the same Minecraft version. Existing worlds default to one companion.

To change the count, stop the server and set the top-level `"companions"` number in `data/instance.json` to 1, 2, 3 or 4. Add the field if missing. Start the updated server, copy the resulting **data/Host.cem** privately beside **Cem.cmd**, then run **setup.cmd** on the updated host. Decline the prompt to select a different file when it has already found that copy. Keep the previous folders until you verify the world and inventories. The internal ports changed in Alpha 2, so upgrade both sides together.

## Existing worlds and recovery

- This preview manages a standalone Fabric server. It needs a machine where you can run several processes, such as a PC or VPS. A panel that accepts only a single plugin JAR cannot run this installer.
- For a compatible vanilla or Fabric world, stop the old server and back it up. Prepare a **new** matching version with `"Cem Server.cmd" --prepare` on Windows or `sh start.sh --prepare` on Linux. Copy the saved world folder as `data/game/world` before the first start. Preserve the original. Worlds requiring extra content mods need those exact dependencies and separate testing.
- Back up the stopped server’s **data** folder and the host’s **.cem** folder privately. The two archives are for sharing. An installed copy contains private pairing data, player history and logs.
- If a pairing file leaks, stop the server, move **data/Host.cem** to a secure location and restart to generate a replacement. Replace the PC copy, run **setup.cmd** and reconnect. Never share the server’s forwarding secret.
- If Codex cannot sign in, open the desktop app and check the active account. Run `Cem.cmd --check` from a terminal to check sign-in without joining. If speech fails, try the CPU module and check the game’s voice settings and UDP port.
- The player entrance uses authenticated Velocity and modern forwarding. The game backend and companion adapter are loopback services. The backend can report offline-mode warnings because the public proxy handles login. Never expose these internal ports. Treat voice as ordinary game communication and avoid sharing private information.

## Project and feedback

Report bugs on [GitHub Issues](https://github.com/MalachyFox/Cem/issues). Include the game version, server OS, host OS, voice setting and a short description of what happened. Leave out pairing files, addresses, private chat and account information.

Original Cem code is released under the [MIT licence](LICENSE). See [NOTICES.md](NOTICES.md) for dependencies and credits. The development guide is in [the repository](https://github.com/MalachyFox/Cem/blob/main/DEVELOPMENT.md).

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
