import {describe,expect,it} from 'vitest';
import {PRIVACY_VERSION,privacyConfig,privacyNotices,aiConsentText} from '@/server/alpha/privacy';
it('describes hosted local inference and persistent browser data without claiming laptop processing',()=>{
 const c=privacyConfig({NODE_ENV:'production',PROMPTPLAY_AI_PROVIDER:'ollama',PROMPTPLAY_AI_ENABLED:'true',PROMPTPLAY_HOSTING_PROVIDER:'Hetzner',PROMPTPLAY_OLLAMA_GENERATION_MODEL:'qwen2.5:1.5b',PROMPTPLAY_OLLAMA_CLASSIFIER_MODEL:'qwen3:1.7b'});
 // The access section names the mailbox (Google Workspace); the AI wording must not mention Google.
 const notices=privacyNotices(c);
 expect(JSON.stringify(notices)).toContain('Google Workspace');
 const text=JSON.stringify(notices.map(n=>({...n,sections:n.sections.filter(x=>!/^(Toegang met e-mail|Access by e-mail)$/.test(x.heading))})));
 expect(text).toContain('PromptPlay-server');expect(text).toContain('Hetzner');expect(text).not.toMatch(/laptop|Google|Meta|Built with Llama/);
 expect(text).toContain('Signing out does not remove them');expect(text).not.toContain('AI is disabled');
 expect(aiConsentText(c).en).toContain('PromptPlay server');
});
it('retains Llama attribution when a configured hosted local model uses it',()=>{
 const c=privacyConfig({NODE_ENV:'production',PROMPTPLAY_AI_PROVIDER:'ollama',PROMPTPLAY_AI_ENABLED:'true'});
 expect(JSON.stringify(privacyNotices(c))).toContain('Built with Llama');
});
it('keeps the configured Google data-use disclosure for hosted Gemini',()=>{
 const c=privacyConfig({NODE_ENV:'production',PROMPTPLAY_AI_PROVIDER:'gemini',PROMPTPLAY_AI_ENABLED:'true',PROMPTPLAY_GEMINI_TIER:'free'});
 const text=JSON.stringify(privacyNotices(c));expect(text).toContain('human reviewers');expect(text).not.toContain('laptop');expect(aiConsentText(c).en).toContain('Google Gemini');
});

it('describes local inference when local-only overrides a stale cloud provider',()=>{
 const c=privacyConfig({NODE_ENV:'production',PROMPTPLAY_LOCAL_AI_ONLY:'true',PROMPTPLAY_AI_PROVIDER:'gemini',PROMPTPLAY_AI_ENABLED:'true',PROMPTPLAY_HOSTING_PROVIDER:'Hetzner'});
 expect(c.provider).toBe('local');
 expect(JSON.stringify(privacyNotices(c))).not.toContain('human reviewers');
});

it('describes public access and hashed visitor limits without an invite cookie',()=>{
 const c=privacyConfig({NODE_ENV:'production',PROMPTPLAY_PUBLIC_ACCESS:'true',PROMPTPLAY_LOCAL_AI_ONLY:'true',PROMPTPLAY_AI_ENABLED:'true',PROMPTPLAY_HOSTING_PROVIDER:'Hetzner'});
 const text=JSON.stringify(privacyNotices(c));
 expect(text).toContain('openbaar beschikbaar');expect(text).toContain('afgeschermde sleutel');expect(text).toContain('geen code of cookie');
 expect(text).not.toMatch(/persoonlijke uitnodiging|personal invitation|besloten AI-gametest/);
});

describe("final privacy notice for testers from outside (closed, hosted, local AI)", () => {
  const cfg = privacyConfig({ NODE_ENV: "production", PROMPTPLAY_AI_PROVIDER: "ollama", PROMPTPLAY_PRIVACY_CONTROLLER: "Luvo Group", PROMPTPLAY_PRIVACY_CONTACT: "info@getluvo.nl", PROMPTPLAY_HOSTING_PROVIDER: "Hetzner Online GmbH (Duitsland, EU)" });
  it("is no longer a concept and names who, where, how long, the basis and where to complain", () => {
    expect(PRIVACY_VERSION).not.toMatch(/concept/u);
    for (const n of privacyNotices(cfg)) {
      const all = n.sections.flatMap((s) => s.paragraphs).join(" ");
      expect(all).toContain("Luvo Group");
      expect(all).toContain("info@getluvo.nl");
      expect(all).toContain("Hetzner Online GmbH");
      expect(all).not.toMatch(/afgesproken bewaartermijn|agreed retention period/u);
      expect(all).toMatch(/30 (dagen|days)/u);
      expect(all).toMatch(/Autoriteit Persoonsgegevens/u);
      expect(all).toMatch(n.lang === "nl" ? /Grondslag: je toestemming/u : /Legal basis: your consent/u);
    }
  });
});
