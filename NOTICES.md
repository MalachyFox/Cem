# Cem community preview

Cem is an independent project. Each host supplies their own eligible Codex sign-in. Everyone who plays Minecraft supplies their own copy of the game.

The host includes adapted Minecraft control code and dependency patches from [Mindcraft](https://github.com/mindcraft-bots/mindcraft). Copyright © 2024 Kolby Nottingham. The MIT license is included as `game/LICENSE` in the host archive. The player uses [Mineflayer](https://github.com/PrismarineJS/mineflayer), Prismarine modules and [QuickJS](https://github.com/justjake/quickjs-emscripten). The in-game preview uses generated material colours. The private server’s skin, game assets, world and credentials are excluded.

The server installer retrieves [Fabric](https://fabricmc.net/), [Fabric API](https://modrinth.com/mod/fabric-api), [FabricProxy-Lite](https://modrinth.com/mod/fabricproxy-lite), [Velocity](https://papermc.io/software/velocity), and optionally [Simple Voice Chat](https://modrinth.com/mod/simple-voice-chat), [ViaVersion](https://modrinth.com/plugin/viaversion) and [ViaBackwards](https://modrinth.com/plugin/viabackwards). Fabric obtains the Minecraft server from Mojang at setup. [Modern forwarding](https://docs.papermc.io/velocity/player-information-forwarding/) protects the backend. The server archive includes Cem’s Java plugin source and compiled plugins.

The Windows launchers download a private [Node.js](https://nodejs.org/) runtime. The server also uses [Eclipse Temurin](https://adoptium.net/). Optional speech packages include [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [Whisper weights](https://huggingface.co/ggerganov/whisper.cpp), [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), [Silero VAD](https://github.com/snakers4/silero-vad) and GTCRN. GPU support uses the downloadable Windows CUDA build. Third-party software and models retain their own licenses and terms.

The original Cem code is available under the MIT licence in `LICENSE`. Modifications and patches to upstream code retain their upstream notices. The host archive includes the licence texts for the patched dependencies in `THIRD-PARTY-LICENSES.md`. Downloads from the original distributors remain subject to their own terms.

Much of the new code, documentation and release text was generated with AI under human direction. Cem also uses generative AI during play. This disclosure describes the work added for Cem and makes no claim about the development process of its upstream projects.

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
