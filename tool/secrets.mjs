// A last look before anything is shared. The log can't be unsaid: every teammate's clone keeps it.

const PATTERNS = [
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY/],
  ['an AWS key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/],
  ['a GitLab token', /\bglpat-[A-Za-z0-9_-]{20,}/],
  ['an API key', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['a Stripe key', /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|\bwhsec_[A-Za-z0-9+/=]{20,}/],
  ['a Slack token', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}|hooks\.slack\.com\/services\/\w+\/\w+\/\w+/],
  ['a Discord webhook', /discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+/],
  ['a Google key', /\bAIza[0-9A-Za-z_-]{35}/],
  ['an npm token', /\bnpm_[A-Za-z0-9]{30,}/],
  ['a Supabase key', /\bsb_secret_[A-Za-z0-9_-]{20,}/],
  ['a Resend key', /\bre_[A-Za-z0-9]{8,64}_[A-Za-z0-9]{20,}/],
  ['a signed token', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/],
  ['a password in a link', /:\/\/[^\s/:@]{0,80}:(?!\*+@|x+@|<|\$|password@|pass@|\d{1,5}\/)[^\s@]{3,200}@/i],
  ['a token in a link', /:\/\/(?=[^\s/:@]{0,199}\d)[\w-]{20,200}@/],
  ['a bearer token', /\bbearer\s{1,4}(?=[A-Za-z.~+/_-]{0,200}\d)[\w.~+/-]{20,}/i],
  ['a login', /\bauthorization["']?\s{0,4}[:=]\s{0,4}["']?basic\s{1,4}[A-Za-z0-9+/=]{8,}/i],
];
// Every repeat has a limit: without one, a long text could keep this busy for minutes.
const NAMED = /(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[\w-]{0,40}["']?\s{0,4}[:=]\s{0,4}["']?([^\s"',;]{10,400})/gi;
const OPTION = /--[\w-]{0,40}(?:password|passwd|secret|token|key)\s{1,4}["']?([^\s"',;]{10,400})/gi;

/** How a team's own tokens start, such as "acme_live_". Only these characters, so it can go into a pattern as it is. */
export const isPrefix = (value) => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9]{0,19}[_-][A-Za-z0-9_-]{0,20}$/.test(value);

/** What kind of secret this text seems to hold, or null. Never returns the secret itself. `own` are the team's prefixes. */
export function findSecret(text, own = []) {
  for (const prefix of own) if (new RegExp(`(?<![A-Za-z0-9])${prefix}[A-Za-z0-9_-]{20,}`).test(text)) return `one of your own tokens (${prefix}…)`;
  for (const [what, pattern] of PATTERNS) if (pattern.test(text)) return what;
  for (const [, value] of [...text.matchAll(NAMED), ...text.matchAll(OPTION)]) {
    // A name with a real-looking value: letters and digits together, and not a placeholder or a variable.
    if (/\d/.test(value) && /[a-z]/i.test(value) && !/^[$<{[(]|process\.env|x{4,}|\*{3,}|\.\.\./i.test(value)) return 'a password or token';
  }
  return null;
}
