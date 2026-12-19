import { DJ_LIMITS, ENERGY_LABEL, energyArc, TRANSITION_LABEL, type DjEditOp, type DjPlan, type TransitionKind } from "./dj";
import { AUDIO_TRANSITION_LABEL, MAX_TEMPO_SHIFT, pickFor, transitionFor, type AudioMix, type AudioTrackMeta } from "./dj-audio";

/**
 * "Pas aan met woorden" for the audio DJ. The words are read by the same fixed rules as before
 * (parseDjEdit in dj.ts, no AI); here each change is applied to a mix of real audio tracks. Each edit
 * changes only its own part; the rest of the mix stays as it was.
 *
 * What works on audio: transitions (longer, shorter, kind), energy at the start, the end or everywhere
 * (by choosing other tracks for those places), the low tones of the whole mix, the tempo of the whole mix
 * (time-stretch, max 8 %), the length, and replacing, removing or adding tracks. What cannot: drums,
 * chords or melody on their own, because in a recording they are mixed together.
 */

export interface DjRow { id: string; reasons: string[]; /** Chosen by the maker: never swapped out by an energy edit. */ pinned?: boolean }
export interface DjChoice { kind: TransitionKind; bars: number | null }
export interface DjState { plan: DjPlan; rows: DjRow[]; choices: (DjChoice | undefined)[]; tempo: number; bassDb: number }
export interface DjEditOutcome { state: DjState; changes: string[]; notes: string[] }

const ENERGIES = ["calm", "normal", "wild"] as const;
const LEVEL_DB = [-30, -6, 0, 3, 6] as const;
export const bassDbFromLevel = (level: number | undefined) => (level === undefined ? 0 : LEVEL_DB[Math.max(0, Math.min(4, level))]!);
const GROUP_WORD = { drums: "de drums", chords: "de akkoorden", melody: "de melodie" } as const;
const pct = (x: number) => `${Math.round(Math.abs(x) * 100)} %`;

/** The transition kind the maker (or the plan) wants at place i. */
export const wantedKind = (st: DjState, i: number): TransitionKind =>
  st.choices[i]?.kind ?? (i === st.rows.length - 2 && st.plan.lastTransition ? st.plan.lastTransition : st.plan.transition);

export function applyAudioEdit(state: DjState, ops: DjEditOp[], pool: AudioTrackMeta[], mix: AudioMix | null, seconds: number): DjEditOutcome {
  let st: DjState = { ...state, rows: state.rows.map((r) => ({ ...r })), choices: [...state.choices], plan: { ...state.plan } };
  const changes: string[] = [];
  const notes: string[] = [];
  const meta = new Map(pool.map((m) => [m.id, m]));
  const n = () => st.rows.length;
  const places = (which: number | "all" | "last") => (which === "all" ? Array.from({ length: n() - 1 }, (_, i) => i) : which === "last" ? [n() - 2] : [which]).filter((i) => i >= 0 && i < n() - 1);
  const index = (i: number) => (i < 0 ? n() + i : i);

  for (const op of ops) {
    switch (op.op) {
      case "transitionBars": {
        for (const i of places(op.which)) {
          const cur = mix?.transitions[i];
          if (!cur || cur.kind === "cut" || cur.kind === "echo") { notes.push(`Overgang ${i + 1} is ${cur ? AUDIO_TRANSITION_LABEL[cur.kind].toLowerCase() : "er niet"}: die heeft geen lengte in maten.`); continue; }
          const bars = Math.max(2, Math.min(DJ_LIMITS.maxTransitionBars, op.dir > 0 ? cur.bars * 2 : Math.floor(cur.bars / 2)));
          if (bars === cur.bars) { notes.push(`Overgang ${i + 1} is al ${op.dir > 0 ? "zo lang" : "zo kort"} als kan (${bars} maten).`); continue; }
          st.choices[i] = { kind: wantedKind(st, i), bars };
          changes.push(`Overgang ${i + 1}: ${cur.bars} → ${bars} maten`);
        }
        break;
      }
      case "transitionKind": {
        for (const i of places(op.which)) {
          st.choices[i] = { kind: op.kind, bars: st.choices[i]?.bars ?? null };
          changes.push(`Overgang ${i + 1}: ${TRANSITION_LABEL[op.kind].toLowerCase()}`);
          const a = meta.get(st.rows[i]!.id), b = meta.get(st.rows[i + 1]!.id);
          if (a && b) { const real = transitionFor(a, b, op.kind, null); if (real.kind !== op.kind && real.note) notes.push(`Overgang ${i + 1}: ${real.note}.`); }
        }
        break;
      }
      case "energy": {
        const shift = (e: DjPlan["start"]) => ENERGIES[Math.max(0, Math.min(2, ENERGIES.indexOf(e) + op.dir))]!;
        const plan = { ...st.plan };
        if (op.part !== "end") plan.start = shift(plan.start);
        if (op.part !== "start") plan.end = shift(plan.end);
        if (plan.start === st.plan.start && plan.end === st.plan.end) { notes.push(op.dir > 0 ? "Steviger dan dit kiest de DJ niet: het staat al op energiek." : "Rustiger dan dit kiest de DJ niet: het staat al op rustig."); break; }
        st.plan = plan;
        const arc = energyArc({ ...plan, tracks: n() });
        const used = new Set(st.rows.map((r) => r.id));
        st.rows = st.rows.map((r, i) => {
          const m = meta.get(r.id);
          if (!m || r.pinned || m.source !== "house" || m.energy === arc[i]) return r;
          const prev = i > 0 ? meta.get(st.rows[i - 1]!.id) ?? null : null;
          const next = i + 1 < st.rows.length ? meta.get(st.rows[i + 1]!.id) ?? null : null;
          used.delete(r.id);
          const pick = pickFor(plan, arc[i]!, prev, pool, used, next);
          if (!pick) { used.add(r.id); return r; }
          used.add(pick.id);
          changes.push(`Nummer ${i + 1}: ${m.name} → ${meta.get(pick.id)!.name} (${ENERGY_LABEL[arc[i]!]})`);
          return { id: pick.id, reasons: [...pick.reasons, "gekozen voor jouw aanpassing"] };
        });
        if (!changes.length) notes.push("De nummers pasten al bij die energie; er is niets vervangen.");
        break;
      }
      case "level": {
        if (op.group !== "bass") { notes.push(`In een mix van echte opnames kan de DJ ${GROUP_WORD[op.group]} niet apart zachter of harder zetten: alles zit samen in één opname. Alleen de lage tonen (bas en kick) kunnen apart.`); break; }
        const db = op.change === "off" ? -30 : op.change === "normal" ? 0 : Math.max(-18, Math.min(6, st.bassDb + (op.change > 0 ? 4 : -6)));
        if (db === st.bassDb) { notes.push("De lage tonen staan al zo."); break; }
        st.bassDb = db;
        changes.push(db <= -30 ? "Lage tonen (bas en kick) bijna helemaal weg in de hele mix" : db === 0 ? "Lage tonen weer normaal" : `Lage tonen ${db > 0 ? "+" : ""}${db} dB in de hele mix`);
        break;
      }
      case "tempo": {
        const t = Math.max(-MAX_TEMPO_SHIFT, Math.min(MAX_TEMPO_SHIFT, Math.round((st.tempo + op.dir * 0.04) * 100) / 100));
        if (t === st.tempo) { notes.push(`Verder dan ${pct(MAX_TEMPO_SHIFT)} ${op.dir > 0 ? "sneller" : "langzamer"} gaat niet: dan gaat het geluid hoorbaar achteruit.`); break; }
        st.tempo = t;
        changes.push(t === 0 ? "Tempo van de hele mix weer normaal" : `Hele mix ${pct(t)} ${t > 0 ? "sneller" : "langzamer"} (alle nummers uitgerekt, toonhoogte blijft gelijk)`);
        break;
      }
      case "length": {
        const target = Math.max(30, Math.min(DJ_LIMITS.maxSeconds, Math.round(seconds * (op.dir > 0 ? 1.3 : 0.75))));
        st.plan = { ...st.plan, seconds: target };
        changes.push(`Mix ${op.dir > 0 ? "langer" : "korter"}: ongeveer ${Math.round(target / 60 * 10) / 10} minuten (zelfde nummers, ${op.dir > 0 ? "langere" : "kortere"} stukken)`);
        break;
      }
      case "replace": {
        const i = index(op.index);
        if (i < 0 || i >= n()) { notes.push(`Nummer ${op.index + 1} zit niet in de mix.`); break; }
        const used = new Set(st.rows.map((r) => r.id));
        const prev = i > 0 ? meta.get(st.rows[i - 1]!.id) ?? null : null;
        const arc = energyArc({ ...st.plan, tracks: n() });
        const next = i + 1 < n() ? meta.get(st.rows[i + 1]!.id) ?? null : null;
        const pick = pickFor(st.plan, arc[i]!, prev, pool, used, next);
        if (!pick) { notes.push("Er is geen ander nummer meer over."); break; }
        changes.push(`Nummer ${i + 1}: ${meta.get(st.rows[i]!.id)?.name} → ${meta.get(pick.id)!.name}`);
        st.rows[i] = { id: pick.id, reasons: [...pick.reasons, "vervangen op jouw verzoek"] };
        break;
      }
      case "remove": {
        const i = index(op.index);
        if (n() <= DJ_LIMITS.minTracks) { notes.push(`Een mix heeft minstens ${DJ_LIMITS.minTracks} nummers.`); break; }
        if (i < 0 || i >= n()) { notes.push(`Nummer ${op.index + 1} zit niet in de mix.`); break; }
        changes.push(`Nummer ${i + 1} (${meta.get(st.rows[i]!.id)?.name}) weggehaald`);
        st.rows.splice(i, 1);
        st.choices.splice(Math.min(i, st.choices.length), 1);
        break;
      }
      case "add": {
        if (n() >= DJ_LIMITS.maxTracks) { notes.push(`Meer dan ${DJ_LIMITS.maxTracks} nummers kan niet.`); break; }
        const used = new Set(st.rows.map((r) => r.id));
        const last = meta.get(st.rows.at(-1)!.id) ?? null;
        const pick = pickFor(st.plan, energyArc({ ...st.plan, tracks: n() + 1 }).at(-1)!, last, pool, used);
        if (!pick) { notes.push("Er is geen ander nummer meer over."); break; }
        st.rows.push({ id: pick.id, reasons: [...pick.reasons, "toegevoegd op jouw verzoek"] });
        st.plan = { ...st.plan, tracks: Math.min(DJ_LIMITS.maxTracks, n()) };
        changes.push(`Nummer ${n()} toegevoegd: ${meta.get(pick.id)!.name}`);
        break;
      }
    }
  }
  st = { ...st, plan: { ...st.plan, tracks: Math.max(DJ_LIMITS.minTracks, Math.min(DJ_LIMITS.maxTracks, st.rows.length)) } };
  return { state: st, changes, notes };
}
