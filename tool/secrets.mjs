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
  ['a signed token', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/],
  ['a password in a link', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:(?!\*+@|x+@|<|\$|password@|pass@)[^\s/@]{3,}@/i],
  ['a bearer token', /\bbearer\s+(?=[\w.~+/-]*\d)[\w.~+/-]{20,}/i],
];
const NAMED = /\b[\w-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*["']?([^\s"',;]{10,})/gi;

/** What kind of secret this text seems to hold, or null. Never returns the secret itself. */
export function findSecret(text) {
  for (const [what, pattern] of PATTERNS) if (pattern.test(text)) return what;
  for (const [, value] of text.matchAll(NAMED)) {
    // A name with a real-looking value: letters and digits together, and not a placeholder or a variable.
    if (/\d/.test(value) && /[a-z]/i.test(value) && !/^[$<{[(]|process\.env|x{4,}|\*{3,}|\.\.\./i.test(value)) return 'a password or token';
  }
  return null;
}
