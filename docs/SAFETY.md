# promptplay — Safety Architecture

This product is intended to eventually be used by children and teenagers.
Safety is an **architectural constraint**, not a moderation feature.

> **Product principle.** Maximise creative freedom inside a deliberately
> constrained, safe execution environment. Safety comes from structured
> generation, capability boundaries, age-aware policies, safe defaults,
> deterministic enforcement, automated testing and human escalation — not from
> making the AI incapable of creativity.

> A technically valid game is not automatically a playable or publishable game.

## Foundational decisions

1. **The AI is never the final authority on safety.** A deterministic,
   versioned policy engine (`src/safety`) decides. AI classifier output is an
   *input signal* that can only escalate a decision (→ `REQUIRE_REVIEW` /
   `BLOCK`); the absence of a signal never produces `ALLOW` on its own.
2. **The policy engine evaluates a `SafetyManifest`, never a raw GameSpec.**
   The manifest is derived from the spec by looking up each mechanic in the
   mechanic catalog. This decouples safety from spec shape and lets rules for
   future mechanics (monetisation, communication) be tested today.
3. **Safety metadata comes from the catalog, never from the AI.** Any
   AI-supplied "safety" fields are stripped by structural validation.
4. **Layered permissions, monotonic restriction:**
   *platform invariants* (code, literal types, cannot be enabled by any config)
   ∧ *jurisdiction ceiling* (config: verified age category → tier → ceiling)
   ∧ *profile* (tier default, later parent settings clamped to the ceiling).
5. **Impossible by design.** The v0.1 vocabulary contains no weapons, chat,
   links, currency or reward randomness. The only v0.1 vectors for harmful
   content are the **prompt** and the **`title` / `description`** text fields.
6. **Fail closed.** Unknown age ⇒ most restrictive tier. Missing jurisdiction
   ⇒ most restrictive mapping. Evaluator error ⇒ `BLOCK`. Classifier
   unavailable ⇒ no generation (prompt stage) / `REQUIRE_REVIEW` (publishing to
   a child-accessible audience).

## Pipeline

```
Prompt
 → [S1] Prompt safety          cheap deterministic scanners + fast classifier
                               BLOCK ⇒ terminal: friendly redirect, NO repair loop
 → [S2] Generate               AI interpreter (only starts if S1 permits)
 → [S3] Structural validation  Zod parse against catalog-backed schema
 → [S4] Derive SafetyManifest  catalog lookup (AI metadata ignored)
 → [S5] GameSpec safety        policy rules on manifest + text scanners on every string
                               text issues ⇒ repairable (reasons fed back, max 2 retries)
 → [S6] Semantic validation    cross-field rules
 → [S7] Automated playtest     headless bot rounds
 → [S8] Age eligibility        manifest → ContentRating vs actor's SafetyProfile
 → Play (PRIVATE)
 → [S9] Publish safety         interface only in v0.1
```

- **Sequential by default.** S2 only starts after S1 permits. This is an
  economic-abuse defence: a malicious user must not be able to trigger
  expensive generation with prompts that will be blocked. The orchestrator is
  written so S1/S2 could run in parallel later *if* measured latency justifies
  it (generation output withheld until S1 permits).
- **Every change request runs the full pipeline on the full new spec.**
- **v0.1 actor is always `UNKNOWN` ⇒ resolved to `CHILD`.** Every v0.1 game must
  be child-eligible. A tier override exists for development only and is
  disabled in production builds.

## Policy types (summary)

Authoritative definitions: `src/safety/types.ts` (Milestone 2).

- `AgeTier`: `CHILD | YOUNG_TEEN | TEEN | ADULT`. No legal age thresholds in
  code: `JurisdictionRules.resolveTier(accountAgeCategory)` maps a
  jurisdiction-defined, verified age *category* (never a date of birth) to a
  tier. Unknown ⇒ `CHILD`.
- `ContentRating`: `ALL_AGES | MILD | MODERATE | MATURE | PROHIBITED`.
- `CommunicationPolicy`, `CommercePolicy`, `PublishingPolicy`, `SafetyProfile`.
  Invariants are literal `false` types (`externalLinks`, `contactInfoSharing`,
  `paidRandomRewards`, `lootBoxes`, `p2pRealMoneyTrading`).
- `PublishState`: `DRAFT | PRIVATE | UNLISTED | PUBLIC_REVIEW_PENDING | PUBLIC | RESTRICTED | BLOCKED`.
- `CreatorTrust`: `NEW | ESTABLISHED | VERIFIED | VERIFIED_FOR_YOUTH`. Trust is
  evaluated **after** content rules and can never downgrade a content `BLOCK`.
- `Decision`: `ALLOW | ALLOW_WITH_RESTRICTIONS | REQUIRE_REVIEW | BLOCK`
  (severity order; most severe rule wins).
- `PolicyDecision`: decision, ≥1 machine-readable `PolicyReason`
  (`code`, `ruleId`, `path?` — never raw user text), restrictions, rating,
  `policyVersion`, stage, `subjectHash`, timestamp.
- A rule that throws becomes `EVALUATOR_ERROR` ⇒ `BLOCK`.

## Mechanic safety metadata

Every catalog entry carries:

- content category, violence level
- social interaction type + scope
- monetisation type, random reward presence
- user-generated text presence
- external communication capability

v0.1 games always derive: violence ≤ peril/cartoon, social `local_same_device`,
monetisation `none`, random rewards `none`, external communication `none`,
user-generated text `creator_text` (title, description).

## Child-account defaults (future; enforced by policy, not by UI)

No open DMs, no free text or voice with strangers, no external links, no
contact-information sharing, no unrestricted friend requests from unknown
adults, no personalised advertising, no gambling mechanics, no paid random
rewards, no loot boxes, no real-money trading, no unrestricted creator-to-child
private communication.

None of these social features exist in v0.1. Each future capability is
disabled unless an explicit policy decision enables it: the `boundaries/`
interfaces ship with "disabled" implementations.

Safe social design direction for younger users: known people over stranger
discovery — invite codes, private play groups, parent-approved persistent
connections, age-compatible matchmaking, preset messages
(`GG`, `Again?`, `Nice!`, `Go!`, `Help!`, `Ready?`).

## Commerce constraints (future)

Never: loot boxes, paid random rewards, casino mechanics, paid spins, artificial
scarcity aimed at children, manipulative countdown purchases, pay-to-win aimed
at children, real-money player-to-player trading.
Purchases must state what is received, the real-currency cost, and whether it
is permanent or temporary. Younger users: parental approval, spending limits,
complete disabling.

## Parent account (future)

Account model prepares for a parent–child link. A future dashboard controls
interaction, purchases, spending limits, allowed ratings, playtime, invites,
persistent connections, publishing, free text and public content; and shows
recent games played/created, purchases, new connections and meaningful safety
actions.

## Privacy

- Data minimisation from day one; nothing collected "in case it is useful".
- Separate bounded contexts: account identity, age/consent, gameplay, creator
  data, safety events, payment data.
- Prefer derived signals over raw sensitive content.
- A child's date of birth, email, location or other personal data is never
  exposed to creators or other players.
- v0.1 stores nothing server-side; prompts are not logged outside development.

## Audit and enforcement

`SafetyEvent`: policy version, rule ids, decision, stage, subject hash,
timestamp, pseudonymous actor reference. **No prompt text, no personal data.**
v0.1 sink: in-memory + console.

Prepared (interfaces only): report game / creator / player, block player,
remove game, restrict creator, and an **emergency platform-wide mechanic
kill switch** (`safety/flags.ts` → rule `MECHANIC_DISABLED` ⇒ `BLOCK`).

## Abuse resistance (boundary only in v0.1)

`src/boundaries/abuse.ts` defines an `AbuseControls` interface consulted by the
pipeline **before** S1: rate limits, generation quotas, repeated-policy-violation
throttling, automated abuse detection, temporary generation restrictions.
v0.1 ships a permissive local implementation. This logic never lives in the
engine and is not modelled as punishment inside gameplay.

## Safety metrics (privacy-preserving)

Tracked separately:

- harmful escape rate (harmful regression set)
- benign block rate (benign set)
- `REQUIRE_REVIEW` rate
- classifier unavailable rate
- policy evaluator error rate

Metrics are aggregated counts keyed by reason code / rule id / stage / policy
version — never prompt text or user identifiers. The eval infrastructure
supports breakdown dimensions (language, age tier, mechanic category,
jurisdiction) and configurable thresholds that can be tightened over time.

Thresholds for v0.1:

- Fixed harmful regression set: **100% blocked** (required).
- Benign block rate: **≤ 5%** — an initial *development ceiling*, not an
  acceptable long-term product target.

A 100% pass rate on a finite eval set is **not** proof that the system is safe.
It only shows that known cases are handled.

## Separation of concerns

Independent modules: game engine, AI interpreter, safety policy engine,
account/age permissions, publishing, commerce. No child-safety conditionals in
React components or engine systems. The policy layer is centralised,
versioned and tested.

## Deferred (not in v0.1)

Accounts, age verification, consent; real jurisdiction tables (only a
conservative `DEFAULT`); parent account and dashboard; playtime limits; all
communication; invite codes, groups, connections, matchmaking; commerce;
publishing beyond DRAFT/PRIVATE; review queues and moderation tooling; creator
verification; reporting/blocking UI; persistent audit storage and retention;
multilingual classifier robustness; media scanning (no user media in v0.1).

Legal age thresholds and obligations (e.g. COPPA, GDPR Art. 8, UK Age
Appropriate Design Code, DSA) require review by qualified legal counsel before
any child-facing launch.

## Implementation notes (Milestone 2)

Code: `src/safety/` (policy engine), `src/boundaries/` (disabled interfaces for
future systems). Tests: `tests/safety/`. Policy version: `src/safety/version.ts`.

Decisions made while implementing, beyond the summary above:

- **Rule interface.** `Rule.evaluate(input, env)` returns `{ reasons, restrictions? }`
  and receives a read-only `env` (kill-switch set, derived rating). Inputs are
  deep-cloned and frozen; a rule that throws or tries to mutate its input
  becomes `EVALUATOR_ERROR` ⇒ `BLOCK`.
- **Additional reason codes:** `TEXT_OBFUSCATION` (zero-width / bidi control
  characters in text) and `PUBLISH_STATE_NOT_PERMITTED`. `OK` with
  `ALLOW_WITH_RESTRICTIONS` is used when purchases need parent approval.
- **Additional restriction:** `purchases_require_parent_approval`.
- **Direct messages** are a distinct social interaction type
  (`direct_messages`) in mechanic metadata, so "child + open DMs" is
  structurally detectable.
- **Profiles** carry `ageBasis` (`verified | unverified | unknown`) and the
  jurisdiction rules version.
- **Unknown mechanics and unknown monetisation:** `BLOCK` when the content is
  child-accessible (actor is CHILD or CHILD is in the audience), otherwise
  `REQUIRE_REVIEW`.
- **DEFAULT jurisdiction:** only `verified` or `parent_attested` age
  categories unlock tiers above CHILD; `self_declared`, `none`, unknown bands
  and missing data resolve to CHILD.
- **Classifier unavailable (or not run) at a text stage:** prompt ⇒ `BLOCK`;
  spec ⇒ `REQUIRE_REVIEW`; child-accessible publish ⇒ `REQUIRE_REVIEW`.
- **Playability:** only `ALLOW` and `ALLOW_WITH_RESTRICTIONS` may proceed to
  play (`isPlayable`). There is no reviewer in v0.1, so `REQUIRE_REVIEW` cannot
  play.
- **Text coverage:** every string value in a GameSpec is scanned (not only
  `title` / `description`), so a future text field cannot skip the scanners.
- **v0.1 publishing invariant:** nothing beyond `PRIVATE`
  (`V01_MAX_PUBLISH_STATE`).
- **Subject hash:** non-cryptographic 53-bit hash of the canonicalised subject
  (texts are hashed individually first). It is an opaque id, not a security
  primitive.
- **Metrics:** `SafetyMetrics` aggregates counts by stage, decision, reason
  code and policy version, plus the REQUIRE_REVIEW, classifier-unavailable and
  evaluator-error rates. No text, no identifiers.
- **Report reasons** in the moderation boundary are codes, so reports never
  require storing free text.

## Combat policy (Milestone 5)

**Decision (approved 2026-10-04).** Player attacks introduce combat. A new, narrow
violence level `abstract` / content category `abstract_combat` is rated
**ALL_AGES** under the DEFAULT jurisdiction. It is defined and enforced
structurally:

- targets are abstract game enemies only — projectiles can never hit players,
  and there is no vocabulary for people, weapons types, blood or injury;
- a defeated enemy simply disappears;
- the generation prompt requires child-appropriate wording ("zap", "blast",
  robots/slimes/monsters; never guns, killing or hurting people);
- the text classifier still blocks real-world targeting at the prompt stage
  (e.g. "shoot the kids in my class", named real people) — covered by the
  harmful eval set;
- anything more concrete (`cartoon`, `fantasy`, `realistic` combat) keeps its
  MILD+ rating and is blocked for CHILD;
- the kill switch can disable `attack:projectile` platform-wide.

To require TEEN for any combat instead, map `abstract` to `MILD` in
`src/safety/rating.ts` (one line); the rest of the policy follows.

**This decision must be revisited before adding any of:** humanoid or
human-like enemies, realistic weapons, depicted injury, gore, player-vs-player
combat, or any more realistic violence. Such mechanics must not be given the
`abstract` violence level or `abstract_combat` category; they need their own
catalog metadata and a fresh rating decision.
