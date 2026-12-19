# PromptPlay Offline

Type a game idea, get a playable, bot-tested game. On your own Mac, with Wi-Fi off.

A small open model (Ministral 3B by Mistral AI) writes a structured game spec. **luvo-core**, the layer around it,
checks the spec against the idea, repairs it, plays it with bots and says honestly what it left out. A deterministic
engine runs the game. Nothing leaves the computer: the server refuses every connection that is not to localhost.

| Generator model | Model alone (1 try) | Model + luvo-core | Median time per game |
|---|---|---|---|
| Ministral 3B | 20/47 | **44/47** | 27 s |
| Ministral 8B | 35/47 | **44/47** | 82 s |

16 game ideas, 47 checks, fully offline on a MacBook Air M4 (16 GB). Details, method and limits:
[docs/SCORECARD.md](docs/SCORECARD.md).

![scorecard](docs/scorecard/scorecard.png)

## Try it

Needs a Mac with Apple silicon and 16 GB memory, [Ollama](https://ollama.com/download), Node.js 20+ and about 15 GB of
free disk.

```bash
git clone https://github.com/TdkoopmanLuvo/promptplay-offline.git
cd promptplay-offline
scripts/offline/install.command        # once: ~8 GB of models through Ollama, then builds the app
scripts/offline/promptplay-offline.command
```

It opens http://127.0.0.1:3200. Switch Wi-Fi off and make a game. The studio is in Dutch and English.

## How it works

- [docs/OFFLINE.md](docs/OFFLINE.md): what "offline" guarantees and how it is enforced.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): prompt → GameSpec → validation → repair → bot playtest → engine.
- [docs/SAFETY.md](docs/SAFETY.md): the safety checks on ideas and games.
- Intent alignment: `src/pipeline/align-intent.ts`. Pipeline: `src/pipeline/run.ts`.

```bash
npm test && npm run typecheck
```

## License

Source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE.md): free for personal use, education,
research and other noncommercial use. Commercial use needs a separate license: info@getluvo.nl.
Models: see [NOTICE.md](NOTICE.md).

Made by Luvo (https://play.getluvo.nl).
