/** True on devices whose main pointer is a finger (phones, tablets): show the on-screen game buttons there. */
export function prefersTouchControls(win: { matchMedia?: (query: string) => { matches: boolean } } | undefined): boolean {
  try {
    return Boolean(win?.matchMedia?.("(pointer: coarse)").matches);
  } catch {
    return false;
  }
}
