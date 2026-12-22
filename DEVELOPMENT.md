# Working on Cem

The install guide is in README.md. These notes cover the Windows development tree. The release ZIPs contain everything a host needs to begin setup.

## Layout

- `client/player` owns each companion’s Codex thread, game tools, event stream, scripts and local memory. `client/Cem.md` is the personality prompt.
- `client/game` contains the adapted Mindcraft controls and pinned Mineflayer patches. `client/game/voice` contains the speech workers. Voice never supplies the game’s decision model.
- `server/src` contains the Java components. `server/instance.mjs` owns the Fabric backend, authenticated entrance and local-only adapter. `server/mods.json` pins per-version dependencies.
- `client/options.mjs` maps each accepted version to its game protocol. Update this mapping, the Java mod metadata, the manifest, the setup menu and the integration test together.

## Build and test

Use Node 22.24 x64, npm 10 and PowerShell on Windows. Run `npm ci --ignore-scripts`, then `node node_modules/patch-package/index.js --error-on-fail` inside `client/game`. For the optional audio tests run `npm ci --ignore-scripts` in `client/game/voice`, then `node client/voice-install.mjs cpu` from the repository root. Voice setup downloads model files.

Build the plugin JARs with the following command, supplying paths to a Java 21 executable, Eclipse compiler 3.40.0, Velocity 3.5.1 build 615 and the Simple Voice Chat Fabric 1.21.10 JAR version 2.6.28. Velocity and Simple Voice Chat are compile-time dependencies. Their binaries stay outside the ZIPs.

```powershell
./tools/build.ps1 -Java $java -Compiler $ecj -Velocity $velocity -VoiceChat $voice
$tests = @('test/release.test.mjs','client/player/checks.mjs') + (Get-ChildItem client/player -Filter '*.test.mjs').FullName
node --test $tests
node tools/package.mjs
```

The package builder copies selected files and creates both ZIPs in `outputs`. Build from a clean checkout and review the contents. Keep host settings, worlds, runtime files and pairing material private.

## Local game checks

With Java 25 on PATH or `CEM_TEST_JAVA` pointing to its executable, run `node test/minecraft.mjs 1.21.10 --eula-accepted` only if authorized and the [Minecraft EULA](https://www.minecraft.net/eula) has been accepted. Use the same command with 26.1.2 and 26.4.1 in sequence. The test uses a new loopback-only instance in `work`, ports 55261, 45916, 45918, 45919 and 45921, and two scripted players. It checks the advertised player protocol, private gate, movement, generated view, voice playback and both rosters without starting a Codex turn. Append `--four` to exercise four concurrent game connections. Append `--speech` after `--eula-accepted` to test a synthesized line through the shared host and both game connections with installed speech weights. Check a real signed-in friend, microphone audio and remote SSH separately before treating a build as stable.

The launcher checks the active Codex sign-in before play. The app server verifies the account type again and uses its model list. No Codex key or account files belong in this tree.
