import { mutateArchive } from './archive-ui.js';
import { createLogbookUI } from './logbook-ui.js';
import { createPersonalProgram } from './personal-program.js';
import { DAYS, SHORT_DAYS, LOADS, GROUPS, LIMITS, createCycle, createWeek, createSession, createExercise, createSet, cloneWeekPlan, context, editDocument, parseNumber, weekSummary, isCompleted, appendDocument } from './domain.js';
import { MAX_FILE_BYTES, createSnapshot, createStorageClient, StorageConflictError, saveSelection, restoreSelection, serializeDocument, prepareImport, prepareImportCandidate } from './storage.js';

const $ = selector => document.querySelector(selector);
const storage = { getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) };
const selectionStorage = { getItem: key => sessionStorage.getItem(key), setItem: (key, value) => sessionStorage.setItem(key, value) };
const storageClient = createStorageClient(storage);
const loaded = storageClient.loaded;
let acceptedSelection = { ...loaded.document.selection };
let diary = restoreSelection(selectionStorage, loaded.document);
let storageError = loaded.error;
let recovery = Boolean(loaded.recovery);
let originalRaw = loaded.raw;
let conflict = false;
let editVersion = 0;
let pendingWrites = 0;
let dirty = false;
let hasSaved = loaded.source !== null && !recovery;
let noticeTimer;
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const format = value => value === null ? '—' : number.format(value);
const views = [ ['workout', 'Тренировка'], ['plan', 'Программа'], ['history', 'История'], ['backup', 'Копия'] ];
let screen = 'workout';
try { const saved = sessionStorage.getItem('cycle.screen.v2'); if (['workout', 'plan', 'history', 'backup', 'archive', 'archive-stats'].includes(saved)) screen = saved; } catch { /* optional navigation preference */ }
const logbook = createLogbookUI({ getDiary: () => diary, commit, el, button, heading, field, showDialog, confirmAction, nameDialog, showNotice, changeView, render });
const paths = {
  workout: 'M4 8v8m4-11v14m8-14v14m4-11v8M8 12h8',
  plan: 'M8 4H5v16h14V4h-3M9 3h6v4H9zM8 12h8m-8 4h5',
  history: 'M4 20h16M7 16V9m5 7V4m5 12v-5',
  backup: 'M5 15v5h14v-5M12 16V4m-4 4 4-4 4 4'
};

function el(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) element.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'class') element.className = value;
    else if (key === 'value') element.value = value;
    else if (key === 'checked') element.checked = value;
    else element.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) if (child !== null && child !== undefined && child !== false) element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return element;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
  const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', paths[name]); svg.append(path); return svg;
}
function button(label, action, className = 'button', attrs = {}) { return el('button', { type: 'button', class: className, onclick: action, ...attrs }, label); }
function heading(title, subtitle, action) { return el('div', { class: 'page-heading' }, el('div', {}, el('h1', {}, title), subtitle && el('p', { class: 'muted' }, subtitle)), action); }
function showNotice(message) {
  clearTimeout(noticeTimer); $('#notice').textContent = message; $('#notice').hidden = false;
  noticeTimer = setTimeout(() => { $('#notice').hidden = true; }, 4500);
}
function download(text, filename, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = el('a', { href: url, download: filename }); document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportDiary() {
  try {
    download(serializeDocument(createSnapshot(diary, acceptedSelection)), `cycle-backup-${new Date().toISOString().slice(0, 10)}.json`);
    showNotice('Резервная копия подготовлена');
  } catch (error) { showNotice(error.message); }
}
function updateStorageUI() {
  const status = $('#save-status');
  status.textContent = storageError ? 'Не сохранено' : pendingWrites ? 'Сохранение…' : dirty ? 'Черновик в памяти' : hasSaved ? 'Сохранено на устройстве' : 'Готово к записи'; status.classList.toggle('error-text', Boolean(storageError));
  const alert = $('#storage-alert'); alert.replaceChildren(); alert.hidden = !storageError;
  if (!storageError) return;
  alert.append(el('div', {}, el('strong', {}, conflict ? 'Конфликт с другой вкладкой' : recovery ? 'Автосохранение приостановлено' : 'Не удалось сохранить изменения'), el('p', {}, storageError)), el('div', { class: 'actions' }, button('Экспорт текущих записей', exportDiary, 'button small'), conflict ? button('Перечитать сохранённые записи', () => showDialog('Перечитать сохранённый дневник?', el('p', { class: 'dialog-copy' }, 'Черновик этой вкладки будет заменён сохранённой версией. Сначала экспортируйте его, если хотите оставить свои правки.'), 'Перечитать записи', (form, dialog) => withLockedDialog(form, dialog, async () => {
    const result = await storageClient.reload();
    acceptedSelection = { ...result.document.selection };
    diary = restoreSelection(selectionStorage, result.document);
    recovery = Boolean(result.recovery); originalRaw = result.raw; storageError = result.error;
    conflict = false; dirty = false; hasSaved = result.source !== null && !recovery;
    dialog.close(); render();
  })), 'button small secondary') : button('Повторить сохранение', () => {
    const retry = () => { recovery = false; persist(); };
    if (recovery) confirmAction('Сохранить текущий дневник?', 'Это заменит недоступную запись в браузере текущими данными. Сначала можно скачать исходную запись.', retry, 'Сохранить и заменить'); else retry();
  }, 'button small secondary')));
  if (typeof originalRaw === 'string') alert.append(button('Скачать исходную запись', () => download(originalRaw, 'cycle-recovery-original.json'), 'text-button'));
}
async function persist() {
  if (recovery) { updateStorageUI(); return; }
  const version = editVersion;
  pendingWrites++;
  updateStorageUI();
  try {
    await storageClient.save(createSnapshot(diary, acceptedSelection));
    hasSaved = true;
    if (version === editVersion) { dirty = false; storageError = null; }
  } catch (error) {
    conflict = error instanceof StorageConflictError;
    storageError = `Записи остаются в открытом приложении. Скачайте копию перед закрытием. Причина: ${error.message}`;
  } finally { pendingWrites--; }
  updateStorageUI();
}
function commit(operation, redraw = true) {
  try {
    const next = editDocument(diary, operation);
    const snapshot = createSnapshot(next, acceptedSelection);
    serializeDocument(snapshot);
    acceptedSelection = snapshot.selection;
    diary = next;
  }
  catch (error) { showNotice(error.message); return false; }
  editVersion++; dirty = true;
  saveSelection(selectionStorage, diary);
  persist();
  if (redraw) render(); else { updateLiveCounts(); logbook.updateProgress(); }
  return true;
}
// Archive deletion and its reference cleanup are validated and saved atomically.
function commitArchive(operation) { return commit(document => mutateArchive(document, operation)); }
function navigate(operation) {
  try { diary = editDocument(diary, operation); }
  catch (error) { showNotice(error.message); return false; }
  saveSelection(selectionStorage, diary);
  render();
  return true;
}
function currentIn(document) { return context(document); }
function changeView(view) {
  screen = view;
  try { sessionStorage.setItem('cycle.screen.v2', view); } catch { /* optional navigation preference */ }
  render();
  window.scrollTo({ top: 0 }); $('#main').focus({ preventScroll: true });
}
function showDialog(title, content, submitLabel, submit) {
  const dialog = $('#dialog'); const opener = document.activeElement;
  const cancel = () => dialog.close();
  const form = el('form', { method: 'dialog', onsubmit: event => { event.preventDefault(); if (form.reportValidity()) submit(form, dialog); } },
    el('h2', { id: 'dialog-title' }, title), content,
    el('div', { class: 'dialog-actions' }, button('Отмена', cancel, 'button secondary'), el('button', { type: 'submit', class: 'button primary' }, submitLabel)));
  dialog.replaceChildren(form); dialog.showModal();
  dialog.addEventListener('close', () => { if (opener?.isConnected) opener.focus({ preventScroll: true }); }, { once: true });
}
async function withLockedDialog(form, dialog, operation) {
  // A confirmed asynchronous replacement must finish before another input can
  // create a draft from the old document. Keep cancellation available until submit.
  const preventCancel = event => event.preventDefault();
  dialog.addEventListener('cancel', preventCancel);
  form.querySelectorAll('button').forEach(button => { button.disabled = true; });
  try { await operation(); }
  finally {
    dialog.removeEventListener('cancel', preventCancel);
    form.querySelectorAll('button').forEach(button => { button.disabled = false; });
  }
}
function confirmAction(title, message, action, label = 'Удалить') {
  showDialog(title, el('p', { class: 'dialog-copy' }, message), label, (_, dialog) => { dialog.close(); action(); });
}
function nameDialog(title, initial, label, action) {
  const input = el('input', { id: 'new-name', name: 'name', value: initial, required: true, maxlength: 120, autocomplete: 'off', autofocus: true });
  showDialog(title, el('label', { class: 'field', for: 'new-name' }, 'Название', input), label, (_, dialog) => {
    if (!input.value.trim()) { input.setCustomValidity('Введите название'); input.reportValidity(); return; }
    if (action(input.value.trim()) !== false) dialog.close();
  });
  input.addEventListener('input', () => input.setCustomValidity(''));
}
function options(items, selected) {
  return items.map(([value, label]) => el('option', { value, selected: value === selected }, label));
}
function field(label, input, help) { return el('label', { class: 'field', for: input.id }, el('span', {}, label), input, help && el('span', { class: 'field-help' }, help)); }
function editableText(id, label, value, onChange, { max = 120, help, groups = false } = {}) {
  const input = el('input', { id, value, maxlength: max, autocomplete: 'off' });
  const error = el('span', { id: `${id}-error`, class: 'field-error', 'aria-live': 'polite' });
  input.setAttribute('aria-describedby', error.id);
  input.addEventListener('input', () => {
    let text = input.value.trim();
    try {
      if (!groups && !text) throw new Error('Введите название');
      if (groups) {
        const list = text ? [...new Set(text.split(',').map(item => item.trim()).filter(Boolean))] : [];
        if (list.length > LIMITS.groups || list.some(item => item.length > 40)) throw new Error('До 12 групп, название каждой — до 40 символов');
        text = list;
      }
      input.setCustomValidity(''); input.removeAttribute('aria-invalid'); error.textContent = '';
      onChange(text);
    } catch (err) { input.setCustomValidity(err.message); input.setAttribute('aria-invalid', 'true'); error.textContent = `${err.message}. Изменение не сохранено.`; }
  });
  return el('div', {}, field(label, input, help), error);
}

function renderContext() {
  const { cycle, week, session } = context(diary);
  const cycleSelect = el('select', { id: 'cycle-select', onchange: event => navigate(document => { document.selection.cycleId = event.target.value; document.selection.weekId = null; document.selection.sessionId = null; }) }, options(diary.cycles.map(item => [item.id, item.name]), cycle?.id));
  const cycleRow = el('div', { class: 'cycle-row' }, field('Цикл', cycleSelect), button('+ Цикл', () => nameDialog('Новый цикл', '', 'Создать цикл', name => commit(document => { const cycle = createCycle(name); document.cycles.push(cycle); Object.assign(document.selection, { cycleId: cycle.id, weekId: null, sessionId: null }); })), 'button secondary', { disabled: diary.cycles.length >= LIMITS.cycles, 'data-testid': 'add-cycle' }));
  const block = el('section', { class: 'context-panel', 'aria-label': 'Цикл, неделя и тренировка' }, cycleRow);
  if (!cycle) return block;
  const weeks = el('div', { class: 'week-strip', 'aria-label': 'Недели цикла' }, cycle.weeks.map((item, index) => button(el('span', {}, el('span', { class: 'week-index' }, String(index + 1).padStart(2, '0')), el('span', { class: 'week-label' }, item.name)), () => navigate(document => { document.selection.weekId = item.id; document.selection.sessionId = null; }), `week-button${week?.id === item.id ? ' selected' : ''}`, { 'aria-pressed': week?.id === item.id, 'aria-label': item.name })), button('+ Неделя', () => commit(document => { const { cycle } = currentIn(document); const week = createWeek(`Неделя ${cycle.weeks.length + 1}`); cycle.weeks.push(week); document.selection.weekId = week.id; document.selection.sessionId = null; }), 'week-add', { disabled: cycle.weeks.length >= LIMITS.weeks, 'data-testid': 'add-week' }));
  block.append(weeks);
  if (cycle.demo) block.append(el('p', { class: 'demo-note' }, 'Демо · редактируемый шаблон Пн / Ср / Пт. Это пример, а не ваша личная программа.'));
  if (week) {
    const sessionSelect = el('select', { id: 'session-select', onchange: event => navigate(document => { document.selection.sessionId = event.target.value; }) }, options(week.sessions.map(item => [item.id, `${SHORT_DAYS[item.day]} · ${item.name}`]), session?.id));
    block.append(el('div', { class: 'session-row' }, field('Тренировка', sessionSelect), session && el('span', { class: `load-label ${session.load}`, id: 'session-load' }, LOADS[session.load])));
  }
  return block;
}

function renderPlanTools() {
  const { cycle, week, session } = context(diary);
  if (!cycle) return null;
  const tools = el('details', { class: 'panel settings', open: !week || !session }, el('summary', {}, 'Настроить цикл и сплит'));
  const body = el('div', { class: 'settings-body' }); tools.append(body);
  body.append(editableText('cycle-name', 'Название цикла', cycle.name, value => commit(document => { currentIn(document).cycle.name = value; }, false)));
  if (week) {
    body.append(editableText('week-name', 'Название недели', week.name, value => commit(document => { currentIn(document).week.name = value; }, false)));
    body.append(el('div', { class: 'actions' }, button('Копировать план недели', () => commit(document => {
      const { cycle, week } = currentIn(document); const next = cloneWeekPlan(week, `Неделя ${cycle.weeks.length + 1}`); cycle.weeks.push(next); document.selection.weekId = next.id; document.selection.sessionId = null;
    }), 'button secondary', { disabled: cycle.weeks.length >= LIMITS.weeks }), button('Удалить неделю', () => confirmAction('Удалить выбранную неделю?', `«${week.name}» и её записи будут удалены только из этого цикла.`, () => commitArchive(document => { const { cycle, week } = currentIn(document); cycle.weeks = cycle.weeks.filter(item => item.id !== week.id); })), 'text-button danger')));
    body.append(el('p', { class: 'field-help' }, 'Копируется только план. Факт новой недели будет пустым.'));
  }
  if (session) {
    body.append(el('hr'), editableText('session-name', 'Название тренировки', session.name, value => commit(document => { currentIn(document).session.name = value; }, false)));
    const day = el('select', { id: 'session-day', onchange: event => commit(document => { currentIn(document).session.day = Number(event.target.value); }, false) }, options(DAYS.map((label, index) => [String(index), label]), String(session.day)));
    const load = el('select', { id: 'load-select', onchange: event => { commit(document => { currentIn(document).session.load = event.target.value; }, false); const tag = $('#session-load'); if (tag) { tag.textContent = LOADS[event.target.value]; tag.className = `load-label ${event.target.value}`; } } }, options(Object.entries(LOADS), session.load));
    body.append(el('div', { class: 'two-fields' }, field('День', day), field('Нагрузка', load)), button('Удалить тренировку', () => confirmAction('Удалить тренировку?', `«${session.name}» и её подходы будут удалены только из выбранной недели.`, () => commitArchive(document => { const { week, session } = currentIn(document); week.sessions = week.sessions.filter(item => item.id !== session.id); })), 'text-button danger'));
  }
  if (week) body.append(button('+ Тренировка', () => commit(document => { const { week } = currentIn(document); const session = createSession(); week.sessions.push(session); document.selection.sessionId = session.id; }), 'button secondary', { disabled: week.sessions.length >= LIMITS.sessions }));
  body.append(el('hr'), button('Удалить цикл', () => confirmAction('Удалить цикл целиком?', `Все недели цикла «${cycle.name}» будут удалены. Остальные циклы сохранятся.`, () => commitArchive(document => { const { cycle } = currentIn(document); document.cycles = document.cycles.filter(item => item.id !== cycle.id); })), 'text-button danger'));
  return tools;
}

function numericField(exerciseId, setId, side, kind, value, index) {
  const id = `${setId}-${side}-${kind}`;
  const labels = { reps: 'Повт.', repsMax: 'До повт.', kg: 'кг', rpe: 'RPE' };
  const input = el('input', { id, value: value === null ? '' : String(value).replace('.', ','), type: 'text', inputmode: ['reps', 'repsMax'].includes(kind) ? 'numeric' : 'decimal', autocomplete: 'off', placeholder: '—', 'aria-label': `${side === 'plan' ? 'План' : 'Факт'}, ${labels[kind]}, подход ${index + 1}`, 'data-side': side, 'data-kind': kind });
  const error = el('span', { id: `${id}-error`, class: 'field-error' }); input.setAttribute('aria-describedby', error.id);
  input.addEventListener('input', () => {
    try {
      const value = parseNumber(input.value, kind === 'repsMax' ? 'reps' : kind);
      input.removeAttribute('aria-invalid'); input.setCustomValidity(''); error.textContent = '';
      const saved = commit(document => {
        const exercise = currentIn(document).session.exercises.find(item => item.id === exerciseId);
        const set = exercise.sets.find(item => item.id === setId);
        if (side === 'plan' && kind === 'repsMax' && value === null) delete set.plan.repsMax;
        else set[side][kind] = value;
      }, false);
      if (!saved) throw new Error('Значение не принято. Проверьте диапазон повторений.');
      const set = context(diary).session.exercises.find(item => item.id === exerciseId).sets.find(item => item.id === setId);
      input.closest('.set-entry')?.classList.toggle('completed', isCompleted(set));
    } catch (err) {
      input.setAttribute('aria-invalid', 'true'); input.setCustomValidity(err.message); error.textContent = `${err.message} Не сохранено.`;
    }
  });
  return el('div', { class: 'number-field' }, field(labels[kind], input), error);
}
function renderSet(exercise, set, index) {
  const valueGroup = side => el('fieldset', { class: `set-group ${side}` }, el('legend', {}, side === 'plan' ? 'План' : 'Факт'), el('div', { class: 'pair' }, numericField(exercise.id, set.id, side, 'reps', set[side].reps, index), numericField(exercise.id, set.id, side, 'kg', set[side].kg, index)), side === 'plan' ? numericField(exercise.id, set.id, side, 'repsMax', set.plan.repsMax ?? null, index) : null);
  return el('div', { class: `set-entry${isCompleted(set) ? ' completed' : ''}`, 'data-set-id': set.id },
    el('div', { class: 'set-top' }, el('span', { class: 'set-number' }, `${set.kind === 'warmup' ? 'Разминка' : set.kind === 'unclassified' ? 'Тип не уточнён' : 'Подход'} ${set.sourceLabel ?? index + 1}`), button('×', () => confirmAction('Удалить подход?', `Подход ${index + 1} с планом и фактом будет удалён из «${exercise.name}».`, () => commit(document => {
      const selected = currentIn(document).session.exercises.find(item => item.id === exercise.id); selected.sets = selected.sets.filter(item => item.id !== set.id);
    })), 'icon-button', { 'aria-label': `Удалить подход ${index + 1} в упражнении ${exercise.name}` })),
    el('div', { class: 'set-values' }, valueGroup('plan'), valueGroup('actual')),
    el('details', { class: 'rpe-details', open: set.actual.rpe !== null }, el('summary', {}, set.actual.rpe === null ? 'Оценка усилия · RPE' : `RPE · ${format(set.actual.rpe)}`), el('div', { class: 'rpe-input' }, numericField(exercise.id, set.id, 'actual', 'rpe', set.actual.rpe, index), el('span', { class: 'field-help' }, 'Необязательно · от 1 до 10'))));
}
function renderExercise(exercise, index) {
  const card = el('article', { class: 'panel exercise-card', 'data-exercise-id': exercise.id },
    el('div', { class: 'exercise-heading' }, el('span', { class: 'exercise-index' }, String(index + 1).padStart(2, '0')), el('div', {}, el('h3', {}, exercise.name), el('p', { class: 'muscles' }, exercise.groups.length ? exercise.groups.join(' · ') : 'Группы мышц не назначены'))));
  const weightMode = el('select', { id: `${exercise.id}-weight-mode` }, ...[['external', 'Рабочий вес'], ['additional', 'Дополнительный вес (+кг)'], ['assistance', 'Помощь тренажёра (кг помощи)'], ['bodyweight', 'Собственный вес (0 кг дополнительного)']].map(([value, label]) => el('option', { value, selected: (exercise.weightMode ?? 'external') === value }, label)));
  weightMode.addEventListener('change', () => commit(document => { currentIn(document).session.exercises.find(item => item.id === exercise.id).weightMode = weightMode.value; }));
  const settings = el('details', { class: 'exercise-settings' }, el('summary', {}, 'Название и мышцы'), el('div', { class: 'settings-body' }, field('Как учитывать вес', weightMode),
    editableText(`${exercise.id}-name`, 'Упражнение', exercise.name, value => { commit(document => { currentIn(document).session.exercises.find(item => item.id === exercise.id).name = value; }, false); card.querySelector('h3').textContent = value; }),
    editableText(`${exercise.id}-groups`, 'Группы мышц через запятую', exercise.groups.join(', '), value => { commit(document => { currentIn(document).session.exercises.find(item => item.id === exercise.id).groups = value; }, false); card.querySelector('.muscles').textContent = value.length ? value.join(' · ') : 'Группы мышц не назначены'; }, { max: 500, groups: true, help: `Например: ${GROUPS.slice(0, 4).join(', ')}. Можно указать свои.` }),
    button('Удалить упражнение', () => confirmAction('Удалить упражнение?', `«${exercise.name}» и его подходы будут удалены только из выбранной тренировки.`, () => commitArchive(document => { const { session } = currentIn(document); session.exercises = session.exercises.filter(item => item.id !== exercise.id); })), 'text-button danger')));
  const weightLabels = { external: 'Рабочий вес', additional: 'Дополнительный вес · +кг', assistance: 'Помощь тренажёра · кг помощи (не поднятый вес)', bodyweight: 'Собственный вес · 0 кг дополнительного веса' };
  if (exercise.weightMode || exercise.notes) card.append(el('p', { class: 'method-note' }, [weightLabels[exercise.weightMode], exercise.notes].filter(Boolean).join('. ')));
  card.append(settings, el('div', { class: 'sets-list' }, exercise.sets.map((set, index) => renderSet(exercise, set, index))), button('+ Подход', () => {
    let id;
    if (commit(document => { const item = currentIn(document).session.exercises.find(item => item.id === exercise.id); const set = createSet(); const last = item.sets.at(-1); if (last) set.plan = { ...last.plan }; id = set.id; item.sets.push(set); })) {
      const target = document.getElementById(`${id}-${diary.selection.view === 'plan' ? 'plan' : 'actual'}-reps`); target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'nearest' });
    }
  }, 'button add-set', { disabled: exercise.sets.length >= LIMITS.sets, 'data-testid': 'add-set' }));
  return card;
}

function updateLiveCounts() {
  const { cycle, week, session } = context(diary); const totals = weekSummary(week);
  const cycleOption = $('#cycle-select')?.selectedOptions[0];
  if (cycleOption && cycle) cycleOption.textContent = cycle.name;
  const sessionOption = $('#session-select')?.selectedOptions[0];
  if (sessionOption && session) sessionOption.textContent = `${SHORT_DAYS[session.day]} · ${session.name}`;
  const title = $('.session-heading h2');
  if (title && session) title.textContent = `${SHORT_DAYS[session.day]} · ${session.name}`;
  const weekLabel = $('.week-button.selected .week-label');
  if (weekLabel && week) { weekLabel.textContent = week.name; weekLabel.closest('button').setAttribute('aria-label', week.name); }
  for (const node of document.querySelectorAll('[data-live]')) {
    const key = node.dataset.live;
    if (key === 'session-count') {
      const sets = (session?.exercises.flatMap(item => item.sets) ?? []).filter(set => set.kind === undefined || set.kind === 'working');
      node.textContent = `${sets.filter(isCompleted).length} из ${sets.length} рабочих подходов с фактом`;
    } else node.textContent = format(totals[key]);
  }
}
function quickSummary() {
  const { week } = context(diary); const totals = weekSummary(week);
  return el('aside', { class: 'workout-aside' }, el('section', { class: 'panel summary-panel' }, el('h2', {}, 'За выбранную неделю'), el('dl', { class: 'quick-stats' },
    el('div', {}, el('dt', {}, 'Подходы · план'), el('dd', { 'data-live': 'planned' }, format(totals.planned))), el('div', {}, el('dt', {}, 'Подходы · факт'), el('dd', { 'data-live': 'completed' }, format(totals.completed)))), button('Смотреть нагрузку', () => changeView('history'), 'text-button')),
    el('div', { class: 'quiet-note' }, el('h3', {}, 'Вес — рабочий'), el('p', {}, 'Укажите вес так, как вы его учитываете в упражнении. 0 кг — собственный вес; пустое поле — нет записи.'), el('p', {}, 'Сравнивайте подходы одного упражнения с одинаковым способом учёта веса.')));
}
function renderWorkout() {
  const { cycle, week, session } = context(diary); const plan = true;
  const content = el('div', {}, heading('Архив циклов', 'Прежние недели, план и факт — без изменений'), renderContext());
  if (!cycle) { content.append(emptyState('Начните с нового цикла', 'Создайте цикл, затем добавьте недели и упражнения.')); return content; }
  if (plan || !week || !session) content.append(renderPlanTools());
  if (!week || !session) { content.append(emptyState(week ? 'В этой неделе пока нет тренировок' : 'В этом цикле пока нет недель', 'Добавьте запись с помощью настроек выше.')); return content; }
  const addExercise = () => nameDialog('Добавить упражнение', '', 'Добавить упражнение', name => {
    let id;
    const done = commit(document => { const exercise = createExercise(name); id = exercise.id; currentIn(document).session.exercises.push(exercise); });
    if (done) requestAnimationFrame(() => document.querySelector(`[data-exercise-id="${id}"]`)?.scrollIntoView({ block: 'nearest' }));
    return done;
  });
  content.append(el('div', { class: 'session-heading' }, el('div', {}, el('h2', {}, `${SHORT_DAYS[session.day]} · ${session.name}`), el('p', { class: 'muted', 'data-live': 'session-count' }, `${session.exercises.flatMap(item => item.sets).filter(isCompleted).length} из ${session.exercises.flatMap(item => item.sets).filter(set => set.kind === undefined || set.kind === 'working').length} рабочих подходов с фактом`)), !plan && button('Изменить сплит', () => changeView('archive'), 'text-button')));
  if (session.notes) content.append(el('p', { class: 'method-note' }, session.notes));
  const list = el('div', { class: 'exercise-list' }, session.exercises.length ? session.exercises.map(renderExercise) : emptyState('Добавьте первое упражнение', 'Назовите упражнение, укажите группы мышц и заполните план. Факт можно записать на тренировке.'), button('+ Упражнение', addExercise, 'button primary add-exercise', { disabled: session.exercises.length >= LIMITS.exercises, 'data-testid': 'add-exercise' }));
  content.append(el('div', { class: 'workspace-grid' }, list, quickSummary())); return content;
}
function emptyState(title, message) { return el('div', { class: 'empty-state panel' }, el('h2', {}, title), el('p', { class: 'muted' }, message)); }

function renderHistory() {
  const content = el('div', {}, heading('История и нагрузка', 'Справка по выбранной неделе'), renderContext());
  const { week } = context(diary); if (!week) { content.append(emptyState('Выберите неделю', 'Создайте цикл и неделю в разделе «План».')); return content; }
  const totals = weekSummary(week);
  content.append(el('div', { class: 'history-stats panel' }, el('div', {}, el('span', { class: 'muted' }, 'Подходы · план / факт'), el('strong', {}, `${format(totals.planned)} / ${format(totals.completed)}`)), el('div', {}, el('span', { class: 'muted' }, 'Объём · план / факт'), el('strong', {}, `${format(totals.planVolume)} / ${format(totals.actualVolume)}`), el('span', { class: 'field-help' }, 'кг × повторения · помощь тренажёра исключена'))));
  const groups = el('section', { class: 'panel muscle-panel' }, el('h2', {}, 'Подходы по мышечным группам'), el('p', { class: 'muted' }, 'За выбранную неделю · план / факт'));
  if (!totals.groups.length) groups.append(el('p', { class: 'muted' }, 'Назначьте упражнению группы мышц в разделе «Название и мышцы».'));
  for (const group of totals.groups) {
    const max = Math.max(1, ...totals.groups.map(item => Math.max(item.planned, item.completed)));
    groups.append(el('div', { class: 'muscle-row' }, el('div', { class: 'muscle-label' }, el('span', {}, group.name), el('span', { class: 'tabular' }, `${group.planned} / ${group.completed}`)), el('div', { class: 'bars', 'aria-hidden': true }, el('div', { class: 'bar-plan', style: `width:${group.planned / max * 100}%` }), el('div', { class: 'bar-actual', style: `width:${group.completed / max * 100}%` }))));
  }
  groups.append(el('div', { class: 'chart-legend' }, el('span', { class: 'legend-plan' }, 'План'), el('span', { class: 'legend-actual' }, 'Факт')), el('p', { class: 'method-note' }, 'Каждый подход считается полностью в каждой назначенной группе. Поэтому сумма по группам может быть больше общего числа подходов. Только рабочие подходы: разминка и подходы неуточнённого типа исключены. План и факт учитываются при повторениях > 0 и указанном весе, включая 0 кг. Вес помощи тренажёра не входит в объём кг × повторения. Это ориентир для дневника, а не оценка восстановления или рекомендация нагрузки.'));
  content.append(groups);
  const history = el('section', { class: 'history-list' }, el('h2', {}, 'Записи тренировок'));
  for (const session of week.sessions) {
    const sets = session.exercises.flatMap(item => item.sets).filter(set => set.kind === undefined || set.kind === 'working');
    const details = el('details', { class: 'panel history-session' }, el('summary', {}, el('span', {}, `${SHORT_DAYS[session.day]} · ${session.name}`), el('span', { class: 'muted' }, `${sets.filter(isCompleted).length} / ${sets.length} с фактом`)));
    if (session.notes) details.append(el('p', { class: 'method-note' }, session.notes));
    for (const exercise of session.exercises) details.append(el('div', { class: 'history-exercise' }, el('h3', {}, exercise.name), exercise.notes && el('p', { class: 'method-note' }, exercise.notes), exercise.weightMode === 'assistance' && el('p', { class: 'method-note' }, 'кг — помощь тренажёра, не поднятый вес'), exercise.sets.map((set, index) => el('div', { class: 'history-set' }, el('span', { class: 'muted' }, `${set.kind === 'warmup' ? 'Разминка ' : set.kind === 'unclassified' ? 'Тип не уточнён ' : '#'}${set.sourceLabel ?? index + 1}`), el('span', {}, `План ${format(set.plan.reps)}${set.plan.repsMax != null ? `–${format(set.plan.repsMax)}` : ''} × ${format(set.plan.kg)} кг`), el('span', {}, `Факт ${format(set.actual.reps)} × ${format(set.actual.kg)} кг${set.actual.rpe !== null ? ` · RPE ${format(set.actual.rpe)}` : ''}`)))));
    details.append(button('Открыть тренировку', () => { screen = 'archive'; navigate(document => { document.selection.sessionId = session.id; document.selection.view = 'workout'; }); window.scrollTo({ top: 0 }); }, 'button secondary'));
    history.append(details);
  }
  content.append(history); return content;
}

function renderBackup() {
  const content = el('div', {}, heading('Резервная копия', 'Сохраните дневник файлом и перенесите на другое устройство'));
  const count = diary.cycles.length;
  content.append(el('section', { class: 'panel backup-panel' }, el('div', { class: 'backup-number' }, 'JSON', el('span', {}, 'Версия 1')), el('h2', {}, 'Весь дневник в одном файле'), el('p', { class: 'muted' }, `Завершённых тренировок: ${diary.logbook?.records.length ?? 0} · Архивных циклов: ${count}. В файл войдут программа, текущая тренировка, завершённая история и архив циклов.`), button('Скачать JSON', exportDiary, 'button primary', { 'data-testid': 'export' })));
  content.append(el('section', { class: 'panel backup-panel' }, el('h2', {}, 'Моя программа Пн / Ср / Пт'), el('p', { class: 'muted' }, 'Добавит отдельный цикл: лёгкая 11 упражнений / 20 подходов, средняя 14 / 25, тяжёлая 10 / 18. Ваши текущие циклы и факты сохранятся.'), button('Добавить мою программу', () => confirmAction('Добавить личную программу?', 'Будет создан отдельный цикл с указанными весами, диапазонами повторений и RIR. Факт останется пустым.', () => { try { const next = appendDocument(diary, createPersonalProgram()); commit(document => Object.assign(document, next)); } catch (error) { showNotice(error.message); } }, 'Добавить цикл'), 'button secondary')));
  const mode = el('select', { id: 'import-mode' }, el('option', { value: 'add' }, 'Добавить записи к моему дневнику'), el('option', { value: 'replace' }, 'Заменить весь дневник'));
  const status = el('p', { id: 'import-status', class: 'import-status', role: 'alert' });
  const input = el('input', { id: 'import-file', type: 'file', accept: '.json,application/json', 'aria-describedby': 'import-help import-status' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0]; if (!file) return;
    status.textContent = '';
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('Файл должен быть не больше 5 МБ.');
      const imported = prepareImport(await file.text());
      const additive = mode.value === 'add';
      const candidate = prepareImportCandidate(diary, imported, { additive, recovery });
      const weeks = candidate.cycles.reduce((sum, item) => sum + item.weeks.length, 0);
      showDialog(additive ? 'Добавить записи из файла?' : 'Заменить весь дневник?', el('div', {}, el('p', {}, `Проверен файл «${file.name}». После импорта: ${candidate.logbook?.records.length ?? 0} завершённых тренировок, ${candidate.cycles.length} архивных циклов, ${weeks} недель.`), el('p', { class: 'dialog-copy' }, additive ? 'Текущая программа и факты сохранятся. История из файла будет добавлена; прежние циклы останутся в архиве.' : 'Все текущие циклы и записи будут заменены данными из файла. Сначала скачайте резервную копию, если хотите сохранить их.'), el('ul', { class: 'import-cycles' }, candidate.cycles.slice(0, 5).map(cycle => el('li', {}, cycle.name)))), additive ? 'Добавить записи' : 'Заменить дневник', (form, dialog) => withLockedDialog(form, dialog, async () => {
        try {
          diary = await storageClient.replace(diary, candidate, true); acceptedSelection = { ...diary.selection }; recovery = false; storageError = null; originalRaw = null; dirty = false; hasSaved = true; conflict = false; saveSelection(selectionStorage, diary); dialog.close(); render(); showNotice(additive ? 'Записи добавлены; прежние данные сохранены' : 'Дневник восстановлен из файла');
        } catch (err) { dialog.close(); status.textContent = `Импорт не выполнен: ${err.message} Прежний дневник сохранён.`; if (err instanceof StorageConflictError) { conflict = true; storageError = err.message; updateStorageUI(); } }
      }));
    } catch (error) { status.textContent = `Импорт не выполнен: ${error.message} Прежний дневник сохранён.`; }
    finally { input.value = ''; }
  });
  content.append(el('section', { class: 'panel backup-panel' }, el('h2', {}, 'Восстановить из файла'), el('p', { id: 'import-help', class: 'muted' }, 'Выберите JSON, экспортированный из «Цикла». По умолчанию добавляет записи и сохраняет текущую программу. Файл проверится до сохранения. Максимум 5 МБ.'), field('Способ импорта', mode), field('Файл резервной копии', input), status));
  content.append(el('section', { class: 'local-note' }, el('h2', {}, 'Где находятся записи'), el('p', {}, 'Только в хранилище этого браузера для текущего адреса сайта. Другой браузер, устройство или адрес откроет отдельный дневник. Очистка данных сайта и приватный режим могут удалить записи.'), el('p', {}, 'Автосохранение не заменяет резервную копию. Переносите данные через JSON; аккаунтов и синхронизации здесь нет. Файл содержит ваши записи — храните его у себя.')));
  return content;
}

function render() {
  const nav = $('#navigation'); nav.replaceChildren(...views.map(([key, label]) => button([icon(key), el('span', {}, label)], () => changeView(key), `nav-button${screen === key || (key === 'history' && screen.startsWith('archive')) ? ' active' : ''}`, { 'aria-current': screen === key || (key === 'history' && screen.startsWith('archive')) ? 'page' : null, 'data-view': key })));
  let content;
  if (screen === 'archive' || screen === 'archive-stats') {
    content = el('div', {}, el('div', { class: 'archive-navigation actions' }, button('К истории', () => changeView('history'), 'text-button'), button(screen === 'archive' ? 'Нагрузка по неделям' : 'Редактор архива', () => changeView(screen === 'archive' ? 'archive-stats' : 'archive'), 'text-button')), screen === 'archive' ? renderWorkout() : renderHistory());
  } else content = screen === 'backup' ? renderBackup() : screen === 'history' ? logbook.renderHistory() : screen === 'plan' ? logbook.renderProgram() : logbook.renderWorkout();
  $('#main').replaceChildren(content);
  updateStorageUI();
}
render();
