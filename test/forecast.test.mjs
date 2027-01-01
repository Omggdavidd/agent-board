import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enough, forecast } from '../tool/forecast.mjs';

const apart = (count) => Array.from({ length: count }, (_, n) => ({ id: `web/${n}` }));
const row = (count) => apart(count).map((task, n) => (n ? { ...task, after: [`web/${n - 1}`] } : task));

test('one agent is guessed to need less for each task when it has more than one', () => {
  assert.equal(forecast(apart(1), 1, 10).alone, 10);
  assert.equal(forecast(apart(4), 1, 10).alone, 20);
  assert.equal(forecast(row(4), 1, 10).alone, 20);
});

test('as many build as the work has room for, and no more', () => {
  assert.equal(enough(row(5), 3, 8), 1); // one after the other
  assert.equal(enough(apart(20), 3, 8), 3);
  assert.equal(enough(apart(1), 3, 8), 1);
  assert.equal(enough([], 3, 8), 1);
  // While a check and a merge hold up the one row, the same agent goes on with the other.
  const rows = (count) => Array.from({ length: count }, (_, n) => row(3).map((task) => ({ id: `${n}${task.id}`, ...(task.after ? { after: task.after.map((id) => `${n}${id}`) } : {}) }))).flat();
  assert.equal(enough(rows(2), 4, 8), 1);
  assert.equal(enough(rows(4), 4, 8), 2);
});
