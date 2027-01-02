// Which decisions a session heard already, so that a claim right after its start doesn't say them all again.
import { label } from './rules.mjs';

/** An app that runs short of room forgets what it was told, and not every app says so. */
const HOLDS = 2 * 60 * 60_000;

export const toldOf = (log, me, now) => {
  const one = (log.recall('told') ?? {})[label(me)];
  return me.session && one && now - one.at < HOLDS && now >= one.at ? one.names : [];
};


export function tell(log, me, { names, over = [] }, now, anew = false) {
  if (!me.session) return;
  const all = log.recall('told') ?? {};
  const before = anew ? [] : toldOf(log, me, now);
  const at = anew || !before.length ? now : all[label(me)].at;
  log.remember('told', Object.fromEntries(Object.entries({ ...all, [label(me)]: { at, names: [...new Set([...before, ...names])].filter((one) => !over.includes(one)) } }).sort(([, a], [, b]) => b.at - a.at).slice(0, 50)));
}
