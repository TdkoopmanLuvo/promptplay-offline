#!/bin/zsh
# PromptPlay Offline: one-time setup on a Mac (Apple silicon, 16 GB memory).
# Downloads two open models through Ollama (about 8 GB) and builds the app. Afterwards everything runs without internet.
# Start afterwards with scripts/offline/promptplay-offline.command.
set -e
cd "$(dirname "$0")/../.."

fail() { echo "\n$1"; exit 1; }
[[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] || fail "This needs a Mac with Apple silicon (M1 or newer)."
mem_gb=$(( $(sysctl -n hw.memsize) / 1073741824 ))
(( mem_gb >= 16 )) || fail "This needs 16 GB of memory; this Mac has ${mem_gb} GB."
command -v node >/dev/null || fail "Install Node.js 20 or newer first (https://nodejs.org), then run this again."
(( $(node -p 'process.versions.node.split(".")[0]') >= 20 )) || fail "Node.js 20 or newer is needed."
command -v ollama >/dev/null || fail "Install Ollama first (https://ollama.com/download), open it once, then run this again."
curl -fsS -m 3 http://127.0.0.1:11434/api/tags >/dev/null || fail "Ollama is installed but not running. Open the Ollama app and run this again."
free_gb=$(( $(df -k "$HOME" | awk 'NR==2 {print $4}') / 1048576 ))
(( free_gb >= 15 )) || fail "About 15 GB of free disk space is needed (models + app); ${free_gb} GB is free."

echo "1/3 Game model: Ministral 3B (Mistral AI, Apache-2.0), about 3 GB"
ollama pull ministral-3:3b
echo "2/3 Check model: luvo-core (Qwen2.5 7B, Apache-2.0, with Luvo's instructions), about 4.7 GB"
ollama pull qwen2.5:7b
ollama create luvo-core:0.1 -f scripts/offline/luvo-core.Modelfile
if [[ "${SKIP_BUILD:-}" == 1 ]]; then echo "3/3 Skipped (SKIP_BUILD=1)"; else
  echo "3/3 Building the app (needs internet this once)"
  npm ci --no-audit --no-fund
  NEXT_TELEMETRY_DISABLED=1 npm run build
fi
echo "\nReady. Start PromptPlay Offline with: scripts/offline/promptplay-offline.command"
echo "Then switch Wi-Fi off and make a game."
