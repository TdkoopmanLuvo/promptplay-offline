# Third-party models

PromptPlay Offline does not ship any model weights. `scripts/offline/install.command` downloads them through Ollama
from their publishers, under their own licenses:

- **Ministral 3B / 8B** (`ministral-3:3b`, `ministral-3:8b`) by Mistral AI, Apache-2.0.
- **Qwen2.5 7B** (`qwen2.5:7b`) by Alibaba Cloud, Apache-2.0. `luvo-core:0.1` is this model with Luvo's instructions
  (`scripts/offline/luvo-core.Modelfile`); it is not retrained.

PromptPlay is not affiliated with or endorsed by Mistral AI or Alibaba Cloud.
