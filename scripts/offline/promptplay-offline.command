#!/bin/zsh
# PromptPlay OFFLINE: dubbelklik dit bestand.
# Start PromptPlay helemaal op deze Mac: Mistral (Ministral 3B, of 8B met PROMPTPLAY_GEN_MODEL) maakt de game, luvo-core controleert hem.
# Eerste keer: scripts/offline/install.command.
# Niets verlaat deze computer: de server weigert elke verbinding naar buiten (src/offline.ts).
# Bewijs voor jezelf: zet wifi uit en maak een game.
# Stoppen: sluit dit Terminal-venster (of Ctrl+C).
set -e
cd "$(dirname "$0")/../.."
PORT=3200
GEN_MODEL=${PROMPTPLAY_GEN_MODEL:-ministral-3:3b}
CHECK_MODEL=luvo-core:0.1

if ! curl -fsS -m 3 http://127.0.0.1:11434/api/tags -o /tmp/pp-offline-tags.json; then
  echo "Ollama draait niet / Ollama is not running. Open the Ollama app and try again."; exit 1
fi
for m in $GEN_MODEL $CHECK_MODEL; do
  if ! grep -q "\"$m\"" /tmp/pp-offline-tags.json; then
    echo "Model $m ontbreekt / is missing. Run scripts/offline/install.command first."; exit 1
  fi
done

# Eigen geheimen voor deze computer (alleen lokaal, nooit in git), één keer aangemaakt.
SECRETS="$HOME/.promptplay-offline"
if [[ ! -f "$SECRETS" ]]; then
  umask 077
  {
    echo "PROMPTPLAY_SESSION_SECRET=$(openssl rand -hex 32)"
    echo "PROMPTPLAY_INVITE_PEPPER=$(openssl rand -hex 32)"
    echo "PROMPTPLAY_AUDIT_HASH_KEY=$(openssl rand -hex 32)"
  } > "$SECRETS"
fi
set -a; source "$SECRETS"; set +a

export PROMPTPLAY_OFFLINE=true
export PROMPTPLAY_LOCAL_AI_ONLY=true PROMPTPLAY_PUBLIC_ACCESS=true NEXT_TELEMETRY_DISABLED=1
export OLLAMA_URL=http://127.0.0.1:11434
export PROMPTPLAY_OLLAMA_GENERATION_MODEL=$GEN_MODEL PROMPTPLAY_OLLAMA_CLASSIFIER_MODEL=$CHECK_MODEL
export PROMPTPLAY_OLLAMA_NUM_CTX=8192 PROMPTPLAY_OLLAMA_CLASSIFIER_NUM_CTX=4096 PROMPTPLAY_OLLAMA_CLASSIFIER_NUM_GPU=22
export PROMPTPLAY_OLLAMA_CLASSIFIER_TIMEOUT_MS=90000
export PROMPTPLAY_DATA_DIR="$HOME/.promptplay-offline-data"
unset GEMINI_API_KEY PROMPTPLAY_OLLAMA_BOOST_URL PROMPTPLAY_INVITES

# Eén keer bouwen (dit moet nog met internet, voor de pakketten); daarna werkt het zonder.
if [[ ! -f .next/BUILD_ID ]]; then
  echo "PromptPlay Offline wordt klaargezet (eenmalig, een paar minuten)..."
  npm run build
fi

echo ""
echo "PromptPlay Offline draait op http://127.0.0.1:$PORT"
echo "Zet gerust je wifi uit: alles werkt op deze Mac. Sluit dit venster om te stoppen."
(sleep 4 && open "http://127.0.0.1:$PORT") &
exec npx next start -H 127.0.0.1 -p $PORT
