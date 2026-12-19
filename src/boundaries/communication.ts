/**
 * Communication boundary. No communication exists in v0.1. Any future
 * capability (preset messages, free text, DMs, voice) must be enabled by an
 * explicit policy decision; until then every call is refused.
 */

/** The only messages planned for younger users. */
export const PRESET_MESSAGES = ["GG", "Again?", "Nice!", "Go!", "Help!", "Ready?"] as const;
export type PresetMessage = (typeof PRESET_MESSAGES)[number];

export type CommunicationResult = { ok: true } | { ok: false; reason: "DISABLED" };

export interface CommunicationService {
  sendPreset(from: string, toGroup: string, message: PresetMessage): Promise<CommunicationResult>;
}

export class DisabledCommunication implements CommunicationService {
  async sendPreset(_from: string, _toGroup: string, _message: PresetMessage): Promise<CommunicationResult> {
    return { ok: false, reason: "DISABLED" };
  }
}
