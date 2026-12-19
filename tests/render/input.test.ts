import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bindingLabel, KeyboardInput } from "@/render/input";

/** KeyboardInput is DOM-bound; drive its handlers with minimal fake events. */
beforeAll(() => {
  (globalThis as { HTMLElement?: unknown }).HTMLElement ??= class {};
});

function press(input: KeyboardInput, ...codes: string[]) {
  const h = input as unknown as { onDown: (e: unknown) => void };
  for (const code of codes) h.onDown({ code, target: null, preventDefault() {} });
}
function release(input: KeyboardInput, ...codes: string[]) {
  const h = input as unknown as { onUp: (e: unknown) => void };
  for (const code of codes) h.onUp({ code, target: null });
}

describe("keyboard input: multiplayer bindings (must stay as they are)", () => {
  it("P1 uses WASD and P2 uses the arrow keys", () => {
    const input = new KeyboardInput();
    press(input, "KeyD", "ArrowUp");
    const [p1, p2] = input.frames([0, 1], 2);
    expect(p1).toMatchObject({ dx: 1, dy: 0 });
    expect(p2).toMatchObject({ dx: 0, dy: -1 });
  });

  it("arrow keys never move P1 when two humans share the keyboard", () => {
    const input = new KeyboardInput();
    press(input, "ArrowRight", "Enter", "ShiftRight", "Slash");
    const [p1] = input.frames([0, 1], 2);
    expect(p1).toEqual({ dx: 0, dy: 0, dash: false, jump: false, fire: false });
  });

  it("each human keeps their own ability keys", () => {
    const input = new KeyboardInput();
    press(input, "KeyQ", "KeyE", "KeyF", "KeyU");
    const f = input.frames([0, 1, 2], 3);
    expect(f[0]).toMatchObject({ dash: true, jump: true, fire: true });
    expect(f[1]).toMatchObject({ dash: false, jump: false, fire: false });
    expect(f[2]).toMatchObject({ dash: true });
  });

  it("labels each player's controls", () => {
    expect(bindingLabel(0, ["dash", "jump"], true)).toBe("WASD · Q sprint · E springen · F schieten");
    expect(bindingLabel(1, ["jump"])).toBe("Pijltjes · Enter springen");
  });
});

describe("keyboard input: single player", () => {
  it("WASD moves P1", () => {
    const input = new KeyboardInput();
    press(input, "KeyA", "KeyS");
    expect(input.frames([0], 3)[0]).toMatchObject({ dx: -1, dy: 1 });
  });

  it("opposite keys cancel out and releasing stops movement", () => {
    const input = new KeyboardInput();
    press(input, "KeyA", "KeyD");
    expect(input.frames([0], 1)[0]).toMatchObject({ dx: 0 });
    release(input, "KeyA");
    expect(input.frames([0], 1)[0]).toMatchObject({ dx: 1 });
  });

  it("arrow keys also move P1 when they are the only human (Milestone 6A)", () => {
    const input = new KeyboardInput();
    press(input, "ArrowRight", "ArrowUp");
    expect(input.frames([0], 3)[0]).toMatchObject({ dx: 1, dy: -1 });
  });

  it("the second binding's ability keys also work for a solo P1", () => {
    const input = new KeyboardInput();
    press(input, "ShiftRight", "Enter", "Slash");
    expect(input.frames([0], 2)[0]).toMatchObject({ dash: true, jump: true, fire: true });
  });

  it("WASD and arrows together do not double the speed or fight each other", () => {
    const input = new KeyboardInput();
    press(input, "KeyD", "ArrowRight");
    expect(input.frames([0], 1)[0]).toMatchObject({ dx: 1 });
    press(input, "ArrowLeft");
    expect(input.frames([0], 1)[0]).toMatchObject({ dx: 0 });
  });

  it("a solo human in a later slot (bots first) also gets both bindings", () => {
    const input = new KeyboardInput();
    press(input, "ArrowDown");
    expect(input.frames([2], 3)[2]).toMatchObject({ dy: 1 });
  });

  it("labels the solo controls with both options", () => {
    expect(bindingLabel(0, ["jump"], false, 1)).toBe("WASD of pijltjes · E springen");
    expect(bindingLabel(0, ["jump"], false, 2)).toBe("WASD · E springen");
  });

  it("bots' slots get no keyboard input", () => {
    const input = new KeyboardInput();
    press(input, "KeyD");
    const f = input.frames([0], 3);
    expect(f[1]).toEqual({ dx: 0, dy: 0, dash: false, jump: false });
    expect(f[2]).toEqual({ dx: 0, dy: 0, dash: false, jump: false });
  });
});

afterEach(() => vi.unstubAllGlobals());
function emit(target: EventTarget, type: string, properties: Record<string, unknown> = {}) {
  const event = new Event(type, { cancelable: true });
  for (const [key, value] of Object.entries(properties)) Object.defineProperty(event, key, { value });
  target.dispatchEvent(event);
  return event;
}
function attached() {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("window", win);vi.stubGlobal("document", doc);
  const input = new KeyboardInput();
  return { input, win, doc, detach: input.attach() };
}
function typingTarget(tagName: string, editable = false) {
  return Object.assign(new HTMLElement(), { tagName, isContentEditable: editable });
}
describe("input recovery after focus changes", () => {
  it.each(["INPUT","TEXTAREA","SELECT"])("clears held movement when focus enters %s", tag => {
    const {input,win,detach}=attached();
    emit(win,"keydown",{code:"ArrowRight"});expect(input.frames([0],1)[0]?.dx).toBe(1);
    emit(win,"focusin",{target:typingTarget(tag)});expect(input.frames([0],1)[0]?.dx).toBe(0);detach();
  });
  it("clears held movement when focusing editable content",()=>{
    const {input,win,detach}=attached();emit(win,"keydown",{code:"KeyW"});
    emit(win,"focusin",{target:typingTarget("DIV",true)});expect(input.frames([0],1)[0]?.dy).toBe(0);detach();
  });
  it("clears keys on hidden documents, but not on visible visibility events",()=>{
    const {input,win,doc,detach}=attached();emit(win,"keydown",{code:"KeyD"});
    emit(doc,"visibilitychange");expect(input.frames([0],1)[0]?.dx).toBe(1);
    doc.hidden=true;emit(doc,"visibilitychange");expect(input.frames([0],1)[0]?.dx).toBe(0);detach();
  });
  it("clears held keys when the window loses focus",()=>{
    const {input,win,detach}=attached();emit(win,"keydown",{code:"KeyQ"});
    emit(win,"blur");expect(input.frames([0],1)[0]?.dash).toBe(false);detach();
  });
  it("detaches handlers and clears keys between play sessions",()=>{
    const {input,win,detach}=attached();emit(win,"keydown",{code:"KeyD"});detach();
    emit(win,"keydown",{code:"KeyD"});expect(input.frames([0],1)[0]?.dx).toBe(0);
    const finish=input.attach();emit(win,"keydown",{code:"KeyD"});expect(input.frames([0],1)[0]?.dx).toBe(1);finish();
  });
  it("does not consume game keys typed into an input",()=>{
    const {input,win,detach}=attached();const event=emit(win,"keydown",{code:"ArrowRight",target:typingTarget("INPUT")});
    expect(event.defaultPrevented).toBe(false);expect(input.frames([0],1)[0]?.dx).toBe(0);detach();
  });
});
