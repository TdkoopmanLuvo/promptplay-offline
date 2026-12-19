import type { AccountAgeCategory, JurisdictionCode, ParentSettings } from "@/safety/types";

/**
 * Account / age boundary. Account identity, age/consent and parent links are
 * separate bounded contexts. The safety layer only ever receives an age
 * *category*, a jurisdiction and (later) clamped parent settings — never a
 * date of birth, email or location.
 */
export interface AgeContext {
  jurisdiction: JurisdictionCode | null;
  ageCategory: AccountAgeCategory;
  parentSettings: ParentSettings | null;
}

export interface AgeContextProvider {
  current(): AgeContext;
}

/** v0.1 has no accounts: age is unknown ⇒ resolves to the most restrictive tier. */
export class NoAccountsAgeContext implements AgeContextProvider {
  current(): AgeContext {
    return { jurisdiction: null, ageCategory: null, parentSettings: null };
  }
}
