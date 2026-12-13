/**
 * Every public-facing Nexxau email address, in one place.
 * All of @nexxau.com is caught by ImprovMX (catch-all `*`) and forwarded to the
 * founder's inbox, so any of these work — they're split so replies are easy to triage
 * (Gmail filter by "to:"). Receive-only on the free plan: replies go out from Gmail.
 */
export const CONTACT = {
  support: 'support@nexxau.com',
  billing: 'billing@nexxau.com',
  sales: 'sales@nexxau.com',
  privacy: 'privacy@nexxau.com',
  legal: 'legal@nexxau.com',
  security: 'security@nexxau.com',
} as const;
