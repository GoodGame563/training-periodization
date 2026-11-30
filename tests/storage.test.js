import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemo, context, editDocument, createCycle, createWeek, createExercise, createSet, uid } from '../src/domain.js';
import { STORAGE_KEY, MAX_FILE_BYTES, loadDocument, saveDocument, serializeDocument, prepareImport, replaceDocument, createStorageClient, StorageConflictError, saveSelection, restoreSelection } from '../src/storage.js';

function memoryStorage(initial = null) {
  const values = new Map(initial === null ? [] : [[STORAGE_KEY, initial]]);
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
function exclusiveLocks() {
  let queue = Promise.resolve();
  return { request(name, options, callback) {
    assert.equal(name, `${STORAGE_KEY}.write`);
    assert.equal(options.mode, 'exclusive');
    const task = queue.then(callback);
    queue = task.catch(() => {});
    return task;
  } };
}
test('W1/W3: storage and JSON round-trip preserve nested values and selected context', async () => {
  const document = editDocument(createDemo(), next => {
    const { cycle } = context(next); next.selection.weekId = cycle.weeks[1].id; next.selection.sessionId = cycle.weeks[1].sessions[2].id; next.selection.view = 'history';
    const set = cycle.weeks[1].sessions[2].exercises[0].sets[0]; set.plan = { reps: 8, kg: 20 }; set.actual = { reps: 7, kg: 17.5, rpe: 8 };
  });
  const storage = memoryStorage(); await saveDocument(storage, document, { expectedSource: null, locks: exclusiveLocks() });
  assert.deepEqual(loadDocument(storage).document, document);
  assert.deepEqual(prepareImport(serializeDocument(document)), document);
});

test('W3: unknown version, duplicate IDs and deeply malformed numbers preserve original', () => {
  const current = createDemo(); const storage = memoryStorage(serializeDocument(current));
  const mutations = [
    document => { document.version = 99; },
    document => { document.cycles[0].weeks[1].id = document.cycles[0].weeks[0].id; },
    document => { document.cycles[0].weeks[1].sessions[1].exercises[1].sets[1].actual.kg = '17.5'; },
    document => { document.cycles[0].weeks[0].sessions[0].load = ['light']; },
    document => { document.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].plan.reps = 1.5; },
    document => { document.cycles[0].weeks[0].sessions[0].exercises[0].groups = ['Ноги', 'Ноги']; },
    document => { document.cycles[0].weeks[0].sessions[0].exercises = {}; },
    document => { document.selection.sessionId = 'missing'; },
    document => { document.selection = { cycleId: null, weekId: null, sessionId: null, view: 'workout' }; },
    document => { document.cycles[0].weeks[0].sessions[0].exercises[0].sets[0].actual.extra = 0; }
  ];
  for (const mutate of mutations) {
    const candidate = structuredClone(current); mutate(candidate);
    assert.throws(() => prepareImport(JSON.stringify(candidate)));
    assert.deepEqual(loadDocument(storage).document, current);
  }
  assert.throws(() => prepareImport('{broken'));
  assert.throws(() => prepareImport(' '.repeat(MAX_FILE_BYTES + 1)));
});

test('W3: cancellation and save failure keep previous memory and persisted diary', async () => {
  const current = createDemo(), candidate = createDemo(); candidate.cycles[0].name = 'Импорт';
  const storage = memoryStorage(serializeDocument(current));
  const options = { expectedSource: serializeDocument(current), locks: exclusiveLocks() };
  assert.equal(await replaceDocument(storage, current, candidate, false, options), current);
  assert.deepEqual(loadDocument(storage).document, current);
  const broken = { getItem: storage.getItem, setItem() { throw new Error('QuotaExceededError'); } };
  await assert.rejects(replaceDocument(broken, current, candidate, true, options), /QuotaExceededError/);
  assert.deepEqual(loadDocument(storage).document, current);
  const restored = await replaceDocument(storage, current, candidate, true, options);
  assert.deepEqual(restored, candidate); assert.notEqual(restored, candidate);
  assert.deepEqual(loadDocument(storage).document, candidate);
});

test('corrupt local storage is preserved verbatim and flagged for explicit recovery', () => {
  for (const raw of ['broken', '{"version":999}', JSON.stringify({ version: 1, cycles: 'wrong', selection: null })]) {
    const storage = memoryStorage(raw); const loaded = loadDocument(storage);
    assert.equal(loaded.recovery, true); assert.equal(loaded.raw, raw); assert.ok(loaded.error);
    assert.equal(storage.getItem(STORAGE_KEY), raw);
  }
});

test('unavailable storage reports error while current valid data remains exportable', async () => {
  const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
  const loaded = loadDocument(blocked); assert.ok(loaded.error);
  assert.doesNotThrow(() => serializeDocument(loaded.document));
  await assert.rejects(saveDocument(blocked, loaded.document, { expectedSource: null, locks: exclusiveLocks() }), /SecurityError/);
});

test('W1а: stale tab navigation uses only tab-local selection; saved actual survives both reloads', async () => {
  const backing = memoryStorage(serializeDocument(createDemo()));
  const locks = exclusiveLocks();
  const tabA = createStorageClient({ ...backing }, { locks });
  const tabB = createStorageClient({ ...backing }, { locks });
  const a = editDocument(tabA.loaded.document, next => { context(next).session.exercises[0].sets[0].actual = { reps: 7, kg: 17.5, rpe: null }; });
  await tabA.save(a);
  const savedSource = backing.getItem(STORAGE_KEY);
  const selectionB = memoryStorage();
  const staleNavigation = editDocument(tabB.loaded.document, next => { next.selection.view = 'backup'; });
  saveSelection(selectionB, staleNavigation);
  assert.equal(backing.getItem(STORAGE_KEY), savedSource);
  for (const tab of [tabA, tabB]) {
    const reloaded = await tab.reload();
    assert.deepEqual(context(reloaded.document).session.exercises[0].sets[0].actual, { reps: 7, kg: 17.5, rpe: null });
  }
  assert.equal(restoreSelection(selectionB, loadDocument(backing).document).selection.view, 'backup');
});

for (const sameField of [false, true]) test(`W1а: simultaneous ${sameField ? 'same-field' : 'independent'} edits reject stale writer with exportable draft`, async () => {
  const backing = memoryStorage(serializeDocument(createDemo()));
  const locks = exclusiveLocks();
  const tabA = createStorageClient({ ...backing }, { locks });
  const tabB = createStorageClient({ ...backing }, { locks });
  const a = editDocument(tabA.loaded.document, next => { context(next).session.exercises[0].sets[0].actual = { reps: 7, kg: 17.5, rpe: null }; });
  const b = editDocument(tabB.loaded.document, next => { context(next).session.exercises[0].sets[sameField ? 0 : 1].actual = { reps: 9, kg: 25, rpe: 8 }; });
  const results = await Promise.allSettled([tabA.save(a), tabB.save(b)]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].status, 'rejected');
  assert.ok(results[1].reason instanceof StorageConflictError);
  assert.deepEqual(loadDocument(backing).document, a);
  assert.deepEqual(prepareImport(serializeDocument(b)), b);
  await assert.rejects(tabB.save(b), StorageConflictError);
  await assert.rejects(tabB.replace(b, createDemo(), true), StorageConflictError);
  assert.deepEqual(loadDocument(backing).document, a);
  assert.deepEqual((await tabB.reload()).document, a);
  const next = editDocument(a, doc => { context(doc).session.exercises[0].sets[1].actual.kg = 1; });
  await tabB.save(next);
  assert.deepEqual(loadDocument(backing).document, next);
});

test('guard reads again after acquiring the lock; rapid writes advance only their own source', async () => {
  const original = createDemo(); const backing = memoryStorage(serializeDocument(original));
  let enter;
  const gate = new Promise(resolve => { enter = resolve; });
  const locks = { async request(_name, _options, callback) { await gate; return callback(); } };
  const client = createStorageClient(backing, { locks });
  const pending = client.save(editDocument(original, next => { next.cycles[0].name = 'Запоздалая правка'; }));
  const external = editDocument(original, next => { next.cycles[0].name = 'Уже сохранено'; });
  backing.setItem(STORAGE_KEY, serializeDocument(external));
  enter();
  await assert.rejects(pending, StorageConflictError);
  assert.deepEqual(loadDocument(backing).document, external);
  const fresh = createStorageClient(backing, { locks: exclusiveLocks() });
  const drafts = [1, 2, 3].map(value => editDocument(external, next => { context(next).session.exercises[0].sets[0].actual.reps = value; }));
  await Promise.all(drafts.map(draft => fresh.save(draft)));
  assert.deepEqual(loadDocument(backing).document, drafts.at(-1));
});

test('no unguarded fallback: unsupported locks or missing expected source refuse writes', async () => {
  const document = createDemo(); const backing = memoryStorage(serializeDocument(document));
  const before = backing.getItem(STORAGE_KEY);
  await assert.rejects(saveDocument(backing, createDemo(), { expectedSource: before, locks: {} }), /Web Locks/);
  await assert.rejects(saveDocument(backing, createDemo(), { locks: exclusiveLocks() }), /исходная версия/);
  assert.equal(backing.getItem(STORAGE_KEY), before);
});

const byteLength = text => new TextEncoder().encode(text).length;
function largeHistory(nearLimit = false) {
  const cycle = createCycle('История тренировок'); cycle.weeks = [];
  for (let index = 0; index < 100; index++) {
    const week = createWeek(`Неделя ${index + 1}`);
    week.sessions[0].name = 'Тренировка спины и ног';
    week.sessions[0].exercises = [61, 62].map(count => {
      const exercise = createExercise('Тяга со штангой · история'.padEnd(120, 'я'));
      exercise.groups = Array.from({ length: 12 }, (_, group) => `Группа ${group + 1}`.padEnd(40, 'я'));
      exercise.sets = Array.from({ length: count }, () => ({ ...createSet(), plan: { reps: 8, kg: 20 }, actual: { reps: 7, kg: 17.5, rpe: 8 } }));
      return exercise;
    });
    cycle.weeks.push(week);
  }
  const first = cycle.weeks[0];
  const document = { version: 1, cycles: [cycle], selection: { cycleId: cycle.id, weekId: first.id, sessionId: first.sessions[0].id, view: 'workout' } };
  if (nearLimit) {
    let length = byteLength(JSON.stringify(document)); let index = 0;
    while (length < MAX_FILE_BYTES * .97) {
      const session = cycle.weeks[index++ % cycle.weeks.length].sessions[0];
      const exercise = structuredClone(first.sessions[0].exercises[0]);
      exercise.id = uid(); exercise.sets.forEach(set => { set.id = uid(); });
      const addedBytes = byteLength(JSON.stringify(exercise)) + 1;
      assert.ok(length + addedBytes <= MAX_FILE_BYTES);
      session.exercises.push(exercise); length += addedBytes;
    }
  }
  return document;
}

for (const nearLimit of [false, true]) test(`W3а: generated ${nearLimit ? '95–100% boundary' : '100-week'} history round-trips across import, disk, legacy disk and export`, async t => {
  const history = largeHistory(nearLimit);
  const input = JSON.stringify(history); const pretty = JSON.stringify(history, null, 2);
  const size = byteLength(input);
  t.diagnostic(`UTF-8 bytes: compact=${size}, pretty=${byteLength(pretty)}, limit=${MAX_FILE_BYTES}, fill=${(size / MAX_FILE_BYTES * 100).toFixed(2)}%`);
  assert.ok(size <= MAX_FILE_BYTES);
  assert.ok(byteLength(pretty) > MAX_FILE_BYTES, `reproduces pretty failure: compact=${size}, pretty=${byteLength(pretty)}`);
  assert.ok(byteLength(input) > input.length, 'fixture includes actual UTF-8 Cyrillic bytes');
  if (nearLimit) assert.ok(size >= MAX_FILE_BYTES * .95);
  const current = createDemo(); const backing = memoryStorage(serializeDocument(current));
  const options = { expectedSource: backing.getItem(STORAGE_KEY), locks: exclusiveLocks() };
  const candidate = prepareImport(input);
  assert.deepEqual(await replaceDocument(backing, current, candidate, true, options), history);
  assert.equal(backing.getItem(STORAGE_KEY), input);
  const loaded = loadDocument(backing);
  assert.equal(loaded.error, null); assert.deepEqual(loaded.document, history);
  assert.deepEqual(prepareImport(serializeDocument(loaded.document)), history);
  const legacy = memoryStorage(pretty); const legacyLoaded = loadDocument(legacy);
  assert.equal(legacyLoaded.error, null); assert.deepEqual(legacyLoaded.document, history);
  assert.equal(legacy.getItem(STORAGE_KEY), pretty, 'legacy read does not rewrite the saved source');
  assert.deepEqual(prepareImport(serializeDocument(legacyLoaded.document)), history);
  if (nearLimit) {
    const exact = input + ' '.repeat(MAX_FILE_BYTES - size);
    assert.equal(byteLength(exact), MAX_FILE_BYTES);
    assert.deepEqual(prepareImport(exact), history);
    assert.throws(() => prepareImport(exact + ' '), /5 242 880/);
    assert.equal(backing.getItem(STORAGE_KEY), input);
    const quota = { getItem: backing.getItem, setItem() { throw new Error('QuotaExceededError'); } };
    const draft = editDocument(history, next => { next.cycles[0].name = 'Валидный черновик'; });
    await assert.rejects(replaceDocument(quota, history, draft, true, { expectedSource: input, locks: exclusiveLocks() }), /QuotaExceededError/);
    assert.equal(backing.getItem(STORAGE_KEY), input);
    assert.deepEqual(prepareImport(serializeDocument(draft)), draft);
    while (byteLength(JSON.stringify(draft)) <= MAX_FILE_BYTES) {
      const exercise = structuredClone(draft.cycles[0].weeks[0].sessions[0].exercises[0]);
      exercise.id = uid(); exercise.sets.forEach(set => { set.id = uid(); });
      draft.cycles[0].weeks[0].sessions[0].exercises.push(exercise);
    }
    await assert.rejects(replaceDocument(backing, history, draft, true, { expectedSource: input, locks: exclusiveLocks() }), /5 242 880/);
    assert.equal(backing.getItem(STORAGE_KEY), input);
  }
});
