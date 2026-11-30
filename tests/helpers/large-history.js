import assert from 'node:assert/strict';
import { createCycle, createWeek, createExercise, createSet, uid } from '../../src/domain.js';
import { MAX_FILE_BYTES } from '../../src/storage.js';

export const byteLength = text => new TextEncoder().encode(text).length;
export function largeHistory(nearLimit = false) {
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

export function navigationHistory(exactLimit = false) {
  const document = largeHistory(true);
  document.selection.view = 'plan';
  // Make changing the selected record exercise variable-length selection IDs.
  document.cycles[0].weeks[1].id = 'w'.repeat(100);
  document.cycles[0].weeks[1].sessions[0].id = 's'.repeat(100);
  if (exactLimit) {
    let remaining = MAX_FILE_BYTES - byteLength(JSON.stringify(document));
    for (const week of document.cycles[0].weeks) for (const session of week.sessions) for (const exercise of session.exercises) for (const set of exercise.sets) {
      const add = Math.min(100 - set.id.length, remaining);
      set.id += 'x'.repeat(add); remaining -= add;
    }
    assert.equal(remaining, 0, 'valid IDs provide enough room to reach the exact normalized limit');
    assert.equal(byteLength(JSON.stringify(document)), MAX_FILE_BYTES);
  }
  return document;
}
