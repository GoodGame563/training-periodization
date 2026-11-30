import { uid, createSet, editDocument, appendDocument } from './domain.js';
import { createPersonalProgram } from './personal-program.js';
import { DIFFICULTIES, validateLogbook } from './logbook-schema.js';

const clone = value => structuredClone(value);
const cache = new WeakMap();
const actualExists = set => Object.values(set.actual).some(value => value !== null);
export const isRecordedSet = set => set.actual.reps !== null && set.actual.kg !== null;
export const workingSet = set => set.kind === undefined || set.kind === 'working';
const performed = exercise => exercise.sets.filter(set => workingSet(set) && set.actual.reps !== null);
const sessions = document => document.cycles.flatMap(c => c.weeks.flatMap(w => w.sessions));
const canonical = name => {
  const normalized = name.toLocaleLowerCase('ru').replaceAll('ё', 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return ({ 'тяга штанги сгибанием': 'тяга штанги в наклоне', 'подтягивания в гравитроне': 'подтягивания', 'подтягивания с весом': 'подтягивания' })[normalized] ?? normalized;
};
function matchLinks(document, templates) {
  const links = [];
  for (const session of sessions(document)) {
    const template = templates.find(t => t.load === session.load); if (!template) continue;
    const occurrences = new Map();
    for (const exercise of session.exercises) { const name = canonical(exercise.name); occurrences.set(name, (occurrences.get(name) ?? 0) + 1); }
    for (const exercise of session.exercises) {
      const matches = template.exercises.filter(e => canonical(e.name) === canonical(exercise.name));
      // Ambiguous repeated names never establish an inferred identity.
      if (matches.length === 1 && occurrences.get(canonical(exercise.name)) === 1) links.push({ legacyExerciseId: exercise.id, exerciseId: matches[0].id });
    }
  }
  return links;
}
function deriveBook(document) {
  const fallback = createPersonalProgram();
  const candidates = document.cycles.filter(c => !c.demo).flatMap(c => c.weeks.flatMap(w => w.sessions));
  const templates = DIFFICULTIES.map(load => {
    const source = candidates.find(s => s.load === load && s.exercises.some(e => e.sets.some(set => set.plan.reps !== null && set.plan.kg !== null))) ?? sessions(fallback).find(s => s.load === load);
    return { id: uid(), load, name: source.name, ...(source.notes ? { notes: source.notes } : {}), exercises: source.exercises.map(e => ({ id: uid(), name: e.name, groups: clone(e.groups), weightMode: e.weightMode ?? 'external', ...(e.notes ? { notes: e.notes } : {}), targets: e.sets.filter(workingSet).map(set => clone(set.plan)) })) };
  });
  return validateLogbook({ version: 1, templates, links: matchLinks(document, templates), records: [], draft: null });
}
// Pure read bridge: no migration write and no duplication of archived facts.
export function readLogbook(document) {
  if (document.logbook) return document.logbook;
  if (!cache.has(document)) cache.set(document, deriveBook(document));
  return cache.get(document);
}
export function editLogbook(document, operation) {
  const base = readLogbook(document);
  return editDocument(document, next => {
    next.logbook ??= clone(base);
    operation(next.logbook);
    if (next.logbook.records.length < base.records.length || base.records.some((record, index) => JSON.stringify(record) !== JSON.stringify(next.logbook.records[index]))) {
      throw new Error('Завершённая история неизменна. Правка программы и черновика не может заменить прошлый факт.');
    }
  });
}
export function legacyHistory(document, book = readLogbook(document)) {
  const links = new Map(book.links.map(link => [link.legacyExerciseId, link.exerciseId]));
  return sessions(document).filter(session => session.exercises.some(e => e.sets.some(actualExists))).map((session, index) => ({
    id: session.id, load: session.load, name: session.name, startedAt: null, finishedAt: null, legacy: true, order: index,
    ...(session.notes ? { notes: session.notes } : {}),
    exercises: session.exercises.map(e => ({ ...e, exerciseId: links.get(e.id) ?? null, weightMode: e.weightMode ?? 'external', sets: e.sets.filter(actualExists) }))
  }));
}
export function workoutHistory(document, book = readLogbook(document)) {
  return [...legacyHistory(document, book), ...book.records].sort((a, b) => {
    if (a.finishedAt && b.finishedAt) return b.finishedAt.localeCompare(a.finishedAt) || book.records.indexOf(b) - book.records.indexOf(a);
    if (a.finishedAt || b.finishedAt) return a.finishedAt ? -1 : 1;
    return b.order - a.order;
  });
}
export function previousExercise(document, load, exerciseId, book = readLogbook(document)) {
  for (const workout of workoutHistory(document, book)) {
    if (workout.load !== load) continue;
    const exercise = workout.exercises.find(e => e.exerciseId === exerciseId && performed(e).length);
    if (exercise) return { workout, exercise, sets: performed(exercise) };
  }
  return null;
}
export function startWorkout(document, load, now = new Date().toISOString()) {
  const book = readLogbook(document);
  if (book.draft) throw new Error('Сначала завершите или отмените текущую тренировку.');
  const template = book.templates.find(t => t.load === load);
  if (!template?.exercises.length) throw new Error('Добавьте упражнения в программу этой сложности.');
  return editLogbook(document, next => {
    next.draft = {
      id: uid(), load, name: template.name, startedAt: now, finishedAt: null,
      exercises: template.exercises.map(e => {
        const previous = previousExercise(document, load, e.id, book);
        return { id: uid(), exerciseId: e.id, name: e.name, groups: clone(e.groups), weightMode: e.weightMode, ...(e.notes ? { notes: e.notes } : {}), sets: e.targets.map((plan, index) => ({ ...createSet(), plan: clone(plan), suggestedKg: previous?.exercise.weightMode === e.weightMode ? previous.sets[index]?.actual.kg ?? plan.kg : plan.kg })) };
      })
    };
  });
}
export function updateDraftSet(document, exerciseId, setId, patch) {
  return editLogbook(document, book => {
    const exercise = book.draft?.exercises.find(e => e.id === exerciseId);
    const set = exercise?.sets.find(s => s.id === setId);
    if (!set) throw new Error('Текущий подход не найден. Завершённые записи не редактируются.');
    if (Object.keys(patch).some(key => !['reps', 'kg', 'rpe'].includes(key))) throw new Error('Можно изменить только факт текущего подхода.');
    Object.assign(set.actual, patch);
  });
}
export function addDraftSet(document, exerciseId) {
  return editLogbook(document, book => {
    const exercise = book.draft?.exercises.find(e => e.id === exerciseId);
    if (!exercise) throw new Error('Текущая тренировка не найдена.');
    const last = exercise.sets.at(-1);
    exercise.sets.push({ ...createSet(), plan: last ? clone(last.plan) : { reps: null, kg: null }, suggestedKg: last?.actual.kg ?? last?.suggestedKg ?? null });
  });
}
export function finishWorkout(document, now = new Date().toISOString()) {
  return editLogbook(document, book => {
    if (!book.draft) throw new Error('Нет текущей тренировки.');
    const record = clone(book.draft);
    record.exercises = record.exercises.map(e => ({ ...e, sets: e.sets.filter(isRecordedSet).map(set => { const saved = clone(set); delete saved.suggestedKg; return saved; }) })).filter(e => e.sets.length);
    if (!record.exercises.length) throw new Error('Запишите хотя бы один подход: повторы и вес. Ноль повторений допустим.');
    record.finishedAt = now;
    book.records.push(record); book.draft = null;
  });
}
export function cancelWorkout(document) { return editLogbook(document, book => { book.draft = null; }); }
export function addProgramExercise(document, load, name) {
  return editLogbook(document, book => {
    book.templates.find(t => t.load === load).exercises.push({ id: uid(), name: name.trim(), groups: [], weightMode: 'external', targets: [{ reps: null, kg: null }] });
  });
}

// An additive backup import keeps the active program, all incoming performances,
// and at most one active draft. Existing stable identities win before names.
export function mergeLogbookDiary(current, imported) {
  const incomingLegacy = clone(imported); delete incomingLegacy.logbook;
  const result = appendDocument(current, incomingLegacy);
  const currentBook = readLogbook(current);
  if (!current.logbook && !imported.logbook) {
    const content = book => book.templates.map(t => ({ load: t.load, name: t.name, notes: t.notes ?? null, exercises: t.exercises.map(e => ({ name: e.name, groups: e.groups, weightMode: e.weightMode, notes: e.notes ?? null, targets: e.targets.map(p => ({ reps: p.reps, repsMax: p.repsMax ?? null, kg: p.kg })) })) }));
    // Equivalent unrelated archives need no overlay. Matchable source IDs must
    // be remembered on import so a later local rename cannot lose their link.
    if (!matchLinks(imported, currentBook.templates).length && JSON.stringify(content(currentBook)) === JSON.stringify(content(readLogbook(result)))) return result;
  }
  const book = clone(currentBook);
  const incoming = imported.logbook;
  const sourceExercises = sessions(imported).flatMap(s => s.exercises);
  const addedDocument = { ...result, cycles: result.cycles.slice(current.cycles.length) };
  const addedExercises = sessions(addedDocument).flatMap(s => s.exercises);
  const legacyIds = new Map(sourceExercises.map((e, index) => [e.id, addedExercises[index].id]));
  if (incoming) {
    if (book.draft && incoming.draft) throw new Error('В обоих дневниках есть незавершённая тренировка. Завершите одну или используйте полную замену.');
    const keys = new Map();
    const identities = new Map((book.identities ?? []).map(link => [link.sourceExerciseId, link.exerciseId]));
    const known = new Set([
      ...book.templates.flatMap(t => t.exercises.map(e => e.id)),
      ...book.records.flatMap(r => r.exercises.map(e => e.exerciseId)),
      ...(book.draft?.exercises.map(e => e.exerciseId) ?? []),
      ...book.links.map(link => link.exerciseId),
      ...identities.values()
    ]);
    const resolve = id => identities.get(id) ?? (known.has(id) ? id : null);
    // Exported source aliases also identify a program imported through a third
    // device. Reconcile them before names can select another local identity.
    for (const identity of incoming.identities ?? []) {
      const local = resolve(identity.sourceExerciseId);
      if (local) {
        const previous = keys.get(identity.exerciseId);
        if (previous && previous !== local) throw new Error('Неоднозначная связь импортированных упражнений. Прежний дневник сохранён.');
        keys.set(identity.exerciseId, local);
      }
    }
    for (const template of incoming.templates) {
      const target = book.templates.find(t => t.load === template.load);
      const originals = [...target.exercises];
      const reserved = new Set();
      const occurrences = new Map();
      for (const exercise of template.exercises) {
        const name = canonical(exercise.name); occurrences.set(name, (occurrences.get(name) ?? 0) + 1);
        const local = keys.get(exercise.id) ?? resolve(exercise.id);
        // Reserve established identities before any name fallback can claim them.
        if (local) { keys.set(exercise.id, local); reserved.add(local); }
      }
      for (const exercise of template.exercises) {
        const established = keys.get(exercise.id);
        if (established) {
          // A remembered key may survive only in history after deletion.
          if (!target.exercises.some(e => e.id === established)) target.exercises.push({ ...clone(exercise), id: established });
          continue;
        }
        const names = originals.filter(e => canonical(e.name) === canonical(exercise.name));
        const match = occurrences.get(canonical(exercise.name)) === 1 && names.length === 1 && !reserved.has(names[0].id) ? names[0] : null;
        if (match) { keys.set(exercise.id, match.id); reserved.add(match.id); }
        else { const added = { ...clone(exercise), id: uid() }; target.exercises.push(added); keys.set(exercise.id, added.id); }
      }
    }
    const key = id => { if (!keys.has(id)) keys.set(id, resolve(id) ?? uid()); return keys.get(id); };
    const remember = (source, local) => {
      const previous = identities.get(source);
      if (previous && previous !== local) throw new Error('Неоднозначная связь импортированных упражнений. Прежний дневник сохранён.');
      if (source !== local) identities.set(source, local);
    };
    // Record source IDs even when their first import matched a different local
    // ID by name. Future imports must survive either device renaming the item.
    for (const [source, local] of keys) remember(source, local);
    for (const identity of incoming.identities ?? []) remember(identity.sourceExerciseId, key(identity.exerciseId));
    for (const link of incoming.links) book.links.push({ legacyExerciseId: legacyIds.get(link.legacyExerciseId), exerciseId: key(link.exerciseId) });
    const remap = record => {
      const copy = clone(record); copy.id = uid();
      for (const exercise of copy.exercises) { exercise.id = uid(); exercise.exerciseId = key(exercise.exerciseId); for (const set of exercise.sets) set.id = uid(); }
      return copy;
    };
    book.records.push(...incoming.records.map(remap));
    if (incoming.draft) book.draft = remap(incoming.draft);
    // Historical-only exercise keys are discovered while remapping records.
    for (const [source, local] of keys) remember(source, local);
    if (identities.size) book.identities = [...identities].map(([sourceExerciseId, exerciseId]) => ({ sourceExerciseId, exerciseId }));
  } else {
    const identities = new Map((book.identities ?? []).map(link => [link.sourceExerciseId, link.exerciseId]));
    const known = new Map([...book.links.map(link => [link.legacyExerciseId, link.exerciseId]), ...identities]);
    const matched = new Map(matchLinks(addedDocument, book.templates).map(link => [link.legacyExerciseId, link.exerciseId]));
    for (const source of sourceExercises) {
      const addedId = legacyIds.get(source.id);
      const exerciseId = known.get(source.id) ?? matched.get(addedId);
      if (exerciseId) {
        book.links.push({ legacyExerciseId: addedId, exerciseId });
        if (source.id !== exerciseId) identities.set(source.id, exerciseId);
      }
    }
    if (identities.size) book.identities = [...identities].map(([sourceExerciseId, exerciseId]) => ({ sourceExerciseId, exerciseId }));
  }
  result.logbook = book;
  return editDocument(result, () => {});
}
