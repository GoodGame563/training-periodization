import test from 'node:test';
import assert from 'node:assert/strict';
import { draftInputPatch, suggestedWeight, draftCounts, resultLabel, workoutDate } from '../src/logbook-ui.js';

const set = (actual = {}, suggestion = 22.5) => ({ plan: { kg: 20, reps: 15 }, suggestedKg: suggestion, actual: { reps: null, kg: null, rpe: null, ...actual } });

test('daily inputs promote only the visible weight when reps are recorded, preserving comma and explicit zero', () => {
  assert.deepEqual(draftInputPatch('reps', '15', '23,5'), { reps: 15, kg: 23.5 });
  assert.deepEqual(draftInputPatch('reps', '0', '0'), { reps: 0, kg: 0 });
  assert.deepEqual(draftInputPatch('reps', '', '23,5'), { reps: null });
  assert.deepEqual(draftInputPatch('kg', '12.5', ''), { kg: 12.5 });
  assert.deepEqual(draftInputPatch('kg', '', ''), { kg: null });
  assert.throws(() => draftInputPatch('reps', '12', 'bad'), /число/i);
  assert.throws(() => draftInputPatch('reps', '1,5', '20'));
});

test('suggestions stay separate from facts and current progress counts only complete explicit sets', () => {
  const fresh = set();
  assert.equal(suggestedWeight(fresh), 22.5);
  assert.deepEqual(fresh.actual, { reps: null, kg: null, rpe: null });
  assert.equal(suggestedWeight(set({ kg: 0 })), 0);
  const draft = { exercises: [{ sets: [fresh, set({ reps: 0, kg: 0 }), set({ kg: 10 }), set({ reps: 8 })] }] };
  assert.deepEqual(draftCounts(draft), { total: 4, recorded: 1, partial: 2 });
  assert.deepEqual(draftCounts(null), { total: 0, recorded: 0, partial: 0 });
});

test('previous result text keeps assistance, added weight, unknown kg and unknown archive dates explicit', () => {
  assert.equal(resultLabel(set({ reps: 10, kg: 24 }), 'assistance'), '24 кг помощи × 10');
  assert.equal(resultLabel(set({ reps: 0, kg: null }), 'additional'), '— +кг × 0');
  assert.equal(resultLabel(set({ reps: 8, kg: 0 }), 'bodyweight'), '0 кг доп. × 8');
  assert.equal(workoutDate({ finishedAt: null }), 'Дата неизвестна · архив');
});

test('partially recorded reps never restore a suggested weight after serialization', () => {
  for (const reps of [12, 0]) {
    const partial = JSON.parse(JSON.stringify(set({ reps, kg: null })));
    assert.equal(suggestedWeight(partial), null);
    assert.equal(partial.actual.reps, reps);
  }
  assert.equal(suggestedWeight(set()), 22.5);
  assert.equal(suggestedWeight(set({ reps: 12, kg: 0 })), 0);
});
