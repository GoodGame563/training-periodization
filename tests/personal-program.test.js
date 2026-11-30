import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemo, appendDocument, createExercise, createSet, validateDocument, weekSummary, cloneWeekPlan, editDocument } from '../src/domain.js';
import { navigationHistory } from './helpers/large-history.js';
import { createPersonalProgram } from '../src/personal-program.js';
import { loadDocument, serializeDocument, prepareImport, createStorageClient, prepareImportCandidate } from '../src/storage.js';

// Program values are the owner's explicit requested plan, never recorded logs.
test('personal preset preserves exact exercise/set counts, ranges, weights and empty facts', () => {
  const document = createPersonalProgram();
  const sessions = document.cycles[0].weeks[0].sessions;
  assert.deepEqual(sessions.map(s => [s.day, s.exercises.length, s.exercises.flatMap(e => e.sets).length]), [[0, 11, 20], [2, 14, 25], [4, 10, 18]]);
  assert.deepEqual(sessions.map(s => s.exercises.map(e => [e.sets.length, e.sets[0].plan.kg])), [
    [[2,22.5],[2,0],[1,50],[3,7.5],[2,10],[1,20],[1,40],[1,34],[1,40],[3,15],[3,5]],
    [[3,80],[2,0],[2,65],[1,34],[2,12.5],[2,50],[3,35],[2,25],[1,12.5],[1,20],[1,32.9],[1,19],[2,17.5],[2,7.5]],
    [[3,32.5],[1,32.5],[3,16],[2,95],[2,300],[1,290],[2,10],[1,130],[1,17.5],[2,52.5]]
  ]);
  for (const [i, session] of sessions.entries()) for (const exercise of session.exercises) for (const set of exercise.sets) {
    assert.deepEqual([set.plan.reps, set.plan.repsMax], i === 0 ? [15,20] : i === 1 ? [10,12] : exercise.name === 'Брусья' ? [8,10] : [6,8]);
    assert.deepEqual(set.actual, { reps: null, kg: null, rpe: null });
  }
  assert.equal(weekSummary(document.cycles[0].weeks[0]).planned, 63);
  assert.equal(weekSummary(document.cycles[0].weeks[0]).completed, 0);
  assert.match(sessions[0].notes, /RIR 3–4/);
  assert.match(sessions[0].exercises[9].notes, /RIR 2–3/);
  assert.match(sessions[1].notes, /RIR 2–3/);
  assert.match(sessions[2].exercises[3].notes, /RIR 2/);
  assert.match(sessions[2].exercises[4].notes, /первом.*втором/);
  assert.equal(sessions[2].exercises[2].weightMode, 'additional');
});

test('fresh device gets personal plan; existing stored demo/data remains byte-identical', () => {
  const fresh = loadDocument({ getItem: () => null });
  assert.equal(fresh.document.cycles[0].demo, false);
  assert.equal(fresh.document.cycles[0].weeks[0].sessions[0].exercises.length, 11);
  const old = serializeDocument(createDemo());
  const loaded = loadDocument({ getItem: () => old });
  assert.equal(serializeDocument(loaded.document), old);
});

test('additive import preserves existing facts, gives fresh IDs, validates limits and roundtrips metadata', () => {
  const existing = createDemo();
  existing.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].actual = { reps: 3, kg: 4, rpe: null };
  const before = structuredClone(existing.cycles);
  const imported = createPersonalProgram();
  const merged = appendDocument(existing, imported);
  assert.deepEqual(merged.cycles.slice(0,1), before);
  assert.equal(merged.cycles.length, 2);
  assert.notEqual(merged.cycles[1].id, imported.cycles[0].id);
  assert.deepEqual(prepareImport(serializeDocument(merged)), merged);
  assert.equal(appendDocument(merged, imported).cycles.length, 3);
  const full = createDemo();
  while (full.cycles.length < 100) full.cycles.push(appendDocument(createDemo(), createDemo()).cycles[1]);
  const fullBefore = serializeDocument(full);
  assert.throws(() => appendDocument(full, imported), /максимум 100/);
  assert.equal(serializeDocument(full), fullBefore);
});

test('synthetic record keeps unknown C, W warmup, assistance and working counts separate', () => {
  const document = createDemo(); const week = document.cycles[0].weeks[0];
  week.sessions = [week.sessions[0]]; week.sessions[0].notes = 'Дата неизвестна. Источник: тестовый пример.';
  const exercise = createExercise('Тест помощи'); exercise.weightMode = 'assistance'; exercise.notes = 'Вес означает помощь.';
  exercise.sets = [
    { ...createSet(), actual: { reps: 11, kg: 21, rpe: null }, kind: 'working', sourceLabel: '1' },
    { ...createSet(), actual: { reps: 5, kg: 31, rpe: null }, kind: 'unclassified', sourceLabel: 'C' },
    { ...createSet(), actual: { reps: 4, kg: 41, rpe: null }, kind: 'warmup', sourceLabel: 'W' },
    { ...createSet(), actual: { reps: 9, kg: null, rpe: null } }
  ];
  week.sessions[0].exercises = [exercise];
  assert.deepEqual(prepareImport(serializeDocument(document)), document);
  const totals = weekSummary(week);
  assert.equal(totals.completed, 1); assert.equal(totals.actualVolume, 0); assert.equal(totals.planned, 0);
  const copy = cloneWeekPlan(week, 'Чистый план');
  assert.equal(weekSummary(copy).completed, 0);
  for (const invalid of [d => { d.cycles[0].weeks[0].sessions[0].notes = 42; }, d => { d.cycles[0].weeks[0].sessions[0].exercises[0].weightMode = 'subtract'; }, d => { d.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].kind = 'fake'; }, d => { d.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].extra = true; }]) {
    const bad = structuredClone(document); invalid(bad); assert.throws(() => validateDocument(bad));
  }
  const badRange = createPersonalProgram(); badRange.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].plan.repsMax = 1;
  assert.throws(() => validateDocument(badRange), /максимум повторений/);
});

test('additive save quota/conflict failures leave prior saved document intact', async () => {
  const existing = createDemo(); let raw = serializeDocument(existing);
  const locks = { request: async (_name, _options, action) => action() };
  const storage = { getItem: () => raw, setItem: () => { throw new Error('quota'); } };
  const client = createStorageClient(storage, { locks });
  const merged = appendDocument(existing, createPersonalProgram());
  await assert.rejects(client.replace(existing, merged, true), /quota/);
  assert.equal(raw, serializeDocument(existing));
  raw = serializeDocument(createDemo());
  await assert.rejects(client.replace(existing, merged, true), /другой вкладке/);
});

test('recovery blocks additive import for malformed, unsupported and oversized original bytes', () => {
  const oversized = navigationHistory(true);
  oversized.cycles[0].weeks[0].sessions[0].notes = 'x';
  const originals = ['{unreadable JSON', JSON.stringify({ ...createDemo(), version: 99 }), JSON.stringify(oversized)];
  for (const original of originals) {
    let raw = original; let writes = 0;
    const storage = { getItem: () => raw, setItem: (_key, value) => { writes++; raw = value; } };
    const loaded = loadDocument(storage);
    assert.equal(loaded.recovery, true);
    assert.equal(loaded.raw, original);
    assert.throws(() => prepareImportCandidate(loaded.document, createPersonalProgram(), { additive: true, recovery: loaded.recovery }), /Добавление недоступно/);
    assert.equal(raw, original); assert.equal(writes, 0);
    // Only the explicit full-replacement mode can prepare a replacement.
    const replacement = prepareImportCandidate(loaded.document, createPersonalProgram(), { additive: false, recovery: true });
    validateDocument(replacement);
    assert.equal(raw, original); assert.equal(writes, 0);
  }
});

test('optional upper rep bound can be added/cleared on legacy sets; oversized combined import is atomic', () => {
  const old = createDemo(); const before = serializeDocument(old);
  assert.equal(Object.hasOwn(old.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].plan, 'repsMax'), false);
  const ranged = editDocument(old, next => { next.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].plan.repsMax = 20; });
  assert.equal(ranged.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].plan.repsMax, 20);
  const cleared = editDocument(ranged, next => { delete next.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].plan.repsMax; });
  assert.equal(serializeDocument(cleared), before);
  const full = navigationHistory(true); const fullBefore = serializeDocument(full);
  assert.throws(() => prepareImportCandidate(full, createPersonalProgram()), /5 242 880/);
  assert.equal(serializeDocument(full), fullBefore);
});
