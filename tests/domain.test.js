import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemo, createCycle, createExercise, createWeek, cloneWeekPlan, editDocument, context, weekSummary, parseNumber, validateDocument } from '../src/domain.js';

test('W1: two weeks retain independent plan and actual after edits and deletion', () => {
  let document = createDemo();
  document = editDocument(document, next => {
    const cycle = createCycle('Проверка');
    const exercise = createExercise('Своё упражнение');
    exercise.groups = ['Спина'];
    Object.assign(exercise.sets[0], { plan: { reps: 8, kg: 20 }, actual: { reps: 7, kg: parseNumber('17,5', 'kg'), rpe: null } });
    cycle.weeks[0].sessions[0].exercises.push(exercise);
    cycle.weeks.push(createWeek('Неделя 2'));
    next.cycles.push(cycle);
    Object.assign(next.selection, { cycleId: cycle.id, weekId: cycle.weeks[0].id, sessionId: cycle.weeks[0].sessions[0].id });
  });
  const original = structuredClone(document);
  const first = document.cycles.at(-1).weeks[0];
  document = editDocument(document, next => {
    const second = context(next).cycle.weeks[1];
    second.sessions[0].exercises.push(createExercise('Другое упражнение'));
    second.name = 'Изменена только вторая';
    next.selection.weekId = second.id; next.selection.sessionId = second.sessions[0].id;
  });
  assert.deepEqual(document.cycles.at(-1).weeks[0], first);
  assert.deepEqual(original.cycles.at(-1).weeks[1].sessions[0].exercises, []);
  assert.equal(context(document).week.name, 'Изменена только вторая');
  document = editDocument(document, next => { context(next).session.exercises = []; });
  assert.equal(document.cycles.at(-1).weeks[0].sessions[0].exercises[0].sets[0].actual.kg, 17.5);
});

test('copy week plan creates independent IDs and clears all actual values', () => {
  const document = createDemo(); const week = document.cycles[0].weeks[0];
  week.sessions[0].exercises[0].sets[0].actual = { reps: 4, kg: 0, rpe: 5 };
  const copy = cloneWeekPlan(week, 'Копия');
  assert.notEqual(copy.id, week.id);
  assert.notEqual(copy.sessions[0].exercises[0].sets[0].id, week.sessions[0].exercises[0].sets[0].id);
  assert.deepEqual(copy.sessions[0].exercises[0].sets[0].actual, { reps: null, kg: null, rpe: null });
  copy.sessions[0].exercises[0].sets[0].plan.reps = 1;
  assert.equal(week.sessions[0].exercises[0].sets[0].plan.reps, 12);
  document.cycles[0].weeks.push(copy); validateDocument(document);
});

test('W2: muscle counts count each assigned group, only complete positive-reps sets', () => {
  const week = createWeek(); const exercise = createExercise('Отжимания');
  exercise.groups = ['Грудь', 'Трицепс']; week.sessions[0].exercises.push(exercise);
  const set = exercise.sets[0]; set.plan = { reps: 8, kg: 0 };
  assert.deepEqual(weekSummary(week), { planned: 1, completed: 0, planVolume: 0, actualVolume: 0, groups: [ { name: 'Грудь', planned: 1, completed: 0 }, { name: 'Трицепс', planned: 1, completed: 0 } ] });
  set.actual = { reps: 7, kg: 0, rpe: null };
  assert.equal(weekSummary(week).completed, 1);
  set.actual.reps = 0; assert.equal(weekSummary(week).completed, 0);
  set.actual = { reps: 7, kg: 17.5, rpe: 8 };
  assert.equal(weekSummary(week).actualVolume, 122.5);
});

test('input parser accepts decimal comma, empty and zero; rejects impossible values', () => {
  assert.equal(parseNumber('17,5', 'kg'), 17.5);
  assert.equal(parseNumber('', 'kg'), null);
  assert.equal(parseNumber('0', 'kg'), 0);
  for (const value of ['-1', 'NaN', 'Infinity', '1e2', 'abc', '1.2.3', '2,3,4', '2001']) assert.throws(() => parseNumber(value, 'kg'));
  for (const value of ['1.5', '1001']) assert.throws(() => parseNumber(value, 'reps'));
  assert.throws(() => parseNumber('0', 'rpe'));
  assert.throws(() => parseNumber('11', 'rpe'));
});

test('deleting selected context normalizes to a surviving week and session', () => {
  const original = createDemo(); const second = original.cycles[0].weeks[1];
  const next = editDocument(original, document => { document.cycles[0].weeks.shift(); });
  assert.equal(next.selection.weekId, second.id);
  assert.equal(next.selection.sessionId, second.sessions[0].id);
  const empty = editDocument(next, document => { document.cycles = []; });
  assert.deepEqual(empty.selection, { cycleId: null, weekId: null, sessionId: null, view: 'workout' });
});

test('invalid edit never mutates its source, demo stays separate from new cycle', () => {
  const original = createDemo(), before = JSON.stringify(original);
  assert.throws(() => editDocument(original, document => { document.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].plan.kg = -2; }));
  assert.equal(JSON.stringify(original), before);
  const user = createCycle('Личный'); assert.equal(user.demo, false);
  assert.deepEqual(user.weeks[0].sessions[0].exercises, []);
});
