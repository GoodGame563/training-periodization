import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemo, context, editDocument } from '../src/domain.js';
import { STORAGE_KEY, MAX_FILE_BYTES, loadDocument, saveDocument, serializeDocument, prepareImport, replaceDocument } from '../src/storage.js';

function memoryStorage(initial = null) {
  const values = new Map(initial === null ? [] : [[STORAGE_KEY, initial]]);
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
test('W1/W3: storage and JSON round-trip preserve nested values and selected context', () => {
  const document = editDocument(createDemo(), next => {
    const { cycle } = context(next); next.selection.weekId = cycle.weeks[1].id; next.selection.sessionId = cycle.weeks[1].sessions[2].id; next.selection.view = 'history';
    const set = cycle.weeks[1].sessions[2].exercises[0].sets[0]; set.plan = { reps: 8, kg: 20 }; set.actual = { reps: 7, kg: 17.5, rpe: 8 };
  });
  const storage = memoryStorage(); saveDocument(storage, document);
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

test('W3: cancellation and save failure keep previous memory and persisted diary', () => {
  const current = createDemo(), candidate = createDemo(); candidate.cycles[0].name = 'Импорт';
  const storage = memoryStorage(serializeDocument(current));
  assert.equal(replaceDocument(storage, current, candidate, false), current);
  assert.deepEqual(loadDocument(storage).document, current);
  const broken = { getItem: storage.getItem, setItem() { throw new Error('QuotaExceededError'); } };
  assert.throws(() => replaceDocument(broken, current, candidate, true), /QuotaExceededError/);
  assert.deepEqual(loadDocument(storage).document, current);
  const restored = replaceDocument(storage, current, candidate, true);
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

test('unavailable storage reports error while current valid data remains exportable', () => {
  const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
  const loaded = loadDocument(blocked); assert.ok(loaded.error);
  assert.doesNotThrow(() => serializeDocument(loaded.document));
  assert.throws(() => saveDocument(blocked, loaded.document), /SecurityError/);
});
