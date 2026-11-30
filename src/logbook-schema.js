// Strict schema for the opt-in logbook extension of diary v1.
// Legacy cycles keep their original shape and identities.
export const DIFFICULTIES = ['light', 'medium', 'heavy'];
export const WEIGHT_MODES = ['external', 'additional', 'assistance', 'bodyweight'];
export const LOGBOOK_LIMITS = { templates: 3, exercises: 100, sets: 100, records: 5000, links: 100000 };

export function validateLogbook(book, ids = new Set(), legacyExerciseIds = null) {
  const fail = text => { throw new Error(`Журнал: ${text}`); };
  const shape = (value, keys, optional = []) => {
    if (!value || Object.getPrototypeOf(value) !== Object.prototype || keys.some(k => !Object.hasOwn(value, k)) || Object.keys(value).some(k => !keys.includes(k) && !optional.includes(k))) fail('неверные поля объекта.');
  };
  const text = (value, max = 120) => { if (typeof value !== 'string' || !value.trim() || value.length > max) fail('неверный текст.'); };
  const reference = value => { if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) fail('неверный ID.'); };
  const id = value => { reference(value); if (ids.has(value)) fail('повторный ID.'); ids.add(value); };
  const list = (value, max) => { if (!Array.isArray(value) || value.length > max) fail(`ожидается список, максимум ${max}.`); };
  const number = (value, kind) => {
    if (value === null) return;
    const max = kind === 'reps' ? 1000 : kind === 'kg' ? 2000 : 10;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < (kind === 'rpe' ? 1 : 0) || value > max || (kind === 'reps' && !Number.isInteger(value))) fail('неверное число.');
  };
  const timestamp = value => { if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail('неверная дата.'); };
  const target = value => {
    shape(value, ['reps', 'kg'], ['repsMax']); number(value.reps, 'reps'); number(value.kg, 'kg');
    if (Object.hasOwn(value, 'repsMax')) { number(value.repsMax, 'reps'); if (value.repsMax !== null && (value.reps === null || value.repsMax < value.reps)) fail('верхняя граница меньше нижней.'); }
  };
  const identity = value => {
    text(value.name); list(value.groups, 12); value.groups.forEach(g => text(g, 40));
    if (new Set(value.groups).size !== value.groups.length) fail('повторная мышечная группа.');
    if (!WEIGHT_MODES.includes(value.weightMode)) fail('неверный способ учёта веса.');
    if (Object.hasOwn(value, 'notes')) text(value.notes, 4000);
  };
  const workout = (value, draft) => {
    shape(value, ['id', 'load', 'name', 'startedAt', 'finishedAt', 'exercises']); id(value.id); text(value.name);
    if (!DIFFICULTIES.includes(value.load)) fail('неверная сложность.'); timestamp(value.startedAt);
    if (draft ? value.finishedAt !== null : value.finishedAt === null) fail('неверный статус тренировки.');
    if (value.finishedAt !== null) { timestamp(value.finishedAt); if (value.finishedAt < value.startedAt) fail('завершение раньше начала.'); }
    list(value.exercises, LOGBOOK_LIMITS.exercises);
    const keys = new Set();
    for (const exercise of value.exercises) {
      shape(exercise, ['id', 'exerciseId', 'name', 'groups', 'weightMode', 'sets'], ['notes']);
      id(exercise.id); reference(exercise.exerciseId); identity(exercise);
      if (keys.has(exercise.exerciseId)) fail('повторное упражнение в тренировке.'); keys.add(exercise.exerciseId);
      list(exercise.sets, LOGBOOK_LIMITS.sets);
      for (const set of exercise.sets) {
        shape(set, ['id', 'plan', 'actual'], draft ? ['suggestedKg'] : []); id(set.id); target(set.plan);
        shape(set.actual, ['reps', 'kg', 'rpe']); number(set.actual.reps, 'reps'); number(set.actual.kg, 'kg'); number(set.actual.rpe, 'rpe');
        if (Object.hasOwn(set, 'suggestedKg')) number(set.suggestedKg, 'kg');
        if (!draft && (set.actual.reps === null || set.actual.kg === null)) fail('в завершённой тренировке нет полного факта.');
      }
      if (!draft && !exercise.sets.length) fail('пустое упражнение в завершённой тренировке.');
    }
    if (!draft && !value.exercises.length) fail('пустая завершённая тренировка.');
  };
  shape(book, ['version', 'templates', 'links', 'records', 'draft'], ['identities']);
  if (book.version !== 1) fail('неизвестная версия расширения.');
  list(book.templates, LOGBOOK_LIMITS.templates); const loads = new Set();
  for (const template of book.templates) {
    shape(template, ['id', 'load', 'name', 'exercises'], ['notes']); id(template.id); text(template.name);
    if (!DIFFICULTIES.includes(template.load) || loads.has(template.load)) fail('повторная или неверная сложность.'); loads.add(template.load);
    if (Object.hasOwn(template, 'notes')) text(template.notes, 4000);
    list(template.exercises, LOGBOOK_LIMITS.exercises);
    for (const exercise of template.exercises) {
      shape(exercise, ['id', 'name', 'groups', 'weightMode', 'targets'], ['notes']); id(exercise.id); identity(exercise);
      list(exercise.targets, LOGBOOK_LIMITS.sets); exercise.targets.forEach(target);
    }
  }
  if (loads.size !== 3) fail('нужны лёгкая, средняя и тяжёлая программы.');
  list(book.links, LOGBOOK_LIMITS.links); const linked = new Set();
  for (const link of book.links) {
    shape(link, ['legacyExerciseId', 'exerciseId']); reference(link.legacyExerciseId); reference(link.exerciseId);
    if (linked.has(link.legacyExerciseId)) fail('повторная связь архива.'); linked.add(link.legacyExerciseId);
    if (legacyExerciseIds && !legacyExerciseIds.has(link.legacyExerciseId)) fail('связь с отсутствующим архивным упражнением.');
  }
  if (Object.hasOwn(book, 'identities')) {
    list(book.identities, LOGBOOK_LIMITS.links); const sources = new Set();
    for (const identity of book.identities) {
      shape(identity, ['sourceExerciseId', 'exerciseId']); reference(identity.sourceExerciseId); reference(identity.exerciseId);
      if (sources.has(identity.sourceExerciseId)) fail('повторная связь импортированного упражнения.'); sources.add(identity.sourceExerciseId);
    }
  }
  list(book.records, LOGBOOK_LIMITS.records); book.records.forEach(record => workout(record, false));
  if (book.draft !== null) workout(book.draft, true);
  return book;
}
