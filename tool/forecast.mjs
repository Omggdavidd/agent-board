// How long some work takes with several agents and with one, as a guess from the shape of it: how much there is, and what
// waits for what. Before anything starts, so a person can choose one agent where more of them gain nothing.
import { issuesOf } from './rules.mjs';

/** Minutes that one agent builds. From our own runs with real agents at the end of 2026; a computer that has its own uses those. */
export const USUAL = 8;
/** How much there is in a task, next to most others. Each more issue in it adds less than one alone: they are about the same code. */
export const weight = ({ id = '', size }) => ({ small: 0.5, big: 2 })[size] ?? 1 + Math.max(0, issuesOf(id).length - 1) / 3;
/** What a crew adds to each task before the next can start from it: a check, a fix for about every second one, a merge. */
const AROUND = 8;
/**
 * What one agent needs of that when it has more than one task: it knows the code already, and nothing is handed over. In
 * our timed runs of whole projects it took between a third and two thirds. On 20 bugs that had nothing to do with each
 * other it took a fifth in one repository and three quarters in another. So it counts for those too.
 */
const KNOWS = 0.5;
/** From how much less time on more builders are worth having. A guess this rough can't tell a smaller gain from none. */
const WORTH = 0.85;

/** Which tasks each one holds up, at any distance: { id: Set }. */
export function holdsUp(tasks) {
  const by = new Map(tasks.map(({ id }) => [id, new Set()]));
  const walk = (id, late, seen) => {
    for (const one of tasks.find((task) => task.id === id)?.after ?? []) {
      if (!by.has(one) || seen.has(one)) continue;
      seen.add(one);
      by.get(one).add(late);
      walk(one, late, seen);
    }
  };
  for (const { id } of tasks) walk(id, id, new Set());
  return by;
}

/** What should start first: big ones, as nothing is over before they are, then what most others wait for, then the oldest. */
export const byWeight = (holds) => (a, b) => (b.size === 'big') - (a.size === 'big') || (holds.get(b.id)?.size ?? 0) - (holds.get(a.id)?.size ?? 0) || (a.addedAt ?? 0) - (b.addedAt ?? 0);

/**
 * Tasks as { id, size, after, part }, where `part` is how much of a whole build is left of it, and how many agents build: { alone, together, chain }, in minutes, with the tasks that
 * decide how long it takes. An agent that is free takes the next one that can start, as a crew does.
 */
export function forecast(tasks, builders, usual = USUAL) {
  const takes = (task) => usual * weight(task) * (task.part ?? 1);
  const holds = holdsUp(tasks);
  const many = tasks.filter((task) => takes(task) > 0).length > 1;
  const alone = tasks.reduce((sum, task) => sum + takes(task) * (many ? KNOWS : 1), 0);
  const order = byWeight(holds);
  const ids = new Set(tasks.map(({ id }) => id));
  const free = Array(Math.max(1, builders)).fill(0);
  const over = new Map(); // when the next can start from it, and what it waited for itself
  let rest = [...tasks];
  while (rest.length) {
    const can = rest.filter((task) => (task.after ?? []).every((id) => !ids.has(id) || over.has(id)));
    if (!can.length) break; // a circle, which the board never lets in
    const at = free.indexOf(Math.min(...free));
    const ready = (task) => Math.max(0, ...(task.after ?? []).filter((id) => ids.has(id)).map((id) => over.get(id).at));
    const soonest = Math.max(free[at], Math.min(...can.map(ready)));
    const [task] = can.filter((one) => ready(one) <= soonest).sort(order);
    const last = (task.after ?? []).filter((id) => ids.has(id)).sort((a, b) => over.get(b).at - over.get(a).at)[0] ?? null;
    free[at] = soonest + takes(task);
    over.set(task.id, { at: free[at] + AROUND, last });
    rest = rest.filter((one) => one !== task);
  }
  const chain = [];
  for (let id = [...over].sort(([, a], [, b]) => b.at - a.at)[0]?.[0] ?? null; id; id = over.get(id).last) chain.unshift(id);
  return { alone: Math.round(alone), together: Math.round(Math.max(0, ...[...over.values()].map(({ at }) => at))), chain };
}

/** How many of these builders the work has room for: the fewest that are about as quick as all of them. */
export function enough(tasks, builders, usual) {
  const { together: all } = forecast(tasks, builders, usual);
  for (let n = 1; n < builders; n += 1) if (forecast(tasks, n, usual).together * WORTH <= all) return n;
  return builders;
}
