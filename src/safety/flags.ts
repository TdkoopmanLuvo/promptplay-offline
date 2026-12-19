/**
 * Emergency platform-wide mechanic kill switch. Versioned configuration;
 * in v0.1 a code constant, later a remote flag. A disabled mechanic is
 * blocked at every stage (rule `mechanics.disabled`).
 */
export interface MechanicFlags {
  version: string;
  disabled: readonly { mechanicId: string; reason: string }[];
}

export const DEFAULT_MECHANIC_FLAGS: MechanicFlags = {
  version: "flags-2026-10-03.1",
  disabled: [],
};
