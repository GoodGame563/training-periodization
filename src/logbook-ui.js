import { LOADS, parseNumber } from './domain.js';
import { DIFFICULTIES, WEIGHT_MODES, LOGBOOK_LIMITS } from './logbook-schema.js';
import { readLogbook, editLogbook, previousExercise, workoutHistory, startWorkout, updateDraftSet, addDraftSet, finishWorkout, cancelWorkout, addProgramExercise, isRecordedSet } from './logbook.js';

const previousLabels = { light: 'Прошлая лёгкая', medium: 'Прошлая средняя', heavy: 'Прошлая тяжёлая' };
const modes = { external: 'Рабочий вес · кг', additional: 'Дополнительный вес · +кг', assistance: 'Помощь тренажёра · кг помощи', bodyweight: 'Собственный вес · 0 кг дополнительного' };
const shortModes = { external: 'кг', additional: '+кг', assistance: 'кг помощи', bodyweight: 'кг доп.' };
const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const compactDate = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const format = value => value === null || value === undefined ? '—' : number.format(value);
export const workoutDate = workout => workout.finishedAt ? compactDate.format(new Date(workout.finishedAt)) : 'Дата неизвестна · архив';
export const resultLabel = (set, mode = 'external') => `${format(set.actual.kg)} ${shortModes[mode]} × ${format(set.actual.reps)}`;
// Once reps are recorded, a missing actual weight is a visible partial result.
export const suggestedWeight = set => set.actual.reps !== null ? set.actual.kg : set.actual.kg ?? set.suggestedKg ?? set.plan.kg;
export function draftInputPatch(kind, text, visibleKg) {
  const value = parseNumber(text, kind);
  return kind === 'reps' && value !== null ? { reps: value, kg: parseNumber(visibleKg, 'kg') } : { [kind]: value };
}
export function draftCounts(draft) {
  const sets = draft?.exercises.flatMap(e => e.sets) ?? [];
  return { total: sets.length, recorded: sets.filter(isRecordedSet).length, partial: sets.filter(s => !isRecordedSet(s) && Object.values(s.actual).some(v => v !== null)).length };
}

/** Daily workout sheets. All durable writes go through the existing storage boundary. */
export function createLogbookUI(api) {
  const { getDiary, commit, el, button, heading, field, showDialog, confirmAction, nameDialog, showNotice, changeView } = api;
  let difficulty = 'light';
  try { const saved = sessionStorage.getItem('cycle.difficulty.v1'); if (DIFFICULTIES.includes(saved)) difficulty = saved; } catch { /* optional preference */ }
  const book = () => readLogbook(getDiary());
  const apply = (operation, redraw = true) => {
    // Derive the first stable identity map from the same document that rendered the UI.
    // The outer commit clones its argument; deriving there would create unrelated IDs.
    try { const next = operation(getDiary()); return commit(document => Object.assign(document, next), redraw); }
    catch (error) { showNotice(error.message); return false; }
  };
  const choose = load => {
    difficulty = load;
    try { sessionStorage.setItem('cycle.difficulty.v1', load); } catch { /* optional preference */ }
    api.render();
  };
  const loadPicker = () => el('div', { class: 'difficulty-picker', role: 'group', 'aria-label': 'Сложность тренировки' }, DIFFICULTIES.map(load => button(LOADS[load], () => choose(load), `difficulty-button${difficulty === load ? ' selected' : ''}`, { 'aria-pressed': difficulty === load, 'data-load': load })));
  function updateProgress() {
    const counts = draftCounts(book().draft);
    const status = document.querySelector('[data-workout-progress]');
    if (status) status.textContent = `${counts.recorded} из ${counts.total} подходов записано`;
    const finish = document.querySelector('[data-finish-workout]');
    if (finish) finish.disabled = !counts.recorded;
  }
  function draftNumber(exercise, set, kind, index, card) {
    const id = `current-${set.id}-${kind}`;
    const value = kind === 'kg' ? suggestedWeight(set) : set.actual[kind];
    const input = el('input', { id, value: value === null ? '' : String(value).replace('.', ','), type: 'text', inputmode: kind === 'reps' ? 'numeric' : 'decimal', autocomplete: 'off', placeholder: '—', 'aria-label': `${exercise.name}, подход ${index + 1}, ${kind === 'kg' ? shortModes[exercise.weightMode] : kind === 'reps' ? 'повторы' : 'RPE'}`, 'data-current': kind });
    const error = el('span', { id: `${id}-error`, class: 'field-error', 'aria-live': 'polite' });
    input.setAttribute('aria-describedby', error.id);
    input.addEventListener('input', () => {
      try {
        const visibleKg = card.querySelector(`#current-${set.id}-kg`)?.value ?? '';
        const patch = draftInputPatch(kind, input.value, visibleKg);
        if (!apply(document => updateDraftSet(document, exercise.id, set.id, patch), false)) throw new Error('Изменение не принято. Проверьте сообщение о сохранении.');
        input.removeAttribute('aria-invalid'); input.setCustomValidity(''); error.textContent = '';
        const current = book().draft?.exercises.find(e => e.id === exercise.id)?.sets.find(s => s.id === set.id);
        input.closest('.comparison-row')?.classList.toggle('recorded', Boolean(current && isRecordedSet(current)));
        updateProgress();
      } catch (err) {
        input.setAttribute('aria-invalid', 'true'); input.setCustomValidity(err.message); error.textContent = `${err.message} Не сохранено.`;
      }
    });
    return el('div', { class: 'number-field' }, field(kind === 'kg' ? shortModes[exercise.weightMode] : kind === 'reps' ? 'повт.' : 'RPE', input), error);
  }
  function workoutExercise(exercise, index, load) {
    const prior = previousExercise(getDiary(), load, exercise.exerciseId);
    const card = el('article', { class: 'workout-sheet panel', 'data-exercise-id': exercise.id },
      el('header', { class: 'sheet-heading' }, el('span', { class: 'exercise-index' }, index + 1), el('div', {}, el('h2', {}, exercise.name), el('p', { class: 'weight-caption' }, modes[exercise.weightMode]))));
    if (exercise.notes) card.append(el('details', { class: 'workout-note' }, el('summary', {}, 'Ориентир по упражнению'), el('p', {}, exercise.notes)));
    card.append(el('div', { class: 'comparison-heading' }, el('span', { 'aria-hidden': 'true' }, '#'), el('div', {}, el('span', {}, previousLabels[load]), el('small', {}, prior ? workoutDate(prior.workout) : 'Пока нет записи')), el('span', { class: 'current-heading' }, 'Сейчас')));
    const rows = el('div', { class: 'comparison-rows' });
    // Keep all previous working rows visible, even when the current program has fewer sets.
    const count = Math.max(exercise.sets.length, prior?.sets.length ?? 0);
    for (let i = 0; i < count; i++) {
      const set = exercise.sets[i], old = prior?.sets[i];
      const previous = el('div', { class: 'previous-result' }, old ? el('span', {}, resultLabel(old, prior.exercise.weightMode)) : el('span', { class: 'muted' }, '—'));
      if (old?.actual.rpe !== null && old?.actual.rpe !== undefined) previous.append(el('small', {}, `RPE ${format(old.actual.rpe)}`));
      const row = el('div', { class: `comparison-row${set && isRecordedSet(set) ? ' recorded' : ''}`, 'data-current-set': set?.id }, el('span', { class: 'row-index' }, i + 1), previous);
      if (set) {
        row.append(el('div', { class: 'current-result' }, draftNumber(exercise, set, 'kg', i, card), draftNumber(exercise, set, 'reps', i, card)));
      } else row.append(el('div', { class: 'extra-prior muted' }, 'Только в прошлой'));
      rows.append(row);
    }
    card.append(rows);
    if (!prior) card.append(el('p', { class: 'sheet-footnote' }, `Здесь появится результат завершённой ${load === 'light' ? 'лёгкой' : load === 'medium' ? 'средней' : 'тяжёлой'} тренировки`));
    const rpe = el('details', { class: 'workout-note rpe-editor' }, el('summary', {}, 'Оценка усилия · RPE'));
    for (const [i, set] of exercise.sets.entries()) rpe.append(el('div', { class: 'rpe-row' }, el('span', { class: 'muted' }, `Подход ${i + 1}`), draftNumber(exercise, set, 'rpe', i, card)));
    card.append(el('div', { class: 'sheet-actions' }, button('+ Подход', () => {
      if (apply(document => addDraftSet(document, exercise.id))) {
        const added = book().draft.exercises.find(e => e.id === exercise.id).sets.at(-1);
        document.getElementById(`current-${added.id}-reps`)?.focus({ preventScroll: true });
      }
    }, 'text-button', { disabled: exercise.sets.length >= LOGBOOK_LIMITS.sets }), rpe));
    return card;
  }
  function renderWorkout() {
    const current = book(); const draft = current.draft;
    if (draft) {
      const counts = draftCounts(draft);
      const content = el('div', { class: 'logbook-page' }, heading(`${LOADS[draft.load]} тренировка`, dateFormat.format(new Date(draft.startedAt))),
        el('div', { class: 'workout-progress' }, el('span', { 'data-workout-progress': true, role: 'status', 'aria-live': 'polite' }, `${counts.recorded} из ${counts.total} подходов записано`), button('Отменить', () => confirmAction('Отменить тренировку?', 'Только текущая незавершённая запись будет удалена. Программа и завершённая история сохранятся.', () => apply(cancelWorkout), 'Отменить тренировку'), 'text-button danger')),
        el('p', { class: 'workout-help' }, 'Вес предложен из прошлой записи или программы. Введите повторы, чтобы записать подход. 0 — результат, пустое поле — нет записи.'),
        el('div', { class: 'workout-sheets' }, draft.exercises.map((e, i) => workoutExercise(e, i, draft.load))));
      const finish = () => {
        const invalid = document.querySelector('#main input[aria-invalid="true"]');
        if (invalid) { invalid.focus(); invalid.reportValidity(); return; }
        const counts = draftCounts(book().draft);
        const done = () => { if (apply(finishWorkout)) { window.scrollTo({ top: 0 }); document.getElementById('main')?.focus({ preventScroll: true }); showNotice('Тренировка сохранена в истории'); } };
        if (counts.partial) confirmAction('Завершить тренировку?', `Неполных подходов: ${counts.partial}. В историю войдут только ${counts.recorded} подходов с указанными повторениями и весом.`, done, 'Завершить');
        else done();
      };
      content.append(el('div', { class: 'finish-workout' }, button('Завершить тренировку', finish, 'button primary', { disabled: !counts.recorded, 'data-finish-workout': true }), el('p', { class: 'muted' }, 'Записанное сохранится отдельно от программы')));
      return content;
    }
    const template = current.templates.find(t => t.load === difficulty);
    const content = el('div', { class: 'logbook-page' }, heading('Тренировка', 'Выберите сложность и запишите сделанные подходы'), loadPicker());
    content.append(el('section', { class: 'start-workout panel' }, el('div', { class: 'start-heading' }, el('div', {}, el('h2', {}, `${LOADS[difficulty]} тренировка`), el('p', { class: 'muted' }, `${template.exercises.length} упражнений · ${template.exercises.reduce((n, e) => n + e.targets.length, 0)} подходов`)), button('Программа', () => changeView('plan'), 'text-button')),
      template.notes && el('p', { class: 'template-note' }, template.notes),
      button('Начать тренировку', () => apply(document => startWorkout(document, difficulty)), 'button primary', { disabled: !template.exercises.length, 'data-start-workout': true })));
    content.append(el('div', { class: 'program-preview' }, template.exercises.map((e, i) => el('div', { class: 'preview-exercise' }, el('span', { class: 'row-index' }, i + 1), el('div', {}, el('h3', {}, e.name), el('p', { class: 'muted' }, `${e.targets.length} ${e.targets.length === 1 ? 'подход' : e.targets.length < 5 ? 'подхода' : 'подходов'}`))))));
    return content;
  }
  function programEditor(exercise, load) {
    const name = el('input', { id: 'program-exercise-name', value: exercise.name, required: true, maxlength: 120 });
    const mode = el('select', { id: 'program-weight-mode' }, WEIGHT_MODES.map(value => el('option', { value, selected: exercise.weightMode === value }, modes[value])));
    const targets = structuredClone(exercise.targets);
    const rows = el('div', { class: 'target-rows' });
    let addTarget;
    const renderTargets = () => {
      rows.replaceChildren(...targets.map((target, i) => {
        const inputs = [['kg', 'кг'], ['reps', 'От повт.'], ['repsMax', 'До повт.']].map(([kind, label]) => {
          const input = el('input', { id: `target-${i}-${kind}`, value: target[kind] == null ? '' : String(target[kind]).replace('.', ','), type: 'text', inputmode: kind === 'kg' ? 'decimal' : 'numeric', placeholder: '—', 'aria-label': `План, подход ${i + 1}, ${label}` });
          input.addEventListener('input', () => {
            try {
              const value = parseNumber(input.value, kind === 'repsMax' ? 'reps' : kind);
              if (kind === 'repsMax' && value === null) delete target.repsMax; else target[kind] = value;
              input.setCustomValidity(''); input.removeAttribute('aria-invalid');
            } catch (err) { input.setCustomValidity(err.message); input.setAttribute('aria-invalid', 'true'); }
          });
          return field(label, input);
        });
        return el('div', { class: 'target-row' }, el('span', { class: 'row-index' }, i + 1), ...inputs, button('×', () => { targets.splice(i, 1); renderTargets(); }, 'icon-button', { 'aria-label': `Удалить плановый подход ${i + 1}` }));
      }));
      if (addTarget) addTarget.disabled = targets.length >= LOGBOOK_LIMITS.sets;
    };
    addTarget = button('+ Плановый подход', () => { if (targets.length >= LOGBOOK_LIMITS.sets) { showNotice('В упражнении может быть не больше 100 подходов'); return; } targets.push({ reps: null, kg: null }); renderTargets(); }, 'button secondary');
    renderTargets();
    const content = el('div', { class: 'program-dialog' }, field('Название упражнения', name), field('Как учитывать вес', mode), el('p', { class: 'muted' }, 'Цели следующих тренировок. Прошлые записи и текущая тренировка сохранятся.'), rows, addTarget);
    showDialog('Упражнение программы', content, 'Сохранить программу', (_, dialog) => {
      if (!name.value.trim()) { name.setCustomValidity('Введите название'); name.reportValidity(); return; }
      if (targets.some(t => t.repsMax !== undefined && t.repsMax !== null && (t.reps === null || t.repsMax < t.reps))) { showNotice('Верхняя граница повторений должна быть не меньше нижней'); return; }
      if (apply(document => editLogbook(document, next => {
        const item = next.templates.find(t => t.load === load).exercises.find(e => e.id === exercise.id);
        item.name = name.value.trim(); item.weightMode = mode.value; item.targets = targets;
      }))) dialog.close();
    });
    name.addEventListener('input', () => name.setCustomValidity(''));
  }
  function renderProgram() {
    const current = book(); const template = current.templates.find(t => t.load === difficulty);
    const content = el('div', { class: 'logbook-page' }, heading('Программа', 'Настройте упражнения один раз — дальше записывайте только результат'), loadPicker(),
      el('div', { class: 'program-intro' }, el('h2', {}, `${LOADS[difficulty]} тренировка`), el('p', { class: 'muted' }, 'Изменения действуют со следующей тренировки')));
    const reorder = (id, offset) => apply(document => editLogbook(document, next => {
      const exercises = next.templates.find(t => t.load === difficulty).exercises;
      const i = exercises.findIndex(e => e.id === id); const j = i + offset;
      if (j >= 0 && j < exercises.length) [exercises[i], exercises[j]] = [exercises[j], exercises[i]];
    }));
    content.append(el('div', { class: 'program-list' }, template.exercises.map((exercise, index) => el('article', { class: 'program-exercise panel', 'data-program-exercise': exercise.id },
      el('div', { class: 'program-exercise-title' }, el('span', { class: 'exercise-index' }, index + 1), el('div', {}, el('h3', {}, exercise.name), el('p', { class: 'muted' }, modes[exercise.weightMode]))),
      el('p', { class: 'program-target-summary' }, exercise.targets.length ? exercise.targets.map(t => `${format(t.kg)} кг × ${format(t.reps)}${t.repsMax != null ? `–${format(t.repsMax)}` : ''}`).join(' · ') : 'Плановых подходов нет'),
      el('div', { class: 'program-actions' }, button('Изменить', () => programEditor(exercise, difficulty), 'button secondary'),
        button('↑', () => reorder(exercise.id, -1), 'icon-button', { disabled: !index, 'aria-label': `Выше: ${exercise.name}` }), button('↓', () => reorder(exercise.id, 1), 'icon-button', { disabled: index === template.exercises.length - 1, 'aria-label': `Ниже: ${exercise.name}` }),
        button('Удалить', () => confirmAction('Удалить из программы?', `«${exercise.name}» исчезнет из будущих тренировок. Завершённая история и текущая тренировка останутся.`, () => apply(document => editLogbook(document, next => { const t = next.templates.find(t => t.load === difficulty); t.exercises = t.exercises.filter(e => e.id !== exercise.id); })), 'Удалить из программы'), 'text-button danger'))))));
    content.append(button('+ Упражнение', () => nameDialog('Новое упражнение', '', 'Добавить', name => apply(document => addProgramExercise(document, difficulty, name))), 'button secondary add-exercise', { disabled: template.exercises.length >= LOGBOOK_LIMITS.exercises }));
    return content;
  }
  function renderHistory() {
    const records = workoutHistory(getDiary());
    const content = el('div', { class: 'logbook-page' }, heading('История', 'Завершённые тренировки и сохранённые записи'), button('Архив циклов', () => changeView('archive'), 'text-button archive-link'));
    if (!records.length) content.append(el('div', { class: 'panel empty-state' }, el('h2', {}, 'Пока нет завершённых тренировок'), el('p', { class: 'muted' }, 'Начните тренировку и запишите первый подход. Существующий план доступен в программе.')));
    if (records.some(r => r.legacy)) content.append(el('p', { class: 'history-explainer' }, 'У записей архива дата неизвестна. Они идут после датированных тренировок, в обратном порядке исходного дневника. W — разминка, C — тип не уточнён.'));
    for (const record of records) {
      const sets = record.exercises.flatMap(e => e.sets);
      const details = el('details', { class: 'panel logbook-history' }, el('summary', {}, el('span', {}, `${LOADS[record.load]} · ${workoutDate(record)}`), el('small', { class: 'muted' }, `${record.name} · ${sets.length} ${sets.length === 1 ? 'подход' : 'подходов'}`)));
      for (const exercise of record.exercises) details.append(el('div', { class: 'logbook-history-exercise' }, el('h3', {}, exercise.name), el('p', { class: 'weight-caption' }, modes[exercise.weightMode]), exercise.notes && el('p', { class: 'method-note' }, exercise.notes), exercise.sets.length ? exercise.sets.map((set, i) => el('div', { class: 'logbook-history-row' }, el('span', { class: 'muted' }, set.kind === 'warmup' ? `W · разминка ${set.sourceLabel ?? ''}` : set.kind === 'unclassified' ? `C · тип не уточнён ${set.sourceLabel ?? ''}` : `Подход ${set.sourceLabel ?? i + 1}`), el('span', {}, resultLabel(set, exercise.weightMode)), set.actual.rpe !== null && el('small', { class: 'muted' }, `RPE ${format(set.actual.rpe)}`))) : el('p', { class: 'muted' }, 'Значения не указаны в источнике')));
      content.append(details);
    }
    return content;
  }
  return { renderWorkout, renderProgram, renderHistory, updateProgress };
}
