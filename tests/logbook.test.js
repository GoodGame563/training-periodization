import test from 'node:test';
import assert from 'node:assert/strict';
import { createSet, createDemo, uid, editDocument, validateDocument } from '../src/domain.js';
import { createPersonalProgram } from '../src/personal-program.js';
import { readLogbook, editLogbook, previousExercise, workoutHistory, startWorkout, updateDraftSet, finishWorkout, addProgramExercise, mergeLogbookDiary } from '../src/logbook.js';
import { createStorageClient, serializeDocument, prepareImport, loadDocument, prepareImportCandidate, createSnapshot } from '../src/storage.js';
import { navigationHistory } from './helpers/large-history.js';

const T1 = '2026-10-01T10:00:00.000Z';
const T2 = '2026-10-02T10:00:00.000Z';
const T3 = '2026-10-03T10:00:00.000Z';
function tiny() {
  return editLogbook(createPersonalProgram(), book => {
    for (const template of book.templates) template.exercises = [{ id: uid(), name: 'Тестовое упражнение', groups: ['Спина'], weightMode: 'external', targets: [{ reps: 9, repsMax: 13, kg: 14 }] }];
  });
}
function record(document, load, reps, kg, time = T1) {
  document = startWorkout(document, load, time);
  const exercise = document.logbook.draft.exercises[0], set = exercise.sets[0];
  document = updateDraftSet(document, exercise.id, set.id, { reps, kg });
  return finishWorkout(document, time);
}
function archive(document, load, name, rows, weightMode = 'external') {
  return editDocument(document, next => {
    const week = next.cycles[0].weeks[0];
    week.sessions.push({ id: uid(), day: 0, name: 'Синтетический архив без даты', load, exercises: [{ id: uid(), name, groups: [], weightMode, sets: rows.map(([kind, reps, kg]) => ({ ...createSet(), kind, ...(kind === 'warmup' ? { sourceLabel: 'W' } : kind === 'unclassified' ? { sourceLabel: 'C' } : {}), actual: { reps, kg, rpe: null } })) }] });
  });
}

test('L1/L2: distinct executions compare only the same difficulty, never the current draft', () => {
  let document = tiny();
  const light = readLogbook(document).templates.find(t => t.load === 'light').exercises[0];
  const heavy = readLogbook(document).templates.find(t => t.load === 'heavy').exercises[0];
  assert.equal(previousExercise(document, 'light', light.id), null);
  document = record(document, 'light', 11, 18);
  document = record(document, 'heavy', 4, 44, T2);
  document = startWorkout(document, 'light', T3);
  const draft = document.logbook.draft;
  assert.deepEqual(draft.exercises[0].sets[0].actual, { reps: null, kg: null, rpe: null });
  assert.equal(draft.exercises[0].sets[0].suggestedKg, 18);
  assert.equal(previousExercise(document, 'light', light.id).sets[0].actual.reps, 11);
  assert.equal(previousExercise(document, 'heavy', heavy.id).sets[0].actual.kg, 44);
  document = updateDraftSet(document, draft.exercises[0].id, draft.exercises[0].sets[0].id, { reps: 3, kg: 7 });
  assert.equal(previousExercise(document, 'light', light.id).sets[0].actual.reps, 11);
  assert.deepEqual(prepareImport(serializeDocument(document)).logbook.draft, document.logbook.draft);
  assert.throws(() => startWorkout(document, 'heavy'), /текущую тренировку/);
});

test('L2/L3: finish keeps only entered actual sets, snapshots history and retains identity across edits', () => {
  let document = tiny();
  document = editLogbook(document, book => { book.templates[0].exercises[0].targets.push({ reps: 8, kg: 14 }); });
  document = startWorkout(document, 'light', T1);
  let exercise = document.logbook.draft.exercises[0];
  document = updateDraftSet(document, exercise.id, exercise.sets[0].id, { reps: 0, kg: 14 });
  const stableId = exercise.exerciseId;
  document = finishWorkout(document, T2);
  assert.equal(document.logbook.records[0].exercises[0].sets.length, 1);
  assert.equal(document.logbook.records[0].exercises[0].sets[0].actual.reps, 0);
  assert.equal(document.logbook.draft, null);
  const history = structuredClone(document.logbook.records);
  document = addProgramExercise(document, 'light', 'Второе упражнение');
  document = editLogbook(document, book => { const e = book.templates[0].exercises[0]; e.name = 'Переименовано'; e.targets[0].kg = 99; book.templates[0].exercises.reverse(); });
  assert.deepEqual(document.logbook.records, history);
  assert.equal(previousExercise(document, 'light', stableId).sets[0].actual.kg, 14);
  document = editLogbook(document, book => { book.templates[0].exercises = book.templates[0].exercises.filter(e => e.id !== stableId); });
  assert.deepEqual(document.logbook.records, history);
  assert.throws(() => updateDraftSet(document, exercise.id, exercise.sets[0].id, { kg: 55 }), /не редактируются/);
});

test('L4: legacy aliases preserve unknown dates, C/W, assistance and partial/zero recorded reps', () => {
  let document = createPersonalProgram();
  document = archive(document, 'light', 'Подтягивания в Гравитроне', [['working', 16, 24], ['working', 0, null], ['warmup', 4, 30], ['unclassified', 6, 20]], 'assistance');
  document = archive(document, 'medium', 'Подтягивания', [['working', 9, null]]);
  const original = serializeDocument(document);
  const book = readLogbook(document);
  const lightId = book.templates[0].exercises.find(e => e.name === 'Подтягивания').id;
  const mediumId = book.templates[1].exercises.find(e => e.name === 'Подтягивания').id;
  const previous = previousExercise(document, 'light', lightId);
  assert.equal(previous.workout.finishedAt, null);
  assert.equal(previous.exercise.weightMode, 'assistance');
  assert.deepEqual(previous.sets.map(s => [s.actual.reps, s.actual.kg]), [[16,24],[0,null]]);
  assert.equal(previousExercise(document, 'medium', mediumId).sets[0].actual.kg, null);
  assert.equal(workoutHistory(document).flatMap(w => w.exercises.flatMap(e => e.sets)).length, 5);
  assert.equal(serializeDocument(document), original);
  const started = startWorkout(document, 'light', T1);
  assert.equal(started.logbook.draft.exercises.find(e => e.exerciseId === lightId).sets[0].suggestedKg, 0); // assistance is not added load
  assert.deepEqual(started.cycles, document.cycles);
});

test('L4: latest lookup skips missing exercise and suggestions, date ordering wins over import order', () => {
  let document = record(tiny(), 'light', 8, 23, T1);
  const firstId = document.logbook.templates[0].exercises[0].id;
  document = addProgramExercise(document, 'light', 'Другое');
  document = startWorkout(document, 'light', T2);
  const second = document.logbook.draft.exercises[1];
  document = updateDraftSet(document, second.id, second.sets[0].id, { reps: 7, kg: 12 });
  document = finishWorkout(document, T3);
  assert.equal(previousExercise(document, 'light', firstId).sets[0].actual.kg, 23);
  const imported = structuredClone(document); imported.logbook.records.reverse();
  document = prepareImport(serializeDocument(imported));
  assert.equal(workoutHistory(document)[0].finishedAt, T3);
  assert.throws(() => editLogbook(document, book => { book.records[0].name = 'Перезаписано'; }), /история неизменна/);
});

test('L5: overlay export/import preserves IDs, optional extension is strict and views never materialize it', () => {
  const legacy = navigationHistory(true); const original = serializeDocument(legacy);
  for (const view of ['workout','plan','history','backup']) {
    readLogbook(legacy); workoutHistory(legacy);
    const navigated = editDocument(legacy, next => { next.selection.view = view; });
    assert.equal(serializeDocument(createSnapshot(navigated, legacy.selection)), original);
  }
  assert.throws(() => serializeDocument(startWorkout(legacy, 'light', T1)), /5 242 880/);
  assert.equal(serializeDocument(legacy), original);
  const document = record(tiny(), 'light', 6, 19);
  assert.deepEqual(prepareImport(serializeDocument(document)), document);
  for (const mutate of [
    d => { d.logbook.version = 2; },
    d => { d.logbook.templates[0].extra = true; },
    d => { d.logbook.records[0].exercises[0].sets[0].actual.reps = '6'; },
    d => { d.logbook.records[0].id = d.cycles[0].id; },
    d => { d.logbook.links[0].legacyExerciseId = 'absent'; },
    d => { d.logbook.records[0].finishedAt = null; }
  ]) { const invalid = structuredClone(document); mutate(invalid); assert.throws(() => validateDocument(invalid)); }
});

test('L5: additive legacy/overlay imports retain all histories and remap their references', () => {
  const current = record(tiny(), 'light', 6, 19, T2);
  const imported = record(tiny(), 'heavy', 3, 47, T1);
  const merged = mergeLogbookDiary(current, imported);
  assert.deepEqual(merged.cycles.slice(0,current.cycles.length), current.cycles);
  assert.deepEqual(merged.logbook.records[0], current.logbook.records[0]);
  assert.equal(merged.logbook.records.length, 2);
  assert.equal(merged.logbook.records[1].exercises[0].exerciseId, merged.logbook.templates[2].exercises[0].id);
  assert.notEqual(merged.logbook.records[1].id, imported.logbook.records[0].id);
  assert.deepEqual(prepareImport(serializeDocument(merged)), merged);
  assert.equal(prepareImportCandidate(current, imported).logbook.records.length, 2);
  const legacy = archive(createPersonalProgram(), 'light', 'Тестовое упражнение', [['working', 13, 21]]);
  const withLegacy = mergeLogbookDiary(current, legacy);
  assert.equal(workoutHistory(withLegacy).length, 2);
  const a = startWorkout(current, 'light', T3), b = startWorkout(imported, 'heavy', T3);
  assert.throws(() => mergeLogbookDiary(a, b), /обоих дневниках/);
});

test('L5: stale writer, quota and recovery preserve original bytes with a logbook draft', async () => {
  let raw = serializeDocument(tiny());
  const storage = { getItem: () => raw, setItem: (_key, value) => { raw = value; } };
  let queue = Promise.resolve(); const locks = { request: (_name, _options, operation) => { const task = queue.then(operation); queue = task.catch(()=>{}); return task; } };
  const a = createStorageClient(storage, { locks }), b = createStorageClient(storage, { locks });
  const first = startWorkout(a.loaded.document, 'light', T1), second = startWorkout(b.loaded.document, 'heavy', T1);
  await a.save(first); const accepted = raw;
  await assert.rejects(b.save(second), /другой вкладке/); assert.equal(raw, accepted);
  assert.doesNotThrow(() => serializeDocument(second));
  const broken = createStorageClient({ getItem: () => raw, setItem: () => { throw new Error('quota'); } }, { locks });
  await assert.rejects(broken.save(second), /quota/); assert.equal(raw, accepted);
  const corrupt = '{preserve-me';
  const loaded = loadDocument({ getItem: () => corrupt });
  assert.throws(() => prepareImportCandidate(loaded.document, first, { additive: true, recovery: true }), /Добавление недоступно/);
  assert.equal(loaded.raw, corrupt);
});


test('L3/L4: reimporting a known legacy source uses established identity after a program rename', () => {
  let legacy = archive(createPersonalProgram(), 'light', 'Подтягивания в Гравитроне', [['working', 12, 27]], 'assistance');
  let current = editLogbook(legacy, book => { book.templates[0].exercises.find(e => e.name === 'Подтягивания').name = 'Моё новое название'; });
  const id = current.logbook.templates[0].exercises.find(e => e.name === 'Моё новое название').id;
  const merged = mergeLogbookDiary(current, legacy);
  const importedSession = merged.cycles.at(-1).weeks[0].sessions.at(-1);
  assert.equal(merged.logbook.links.find(link => link.legacyExerciseId === importedSession.exercises[0].id).exerciseId, id);
  assert.equal(previousExercise(merged, 'light', id).sets[0].actual.reps, 12);
});


test('L4/L5: duplicate imported names remain distinct and ambiguous legacy occurrences stay unlinked', () => {
  let current = editLogbook(tiny(), book => { book.templates[0].exercises = []; });
  let imported = addProgramExercise(tiny(), 'light', 'Тестовое упражнение');
  imported = startWorkout(imported, 'light', T1);
  for (const exercise of imported.logbook.draft.exercises) imported = updateDraftSet(imported, exercise.id, exercise.sets[0].id, { reps: 8, kg: 17 });
  imported = finishWorkout(imported, T2);
  let merged = mergeLogbookDiary(current, imported);
  assert.equal(merged.logbook.templates[0].exercises.length, 2);
  assert.equal(new Set(merged.logbook.records[0].exercises.map(e => e.exerciseId)).size, 2);
  assert.deepEqual(prepareImport(serializeDocument(merged)), merged);
  // A unique local name cannot absorb either of two unrelated same-name IDs.
  merged = mergeLogbookDiary(tiny(), imported);
  assert.equal(merged.logbook.templates[0].exercises.length, 3);
  assert.equal(new Set(merged.logbook.records[0].exercises.map(e => e.exerciseId)).size, 2);
  let legacy = archive(createPersonalProgram(), 'light', 'Подтягивания', [['working', 5, 0]]);
  legacy = editDocument(legacy, next => {
    const session = next.cycles[0].weeks[0].sessions.at(-1);
    session.exercises.push({ ...structuredClone(session.exercises[0]), id: uid(), sets: [{ ...createSet(), actual: { reps: 6, kg: 0, rpe: null } }] });
  });
  const session = legacy.cycles[0].weeks[0].sessions.at(-1);
  assert.equal(readLogbook(legacy).links.filter(link => session.exercises.some(e => e.id === link.legacyExerciseId)).length, 0);
});

test('L3/L5: historical-only imported identity stays known after deletion from incoming template', () => {
  let original = record(tiny(), 'light', 9, 26, T1);
  const id = original.logbook.templates[0].exercises[0].id;
  const newer = record(original, 'light', 10, 28, T2);
  const imported = editLogbook(newer, book => { book.templates[0].exercises = []; });
  const merged = mergeLogbookDiary(original, imported);
  assert.equal(merged.logbook.records.at(-1).exercises[0].exerciseId, id);
  assert.equal(previousExercise(merged, 'light', id).sets[0].actual.kg, 28);
  // Locally deleted keys are retained in records/links too, and may be restored.
  const deleted = editLogbook(original, book => { book.templates[0].exercises = []; });
  const restored = mergeLogbookDiary(deleted, newer);
  assert.equal(restored.logbook.templates[0].exercises[0].id, id);
  assert.equal(previousExercise(restored, 'light', id).sets[0].actual.kg, 28);
});

test('L5: exact imported identities reserve matches before a differently named fallback', () => {
  const current = tiny(); const id = current.logbook.templates[0].exercises[0].id;
  const imported = editLogbook(current, book => {
    const original = book.templates[0].exercises[0]; original.name = 'После переименования';
    book.templates[0].exercises.unshift({ ...structuredClone(original), id: uid(), name: 'Тестовое упражнение' });
  });
  const merged = mergeLogbookDiary(current, imported);
  assert.equal(merged.logbook.templates[0].exercises.length, 2);
  assert.equal(merged.logbook.templates[0].exercises[0].id, id);
  assert.notEqual(merged.logbook.templates[0].exercises[1].id, id);
});


test('L5: adding an unrelated legacy plan preserves the active derived program and budget atomicity', () => {
  const current = createDemo();
  const before = serializeDocument(current);
  const contract = book => book.templates.map(t => ({ load: t.load, names: t.exercises.map(e => e.name), targets: t.exercises.map(e => e.targets) }));
  const expected = contract(readLogbook(current));
  const incoming = editDocument(createPersonalProgram(), next => { next.cycles[0].weeks[0].sessions[0].exercises[0].name = 'Чужое архивное упражнение'; });
  const merged = prepareImportCandidate(current, incoming);
  assert.deepEqual(contract(readLogbook(merged)), expected);
  assert.ok(merged.logbook);
  assert.deepEqual(merged.cycles.slice(0,1), current.cycles);
  assert.equal(serializeDocument(current), before);
  const equivalent = prepareImportCandidate(current, createDemo());
  assert.equal(Object.hasOwn(equivalent, 'logbook'), false);
  const full = navigationHistory(true); const fullBefore = serializeDocument(full);
  assert.throws(() => prepareImportCandidate(full, incoming), /5 242 880/);
  assert.equal(serializeDocument(full), fullBefore);
});


test('L3/L5: repeat cross-device imports retain source identity after local rename, including initial name-match', () => {
  for (const preexisting of [false, true]) {
    let incoming = addProgramExercise(createPersonalProgram(), 'light', 'Кольца');
    const sourceId = incoming.logbook.templates[0].exercises.find(e => e.name === 'Кольца').id;
    const perform = (doc, kg, time) => {
      doc = startWorkout(doc, 'light', time);
      const exercise = doc.logbook.draft.exercises.find(e => e.exerciseId === sourceId);
      doc = updateDraftSet(doc, exercise.id, exercise.sets[0].id, { reps: 10, kg });
      return finishWorkout(doc, time);
    };
    incoming = perform(incoming, 10, T1);
    let local = preexisting ? addProgramExercise(createPersonalProgram(), 'light', 'Кольца') : createPersonalProgram();
    const existingId = preexisting ? local.logbook.templates[0].exercises.find(e => e.name === 'Кольца').id : null;
    local = mergeLogbookDiary(local, incoming);
    const localId = local.logbook.templates[0].exercises.find(e => e.name === 'Кольца').id;
    assert.notEqual(localId, sourceId);
    if (preexisting) assert.equal(localId, existingId);
    assert.equal(local.logbook.identities.find(link => link.sourceExerciseId === sourceId).exerciseId, localId);
    local = editLogbook(local, book => { book.templates[0].exercises.find(e => e.id === localId).name = 'Мои кольца'; });
    local = prepareImport(serializeDocument(local));
    incoming = perform(incoming, 20, T2);
    const merged = mergeLogbookDiary(local, incoming);
    assert.equal(merged.logbook.templates[0].exercises.filter(e => ['Кольца', 'Мои кольца'].includes(e.name)).length, 1);
    assert.equal(merged.logbook.templates[0].exercises.find(e => e.id === localId).name, 'Мои кольца');
    assert.equal(previousExercise(merged, 'light', localId).sets[0].actual.kg, 20);
    assert.deepEqual(merged.logbook.records.slice(0, local.logbook.records.length), local.logbook.records);
    assert.deepEqual(prepareImport(serializeDocument(merged)), merged);
  }
});

test('L5: source aliases travel through a third device and remain strict optional metadata', () => {
  let a = record(tiny(), 'light', 10, 10, T1);
  const sourceId = a.logbook.templates[0].exercises[0].id;
  let b = mergeLogbookDiary(tiny(), a);
  let c = mergeLogbookDiary(tiny(), b);
  const cId = c.logbook.templates[0].exercises[0].id;
  c = editLogbook(c, book => { book.templates[0].exercises[0].name = 'Название третьего устройства'; });
  a = record(a, 'light', 12, 20, T2);
  c = mergeLogbookDiary(c, a);
  assert.equal(c.logbook.templates[0].exercises.length, 1);
  assert.equal(previousExercise(c, 'light', cId).sets[0].actual.kg, 20);
  // Returning B's exported mapping to the originating device resolves B's key
  // back to A's existing key, instead of creating a second template item.
  const returned = mergeLogbookDiary(a, b);
  assert.equal(returned.logbook.templates[0].exercises.length, 1);
  assert.equal(returned.logbook.templates[0].exercises[0].id, sourceId);
  for (const mutate of [
    d => { d.logbook.identities[0].sourceExerciseId = ''; },
    d => { d.logbook.identities.push({ ...d.logbook.identities[0] }); },
    d => { d.logbook.identities[0].extra = true; }
  ]) { const bad = structuredClone(c); mutate(bad); assert.throws(() => prepareImport(JSON.stringify(bad))); }
  const legacyOverlay = tiny();
  assert.equal(Object.hasOwn(legacyOverlay.logbook, 'identities'), false);
  assert.deepEqual(prepareImport(serializeDocument(legacyOverlay)), legacyOverlay);
});


test('L3/L5: independent legacy v1 source identities survive rename and repeated imports on both overlay states', () => {
  for (const materialized of [false, true]) {
    let source = createPersonalProgram();
    source.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].actual = { reps: 10, kg: 10, rpe: null };
    let local = createPersonalProgram();
    if (materialized) local = editLogbook(local, () => {});
    local = mergeLogbookDiary(local, source);
    const id = local.logbook.templates[0].exercises[0].id;
    const sourceId = source.cycles[0].weeks[0].sessions[0].exercises[0].id;
    assert.equal(local.logbook.identities.find(link => link.sourceExerciseId === sourceId).exerciseId, id);
    local = editLogbook(local, book => { book.templates[0].exercises[0].name = 'Переименовано на другом устройстве'; });
    source.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].actual.kg = 20;
    const merged = mergeLogbookDiary(prepareImport(serializeDocument(local)), source);
    assert.equal(merged.logbook.templates[0].exercises.length, 11);
    assert.equal(merged.logbook.templates[0].exercises[0].id, id);
    assert.equal(previousExercise(merged, 'light', id).sets[0].actual.kg, 20);
    // Exporting the bridge to another device also keeps the original v1 IDs.
    let third = mergeLogbookDiary(createPersonalProgram(), local);
    const thirdId = third.logbook.templates[0].exercises.find(e => e.name === 'Переименовано на другом устройстве').id;
    third = editLogbook(third, book => { book.templates[0].exercises.find(e => e.id === thirdId).name = 'Третье имя'; });
    third = mergeLogbookDiary(third, source);
    assert.equal(previousExercise(third, 'light', thirdId).sets[0].actual.kg, 20);
  }
});
