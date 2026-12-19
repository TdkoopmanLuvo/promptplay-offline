import type { Money } from "@/safety/types";

/**
 * Commerce boundary. No purchases in v0.1. Future offers must be transparent:
 * what is received, the real-currency price, and whether it is permanent.
 * The type has no field for randomised contents — paid random rewards cannot
 * be expressed.
 */
export interface TransparentOffer {
  id: string;
  receives: string;
  price: Money;
  duration: "permanent" | { days: number };
}

export type PurchaseResult = { ok: true } | { ok: false; reason: "DISABLED" | "PARENT_APPROVAL_REQUIRED" | "LIMIT_REACHED" };

export interface CommerceService {
  purchase(actorRef: string, offer: TransparentOffer): Promise<PurchaseResult>;
}

export class DisabledCommerce implements CommerceService {
  async purchase(_actorRef: string, _offer: TransparentOffer): Promise<PurchaseResult> {
    return { ok: false, reason: "DISABLED" };
  }
}
