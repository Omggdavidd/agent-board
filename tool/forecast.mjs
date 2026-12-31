// How long some work takes with several agents and with one, as a guess from the shape of it: how much there is, and what
// waits for what. Before anything starts, so a person can choose one agent where more of them gain nothing.

/** Minutes that one agent builds. From our own runs with real agents at the end of 2026; a computer that has its own uses those. */
export const USUAL = 8;
/** How much there is in a task, next to most others. */
export const weight = ({ size }) => ({ small: 0.5, big: 2 })[size] ?? 1;
/** What a crew adds to each task before the next can start from it: a check, a fix for about every second one, a merge. */
const AROUND = 5;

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
  const alone = tasks.reduce((sum, task) => sum + takes(task), 0);
  const order = byWeight(holdsUp(tasks));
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
