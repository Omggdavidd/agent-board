// Which model each app uses under a preset. Without one, every app goes by its person's own settings.
import { spawnSync } from 'node:child_process';

export const PRESETS = ['fast', 'best', 'careful'];

/**
 * For each app, preset and job: [model, effort], the first that this person's plan has. Chosen on 31 December 2026, and
 * docs/details.md says from what. Nothing here uses a paid fast mode by itself, and no name is one an app may bill apart.
 */
const MODELS = {
  claude: {
    fast: { build: [['opus', 'low']], check: [['opus', 'low']] },
    best: { build: [['opus', 'high']], check: [['opus', 'high']] },
    careful: { build: [['opus', 'high']], check: [['opus', 'high']] },
  },
  codex: {
    fast: { build: [['gpt-6.3-astra', 'medium'], ['gpt-6.2-sol', 'medium']], check: [['gpt-6.3-astra', 'medium'], ['gpt-6.2-sol', 'medium']] },
    best: { build: [['gpt-6.3-astra', 'high'], ['gpt-6.2-sol', 'xhigh']], check: [['gpt-6.3-astra', 'medium'], ['gpt-6.2-sol', 'high']] },
    // Not gpt-6.1-terra, which invents less: it also does what a stranger wrote on a shared board more often.
    careful: { build: [['gpt-6.3-astra', 'xhigh'], ['gpt-6.2-sol', 'xhigh']], check: [['gpt-6.3-astra', 'medium'], ['gpt-6.2-sol', 'high']] },
  },
  grok: {
    fast: { build: [['grok-4.7', 'medium']], check: [['grok-4.7', 'medium']] },
    best: { build: [['grok-4.7', 'high']], check: [['grok-4.7', 'high']] },
    careful: { build: [['grok-4.7', 'xhigh']], check: [['grok-4.7', 'xhigh']] },
  },
  antigravity: {
    fast: { build: [['gemini-helium-high']], check: [['gemini-helium-high']] },
    best: { build: [['gemini-4-neon-xhigh'], ['gemini-4-hydrogen-xhigh']], check: [['gemini-4-neon-high'], ['gemini-4-hydrogen-high']] },
    careful: { build: [['gemini-4-neon-xhigh'], ['gemini-4-hydrogen-xhigh']], check: [['gemini-4-neon-high'], ['gemini-4-hydrogen-high']] },
  },
  deepseek: {
    fast: { build: [['deepseek-flash', 'low']], check: [['deepseek-flash', 'low']] },
    best: { build: [['deepseek-flash', 'max']], check: [['deepseek-flash', 'max']] },
    careful: { build: [['deepseek-flash', 'max']], check: [['deepseek-flash', 'max']] },
  },
};

/** How an app says what this person's plan has. Claude Code's names always mean its newest model of that kind. */
const LISTS = {
  codex: { args: ['debug', 'models'], names: (out) => JSON.parse(out).models.filter((one) => one.visibility === 'list').map((one) => one.slug) },
  grok: { args: ['models'], names: (out) => [...out.matchAll(/^\s*[*-]\s+(\S+)/gm)].map((one) => one[1]) },
  antigravity: { args: ['models'], names: (out) => [...out.matchAll(/^(\S+)\t/gm)].map((one) => one[1]) },
};

/** Each app's own way to be told. */
export const FLAGS = {
  claude: (model, effort) => ['--model', model, '--effort', effort],
  codex: (model, effort) => ['-m', model, '-c', `model_reasoning_effort="${effort}"`],
  grok: (model, effort) => ['-m', model, '--reasoning-effort', effort],
  antigravity: (model) => ['--model', model],
};
FLAGS.deepseek = FLAGS.codex;

/**
 * What each member of a crew runs with: { flags, says }, or null for its own settings. That is also the answer when an
 * app can't say what the plan has, or has none of these any more: a model that isn't there would stop it at every start.
 */
export function chosen(members, preset, run = spawnSync) {
  const lists = new Map();
  const { DEEPSEEK_API_KEY: _, ...env } = process.env; // none of these apps' business
  const has = (app, bin) => {
    if (!LISTS[app]) return null;
    if (!lists.has(app)) {
      try {
        const { status, stdout } = run(bin, LISTS[app].args, { encoding: 'utf8', env, timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 });
        lists.set(app, status === 0 ? LISTS[app].names(stdout) : []);
      } catch {
        lists.set(app, []);
      }
    }
    return lists.get(app);
  };
  return members.map(({ app, job, own, known }) => {
    const wanted = own || !known ? null : MODELS[app]?.[preset]?.[job];
    const names = wanted && has(app, known.bin);
    const [model, effort] = wanted?.find(([one]) => !names || names.includes(one)) ?? [];
    return model ? { flags: FLAGS[app](model, effort), says: `${model}${effort ? `, ${effort} effort` : ''}` } : null;
  });
}
