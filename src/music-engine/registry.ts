/**
 * Every part a music generator is built from, with its licence as checked on 30 Nov 2026, and the one
 * decision that matters for PromptPlay: may it be used in a commercial feature?
 *
 * - "cleared": open source, the licence allows commercial use, origin and rights are clear.
 * - "evaluation": may be used in a closed, non-commercial test (a preview), NOT in a commercial feature,
 *   because something about its rights is still unclear (written below as `open`).
 * - "blocked": the licence does not allow our use.
 *
 * A model is only as clear as its least clear part. The gate (usableFor) is the only way the server decides
 * whether AI audio may run, so a commercial mode can never use an unclear model by accident.
 * Sources: docs/music-engine/licences-2026-11-30.md.
 */
export type Clearance = "cleared" | "evaluation" | "blocked";
export type Purpose = "evaluation" | "commercial";

export interface Component {
  id: string;
  name: string;
  role: "code" | "weights" | "data";
  version: string;
  source: string;
  /** SPDX id as declared by the authors, or "none". */
  licence: string;
  /** Is the licence text itself shipped with the files we use? */
  licenceFile: boolean;
  /** Where it comes from, when it is derived from something else. */
  derivedFrom?: string;
  /** What the authors say about training data (weights only). */
  trainingData?: string;
  clearance: Clearance;
  /** What is still unclear; empty when cleared. */
  open: string[];
  /** Obligations when we ship it (notices, attribution). */
  obligations: string[];
}

export const COMPONENTS: readonly Component[] = [
  {
    id: "composer", name: "PromptPlay componist en synthesizer (eigen code)", role: "code", version: "branch feat/music-engine",
    source: "src/music/*", licence: "proprietary (PromptPlay)", licenceFile: true, clearance: "cleared", open: [], obligations: [],
  },
  {
    id: "acestep-cpp", name: "acestep.cpp (C++ inference)", role: "code", version: "973517b (2026-11-17)",
    source: "https://github.com/ServeurpersoCom/acestep.cpp", licence: "MIT", licenceFile: true, clearance: "cleared", open: [],
    obligations: ["MIT-licentietekst meeleveren"],
  },
  {
    id: "ggml", name: "ggml (tensor library, submodule)", role: "code", version: "submodule of acestep.cpp 973517b",
    source: "https://github.com/ServeurpersoCom/ggml (fork of ggml-org/ggml)", licence: "MIT", licenceFile: true, clearance: "cleared", open: [],
    obligations: ["MIT-licentietekst meeleveren"],
  },
  {
    id: "acestep-vendor", name: "cpp-httplib (MIT), yyjson (MIT), minimp3 (CC0), mp3enc (MIT)", role: "code", version: "vendored in acestep.cpp 973517b",
    source: "acestep.cpp/vendor, acestep.cpp/mp3", licence: "MIT AND CC0-1.0", licenceFile: true, clearance: "cleared", open: [],
    obligations: ["MIT-licentieteksten meeleveren"],
  },
  {
    id: "acestep-dit-turbo", name: "ACE-Step 1.5 DiT turbo (acestep-v15-turbo-Q8_0.gguf)", role: "weights", version: "GGUF Q8_0, sha256 288f708a…",
    source: "https://huggingface.co/Serveurperso/ACE-Step-1.5-GGUF (converted from ACE-Step/Ace-Step1.5)", licence: "MIT", licenceFile: true,
    derivedFrom: "ACE-Step/Ace-Step1.5 (ACE Studio, StepFun)",
    trainingData: "Volgens de makers gelicentieerde muziek, publiek domein/royaltyvrij en synthetische MIDI-naar-audio; annotatie met eigen modellen en Gemini 2.5 Pro. Niet door ons te controleren.",
    clearance: "evaluation",
    open: [
      "De officiële gewichtenrepo heeft alleen een MIT-label, geen licentiebestand (open vraag op Hugging Face).",
      "Trainingsdata zijn niet openbaar; de claim ‘gelicentieerd en royaltyvrij’ is niet te controleren.",
      "Annotatie met Gemini 2.5 Pro: mogelijke voorwaarden van Google voor het gebruik van uitvoer bij modeltraining niet uitgezocht.",
    ],
    obligations: ["MIT-licentietekst en copyright ACEStep meeleveren"],
  },
  {
    id: "acestep-base-dit", name: "ACE-Step 1.5 base DiT (acestep-v15-base-Q5_K_M.gguf, optioneel: losse partijen)", role: "weights", version: "GGUF Q5_K_M, sha256 b7a5c6d1…",
    source: "https://huggingface.co/Serveurperso/ACE-Step-1.5-GGUF (converted from ACE-Step/acestep-v15-base)", licence: "MIT", licenceFile: true,
    derivedFrom: "ACE-Step/acestep-v15-base (ACE Studio, StepFun)",
    trainingData: "Volgens de modelkaart: gelicentieerde nummers, royaltyvrije/auteursrechtvrije muziek en synthetische MIDI-naar-audio.",
    clearance: "evaluation",
    open: ["Zelfde punten als de turbo-DiT: geen licentiebestand in de officiële repo, trainingsdata niet te controleren."],
    obligations: ["MIT-licentietekst en copyright ACEStep meeleveren"],
  },
  {
    id: "acestep-lm-0.6b", name: "ACE-Step 1.5 5Hz LM 0.6B (acestep-5Hz-lm-0.6B-Q8_0.gguf)", role: "weights", version: "GGUF Q8_0, sha256 bdaf9e29…",
    source: "https://huggingface.co/Serveurperso/ACE-Step-1.5-GGUF (converted from ACE-Step/acestep-5Hz-lm-0.6B)", licence: "MIT", licenceFile: true,
    derivedFrom: "Qwen3-0.6B (Apache-2.0), verder getraind door ACE Studio",
    trainingData: "Zelfde corpus en annotatie als de DiT.",
    clearance: "evaluation",
    open: ["Zelfde punten als de DiT.", "Afgeleid van Qwen3 (Apache-2.0): de Apache-vermelding moet mee; dat is geen belemmering."],
    obligations: ["MIT-licentietekst meeleveren", "Apache-2.0-vermelding van Qwen3 meeleveren"],
  },
  {
    id: "acestep-vae", name: "ACE-Step 1.5 VAE (vae-BF16.gguf, Oobleck-architectuur)", role: "weights", version: "GGUF BF16, sha256 0599862a…",
    source: "https://huggingface.co/Serveurperso/ACE-Step-1.5-GGUF (converted from ACE-Step/Ace-Step1.5/vae)", licence: "MIT", licenceFile: true,
    derivedFrom: "Oobleck-autoencoder-architectuur uit stable-audio-tools (code MIT)",
    clearance: "evaluation",
    open: [
      "Niet bevestigd of de VAE-gewichten vanaf nul zijn getraind of zijn verfijnd vanaf Stable Audio Open (dan zou de Stability AI Community License gelden, zoals bij DiffRhythm).",
    ],
    obligations: ["MIT-licentietekst meeleveren"],
  },
  {
    id: "qwen3-embedding-0.6b", name: "Qwen3-Embedding-0.6B (tekst-encoder, Q8_0)", role: "weights", version: "GGUF Q8_0, sha256 972f2325…",
    source: "https://huggingface.co/Qwen/Qwen3-Embedding-0.6B", licence: "Apache-2.0", licenceFile: false, clearance: "cleared",
    open: [], obligations: ["Apache-2.0-licentietekst en NOTICE meeleveren (de GGUF-repo levert het bestand niet mee: zelf toevoegen)"],
  },
];

export interface ModelEntry {
  id: string;
  label: string;
  /** The backend id a worker reports for this model (worker/backends). */
  backend: string;
  components: string[];
  aiGenerated: boolean;
}

/** Models PromptPlay can make music with. The composer always works, in the browser, without any worker. */
export const MODELS: readonly ModelEntry[] = [
  { id: "composer", label: "PromptPlay-componist", backend: "browser", components: ["composer"], aiGenerated: false },
  {
    id: "acestep-1.5-turbo-q8", label: "ACE-Step 1.5 turbo", backend: "acestep-cpp",
    components: ["acestep-cpp", "ggml", "acestep-vendor", "acestep-dit-turbo", "acestep-base-dit", "acestep-lm-0.6b", "acestep-vae", "qwen3-embedding-0.6b"],
    aiGenerated: true,
  },
];

const ORDER: Record<Clearance, number> = { cleared: 0, evaluation: 1, blocked: 2 };

/** A model is as clear as its least clear component; unknown ids are blocked. */
export function modelClearance(modelId: string): Clearance {
  const model = MODELS.find((m) => m.id === modelId);
  if (!model) return "blocked";
  let worst: Clearance = "cleared";
  for (const id of model.components) {
    const c = COMPONENTS.find((x) => x.id === id);
    const cl: Clearance = c ? c.clearance : "blocked";
    if (ORDER[cl] > ORDER[worst]) worst = cl;
  }
  return worst;
}

/** May this model run for this purpose? Commercial needs "cleared"; a closed evaluation also allows "evaluation". */
export function usableFor(modelId: string, purpose: Purpose): boolean {
  const c = modelClearance(modelId);
  return purpose === "commercial" ? c === "cleared" : c !== "blocked";
}

/** Everything still open for a model, per component. */
export function openPoints(modelId: string): { component: string; open: string[] }[] {
  const model = MODELS.find((m) => m.id === modelId);
  if (!model) return [{ component: modelId, open: ["Onbekend model"] }];
  return model.components.flatMap((id) => {
    const c = COMPONENTS.find((x) => x.id === id);
    return c && c.open.length ? [{ component: c.name, open: c.open }] : [];
  });
}
