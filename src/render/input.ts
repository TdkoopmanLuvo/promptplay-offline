import type { InputFrame } from "@/engine";
import { t } from "@/i18n/lang";

/** Shared-keyboard bindings, assigned to human players in order. */
export const KEY_BINDINGS = [
  { move: "WASD", dashKey: "Q", jumpKey: "E", fireKey: "F", up: "KeyW", down: "KeyS", left: "KeyA", right: "KeyD", dash: "KeyQ", jump: "KeyE", fire: "KeyF" },
  { move: "Pijltjes", dashKey: "Rechter Shift", jumpKey: "Enter", fireKey: "/", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", dash: "ShiftRight", jump: "Enter", fire: "Slash" },
  { move: "IJKL", dashKey: "U", jumpKey: "O", fireKey: "H", up: "KeyI", down: "KeyK", left: "KeyJ", right: "KeyL", dash: "KeyU", jump: "KeyO", fire: "KeyH" },
  { move: "Numpad 8456", dashKey: "Numpad 7", jumpKey: "Numpad 9", fireKey: "Numpad 0", up: "Numpad8", down: "Numpad5", left: "Numpad4", right: "Numpad6", dash: "Numpad7", jump: "Numpad9", fire: "Numpad0" },
] as const;

/**
 * With a single human on the keyboard, P1 may also use the second binding
 * (arrow keys, Right Shift, Enter, /): children often reach for the arrows.
 * With two or more humans the bindings stay strictly separate.
 */
const soloBindings = (humanCount: number, k: number) => (humanCount === 1 && k === 0 ? [KEY_BINDINGS[0], KEY_BINDINGS[1]] : [KEY_BINDINGS[k]]);

/** Human-readable controls for binding k, listing only abilities the game has. */
export function bindingLabel(k: number, abilities: readonly string[], canFire = false, humanCount = 2): string | null {
  const b = KEY_BINDINGS[k];
  if (!b) return null;
  const move = b.move === "Pijltjes" ? t("Pijltjes", "Arrow keys") : b.move;
  const dashKey = b.dashKey === "Rechter Shift" ? t("Rechter Shift", "Right Shift") : b.dashKey;
  const parts: string[] = [humanCount === 1 && k === 0 ? t("WASD of pijltjes", "WASD or arrow keys") : move];
  if (abilities.includes("dash")) parts.push(`${dashKey} ${t("sprint", "dash")}`);
  if (abilities.includes("jump")) parts.push(`${b.jumpKey} ${t("springen", "jump")}`);
  if (canFire) parts.push(`${b.fireKey} ${t("schieten", "fire")}`);
  return parts.join(" · ");
}

const GAME_KEYS = new Set<string>(KEY_BINDINGS.flatMap((b) => [b.up, b.down, b.left, b.right, b.dash, b.jump, b.fire]));

export function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
}

export class KeyboardInput {
  private down = new Set<string>();

  private onDown = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target) || !GAME_KEYS.has(e.code)) return;
    e.preventDefault();
    this.down.add(e.code);
  };
  private onUp = (e: KeyboardEvent) => {
    this.down.delete(e.code);
  };
  private onBlur = () => this.down.clear();
  private onFocusIn = (event: FocusEvent) => {
    if (isTypingTarget(event.target)) this.down.clear();
  };
  private onVisibility = () => {
    if (document.hidden) this.down.clear();
  };

  attach(): () => void {
    window.addEventListener("keydown", this.onDown);
    window.addEventListener("keyup", this.onUp);
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("focusin", this.onFocusIn);
    document.addEventListener("visibilitychange", this.onVisibility);
    return () => {
      window.removeEventListener("keydown", this.onDown);
      window.removeEventListener("keyup", this.onUp);
      window.removeEventListener("blur", this.onBlur);
      window.removeEventListener("focusin", this.onFocusIn);
      document.removeEventListener("visibilitychange", this.onVisibility);
      this.down.clear();
    };
  }

  /** Input frames indexed by player id; `humanIds[k]` uses binding k. */
  frames(humanIds: readonly number[], playerCount: number, touchKeys: readonly string[] = []): InputFrame[] {
    const out: InputFrame[] = Array.from({ length: playerCount }, () => ({ dx: 0, dy: 0, dash: false, jump: false }));
    humanIds.forEach((id, k) => {
      const bs = soloBindings(humanIds.length, k);
      if (!bs[0]) return;
      const any = (key: "up" | "down" | "left" | "right" | "dash" | "jump" | "fire") => bs.some((b) => this.down.has(b![key]) || (k === 0 && touchKeys.includes(b![key])));
      out[id] = {
        dx: ((any("right") ? 1 : 0) - (any("left") ? 1 : 0)) as -1 | 0 | 1,
        dy: ((any("down") ? 1 : 0) - (any("up") ? 1 : 0)) as -1 | 0 | 1,
        dash: any("dash"),
        jump: any("jump"),
        fire: any("fire"),
      };
    });
    return out;
  }
}
