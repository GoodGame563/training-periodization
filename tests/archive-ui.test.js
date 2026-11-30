import test from 'node:test';
import assert from 'node:assert/strict';
import { appendDocument, editDocument, validateDocument } from '../src/domain.js';
import { createPersonalProgram } from '../src/personal-program.js';
import { startWorkout, updateDraftSet, finishWorkout } from '../src/logbook.js';
import { mutateArchive } from '../src/archive-ui.js';

function fixture() {
  let document = appendDocument(createPersonalProgram(), createPersonalProgram());
  document = startWorkout(document, 'light', '2026-10-01T10:00:00.000Z');
  const exercise = document.logbook.draft.exercises[0];
  document = updateDraftSet(document, exercise.id, exercise.sets[0].id, { reps: 10, kg: 20 });
  return finishWorkout(document, '2026-10-01T11:00:00.000Z');
}
const ids = document => document.cycles.flatMap(c => c.weeks.flatMap(w => w.sessions.flatMap(s => s.exercises.map(e => e.id))));
const operations = {
  exercise: document => document.cycles[0].weeks[0].sessions[0].exercises.shift(),
  session: document => document.cycles[0].weeks[0].sessions.shift(),
  week: document => document.cycles[0].weeks.shift(),
  cycle: document => document.cycles.shift()
};
for (const [kind, operation] of Object.entries(operations)) {
  test(`confirmed archive ${kind} deletion removes only its legacy links and keeps completed records`, () => {
    const original = fixture();
    const originalText = JSON.stringify(original);
    const next = editDocument(original, document => mutateArchive(document, operation));
    const remaining = new Set(ids(next));
    const expectedLinks = original.logbook.links.filter(link => remaining.has(link.legacyExerciseId));
    assert.ok(expectedLinks.length < original.logbook.links.length);
    assert.deepEqual(next.logbook.links, expectedLinks);
    assert.deepEqual(next.logbook.records, original.logbook.records);
    assert.deepEqual(next.logbook.templates, original.logbook.templates);
    assert.deepEqual(next.cycles.at(-1), original.cycles.at(-1));
    assert.equal(JSON.stringify(original), originalText);
    assert.doesNotThrow(() => validateDocument(next));
  });
}
test('archive without an overlay stays legacy and failed mutations leave original links and bytes untouched', () => {
  const legacy = createPersonalProgram();
  const next = editDocument(legacy, document => mutateArchive(document, operations.exercise));
  assert.equal(Object.hasOwn(next, 'logbook'), false);
  const original = fixture(); const bytes = JSON.stringify(original);
  assert.throws(() => editDocument(original, document => mutateArchive(document, draft => { operations.exercise(draft); draft.cycles[0].name = ''; })));
  assert.equal(JSON.stringify(original), bytes);
});
