import { PRESS } from "./press";

/** "In het nieuws": links to articles about PromptPlay (src/ui/press.ts). */
export function PressMentions() {
  if (!PRESS.length) return null;
  return (
    <section className="press" data-testid="press" aria-label="In het nieuws">
      <h2>In het nieuws</h2>
      <ul>
        {PRESS.map((p) => (
          <li key={p.url}>
            <a href={p.url} target="_blank" rel="noopener noreferrer">{p.title}</a> <span className="muted small">· {p.outlet}, {p.date}</span>
          </li>
        ))}
      </ul>
      <p className="small"><a href="/nieuws">Het hele verhaal van PromptPlay</a></p>
    </section>
  );
}
