import { validateLogbook } from './logbook-schema.js';
export const VERSION = 1;
export const DAYS = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
export const SHORT_DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const LOADS = { light: 'Лёгкая', medium: 'Средняя', heavy: 'Тяжёлая', custom: 'Своя нагрузка' };
export const GROUPS = ['Ноги', 'Спина', 'Грудь', 'Плечи', 'Бицепс', 'Трицепс', 'Кор'];
export const LIMITS = { cycles: 100, weeks: 104, sessions: 50, exercises: 100, sets: 100, groups: 12 };
export const uid = () => crypto.randomUUID();
const clone = value => structuredClone(value);
const fail = message => { throw new Error(message); };

export function createSet() {
  return { id: uid(), plan: { reps: null, kg: null }, actual: { reps: null, kg: null, rpe: null } };
}
export function createExercise(name = 'Новое упражнение') {
  return { id: uid(), name, groups: [], sets: [createSet()] };
}
export function createSession() {
  return { id: uid(), day: 0, name: 'Тренировка', load: 'custom', exercises: [] };
}
export function createWeek(name = 'Неделя 1') {
  return { id: uid(), name, sessions: [createSession()] };
}
export function createCycle(name) {
  return { id: uid(), name: name.trim(), demo: false, weeks: [createWeek()] };
}
export function cloneWeekPlan(week, name) {
  const result = clone(week);
  result.id = uid();
  result.name = name;
  for (const session of result.sessions) {
    session.id = uid();
    for (const exercise of session.exercises) {
      exercise.id = uid();
      for (const set of exercise.sets) {
        set.id = uid();
        set.actual = { reps: null, kg: null, rpe: null };
      }
    }
  }
  return result;
}

export function createDemo() {
  const cycle = createCycle('Демо · трёхдневный сплит');
  cycle.demo = true;
  const week = cycle.weeks[0];
  week.sessions = [
    { day: 0, name: 'Техника и движение', load: 'light', exercises: [
      ['Приседание с собственным весом', ['Ноги', 'Кор'], 12, 0, 3],
      ['Тяга гантели в наклоне', ['Спина', 'Бицепс'], 12, 10, 3]
    ] },
    { day: 2, name: 'Базовые движения', load: 'medium', exercises: [
      ['Жим гантелей лёжа', ['Грудь', 'Трицепс'], 10, 12, 3],
      ['Выпады', ['Ноги'], 10, 8, 3]
    ] },
    { day: 4, name: 'Силовые подходы', load: 'heavy', exercises: [
      ['Приседание', ['Ноги', 'Кор'], 6, 20, 4],
      ['Тяга верхнего блока', ['Спина', 'Бицепс'], 8, 25, 3]
    ] }
  ].map(session => ({ ...session, id: uid(), exercises: session.exercises.map(([name, groups, reps, kg, count]) => ({
    id: uid(), name, groups, sets: Array.from({ length: count }, () => ({ ...createSet(), plan: { reps, kg } }))
  })) }));
  const second = cloneWeekPlan(week, 'Неделя 2');
  cycle.weeks.push(second);
  return { version: VERSION, cycles: [cycle], selection: { cycleId: cycle.id, weekId: week.id, sessionId: week.sessions[0].id, view: 'workout' } };
}

export function context(document) {
  const cycle = document.cycles.find(item => item.id === document.selection.cycleId);
  const week = cycle?.weeks.find(item => item.id === document.selection.weekId);
  const session = week?.sessions.find(item => item.id === document.selection.sessionId);
  return { cycle, week, session };
}
export function normalizeSelection(document) {
  const selection = document.selection;
  const cycle = document.cycles.find(item => item.id === selection.cycleId) ?? document.cycles[0];
  const week = cycle?.weeks.find(item => item.id === selection.weekId) ?? cycle?.weeks[0];
  const session = week?.sessions.find(item => item.id === selection.sessionId) ?? week?.sessions[0];
  Object.assign(selection, { cycleId: cycle?.id ?? null, weekId: week?.id ?? null, sessionId: session?.id ?? null });
  return document;
}
export function editDocument(document, operation) {
  const result = clone(document);
  operation(result);
  normalizeSelection(result);
  return validateDocument(result);
}

export function parseNumber(text, kind) {
  const raw = String(text).trim().replace(',', '.');
  if (!raw) return null;
  if (!/^\d+(?:\.\d+)?$/.test(raw)) fail('Введите число без знака минус. Можно использовать запятую.');
  const value = Number(raw);
  validateNumber(value, kind, 'Значение');
  return value;
}
function validateNumber(value, kind, path) {
  if (value === null) return;
  const max = kind === 'reps' ? 1000 : kind === 'kg' ? 2000 : 10;
  const min = kind === 'rpe' ? 1 : 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (kind === 'reps' && !Number.isInteger(value))) {
    fail(`${path}: ${kind === 'reps' ? 'целое число' : 'число'} от ${min} до ${max}${kind === 'kg' ? ' кг' : ''}.`);
  }
}

export function validateDocument(document) {
  const ids = new Set();
  function shape(value, keys, path, optional = []) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail(`${path}: ожидается объект.`);
    if (Object.keys(value).length < keys.length || keys.some(key => !Object.hasOwn(value, key)) || Object.keys(value).some(key => !keys.includes(key) && !optional.includes(key))) fail(`${path}: неверные поля.`);
  }
  function text(value, max, path) {
    if (typeof value !== 'string' || !value.trim() || value.length > max) fail(`${path}: нужен текст длиной 1–${max} символов.`);
  }
  function id(value, path) {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) fail(`${path}: неверный ID.`);
    if (ids.has(value)) fail(`${path}: повторный ID.`);
    ids.add(value);
  }
  function list(value, max, path) {
    if (!Array.isArray(value) || value.length > max) fail(`${path}: ожидается список, максимум ${max}.`);
  }
  shape(document, ['version', 'cycles', 'selection'], 'Дневник', ['logbook']);
  const legacyExerciseIds = new Set();
  if (document.version !== VERSION) fail('Неизвестная версия файла. Поддерживается версия 1.');
  list(document.cycles, LIMITS.cycles, 'Циклы');
  for (const [ci, cycle] of document.cycles.entries()) {
    const cp = `Цикл ${ci + 1}`;
    shape(cycle, ['id', 'name', 'demo', 'weeks'], cp);
    id(cycle.id, cp); text(cycle.name, 120, cp);
    if (typeof cycle.demo !== 'boolean') fail(`${cp}: неверная отметка демо.`);
    list(cycle.weeks, LIMITS.weeks, `${cp}, недели`);
    for (const [wi, week] of cycle.weeks.entries()) {
      const wp = `${cp}, неделя ${wi + 1}`;
      shape(week, ['id', 'name', 'sessions'], wp); id(week.id, wp); text(week.name, 120, wp);
      list(week.sessions, LIMITS.sessions, `${wp}, тренировки`);
      for (const [si, session] of week.sessions.entries()) {
        const sp = `${wp}, тренировка ${si + 1}`;
        shape(session, ['id', 'day', 'name', 'load', 'exercises'], sp, ['notes']);
        if (Object.hasOwn(session, 'notes')) text(session.notes, 4000, `${sp}, заметки`);
        id(session.id, sp); text(session.name, 120, sp);
        if (!Number.isInteger(session.day) || session.day < 0 || session.day > 6) fail(`${sp}: неверный день.`);
        if (typeof session.load !== 'string' || !Object.hasOwn(LOADS, session.load)) fail(`${sp}: неверная нагрузка.`);
        list(session.exercises, LIMITS.exercises, `${sp}, упражнения`);
        for (const [ei, exercise] of session.exercises.entries()) {
          const ep = `${sp}, упражнение ${ei + 1}`;
          shape(exercise, ['id', 'name', 'groups', 'sets'], ep, ['notes', 'weightMode']);
          if (Object.hasOwn(exercise, 'notes')) text(exercise.notes, 4000, `${ep}, заметки`);
          if (Object.hasOwn(exercise, 'weightMode') && !['external', 'additional', 'assistance', 'bodyweight'].includes(exercise.weightMode)) fail(`${ep}: неверный способ учёта веса.`);
          id(exercise.id, ep); legacyExerciseIds.add(exercise.id); text(exercise.name, 120, ep);
          list(exercise.groups, LIMITS.groups, `${ep}, мышцы`);
          exercise.groups.forEach(group => text(group, 40, `${ep}, группа`));
          if (new Set(exercise.groups).size !== exercise.groups.length) fail(`${ep}: группы мышц повторяются.`);
          list(exercise.sets, LIMITS.sets, `${ep}, подходы`);
          for (const [index, set] of exercise.sets.entries()) {
            const p = `${ep}, подход ${index + 1}`;
            shape(set, ['id', 'plan', 'actual'], p, ['kind', 'sourceLabel']);
            if (Object.hasOwn(set, 'kind') && !['working', 'warmup', 'unclassified'].includes(set.kind)) fail(`${p}: неверный вид подхода.`);
            if (Object.hasOwn(set, 'sourceLabel')) text(set.sourceLabel, 40, `${p}, метка источника`);
            id(set.id, p);
            shape(set.plan, ['reps', 'kg'], `${p}, план`, ['repsMax']);
            if (Object.hasOwn(set.plan, 'repsMax')) {
              validateNumber(set.plan.repsMax, 'reps', `${p}, максимум повторений`);
              if (set.plan.repsMax !== null && (set.plan.reps === null || set.plan.repsMax < set.plan.reps)) fail(`${p}: максимум повторений меньше минимума.`);
            }
            shape(set.actual, ['reps', 'kg', 'rpe'], `${p}, факт`);
            for (const kind of ['reps', 'kg']) {
              validateNumber(set.plan[kind], kind, `${p}, план`);
              validateNumber(set.actual[kind], kind, `${p}, факт`);
            }
            validateNumber(set.actual.rpe, 'rpe', `${p}, RPE`);
          }
        }
      }
    }
  }
  if (Object.hasOwn(document, 'logbook')) validateLogbook(document.logbook, ids, legacyExerciseIds);
  shape(document.selection, ['cycleId', 'weekId', 'sessionId', 'view'], 'Выбор');
  if (!['workout', 'plan', 'history', 'backup'].includes(document.selection.view)) fail('Неверное представление.');
  const { cycle, week, session } = context(document);
  if ((document.selection.cycleId !== null && !cycle) || (document.selection.weekId !== null && !week) || (document.selection.sessionId !== null && !session)) fail('Выбранный контекст отсутствует в дневнике.');
  if ((!cycle && document.selection.weekId !== null) || (!week && document.selection.sessionId !== null)) fail('Неверная вложенность выбора.');
  if ((document.cycles.length && !cycle) || (cycle?.weeks.length && !week) || (week?.sessions.length && !session)) fail('В дневнике не указан выбранный цикл, неделя или тренировка.');
  return document;
}

export function isPlanned(set) { return (set.kind === undefined || set.kind === 'working') && set.plan.reps !== null && set.plan.reps > 0 && set.plan.kg !== null; }
export function isCompleted(set) { return (set.kind === undefined || set.kind === 'working') && set.actual.reps !== null && set.actual.reps > 0 && set.actual.kg !== null; }
export function weekSummary(week) {
  const groups = new Map();
  let planned = 0, completed = 0, planVolume = 0, actualVolume = 0;
  for (const session of week?.sessions ?? []) for (const exercise of session.exercises) for (const set of exercise.sets) {
    const p = isPlanned(set) ? 1 : 0, a = isCompleted(set) ? 1 : 0;
    planned += p; completed += a;
    if (p && exercise.weightMode !== 'assistance') planVolume += set.plan.reps * set.plan.kg;
    if (a && exercise.weightMode !== 'assistance') actualVolume += set.actual.reps * set.actual.kg;
    for (const group of exercise.groups) {
      const item = groups.get(group) ?? { name: group, planned: 0, completed: 0 };
      item.planned += p; item.completed += a; groups.set(group, item);
    }
  }
  return { planned, completed, planVolume, actualVolume, groups: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru')) };
}

// Add imported cycles without changing any existing records. Always regenerate IDs
// so the same backup can be added safely even when it came from this diary.
export function appendDocument(current, imported) {
  validateDocument(imported);
  if (imported.logbook) fail('Для дневника с журналом используйте импорт с сохранением журнала.');
  return editDocument(current, next => {
    const cycles = structuredClone(imported.cycles);
    for (const cycle of cycles) {
      cycle.id = uid();
      for (const week of cycle.weeks) {
        week.id = uid();
        for (const session of week.sessions) {
          session.id = uid();
          for (const exercise of session.exercises) {
            exercise.id = uid();
            for (const set of exercise.sets) set.id = uid();
          }
        }
      }
    }
    next.cycles.push(...cycles);
    if (cycles.length) Object.assign(next.selection, { cycleId: cycles[0].id, weekId: cycles[0].weeks[0]?.id ?? null, sessionId: cycles[0].weeks[0]?.sessions[0]?.id ?? null, view: 'workout' });
  });
}
