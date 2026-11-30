import { mergeLogbookDiary } from './logbook.js';
import { createPersonalProgram } from './personal-program.js';
import { validateDocument, editDocument, normalizeSelection } from './domain.js';

export const STORAGE_KEY = 'cycle.diary.v1';
export const SELECTION_KEY = 'cycle.selection.v1';
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
const bytes = text => new TextEncoder().encode(text).length;
const sizeError = () => new Error('Дневник должен быть не больше 5 242 880 байт UTF-8.');

export class StorageConflictError extends Error {
  constructor() {
    super('Дневник изменён в другой вкладке. Ваш черновик не записан поверх новой версии. Экспортируйте его или перечитайте сохранённые записи.');
    this.name = 'StorageConflictError';
  }
}
// Keep the accepted v1 selection in durable snapshots. Current tab navigation
// lives in sessionStorage and cannot grow a previously accepted payload. If a
// data edit deletes a referenced record, normalize only that durable reference.
export function createSnapshot(document, acceptedSelection) {
  validateDocument(document);
  return validateDocument(normalizeSelection({ ...document, selection: { ...acceptedSelection } }));
}
export function serializeDocument(document) {
  validateDocument(document);
  const text = JSON.stringify(document);
  if (bytes(text) > MAX_FILE_BYTES) throw sizeError();
  return text;
}
function parseDocument(text) {
  let document;
  try { document = JSON.parse(text); } catch { throw new Error('Не удалось прочитать JSON. Выберите файл экспорта «Цикла».'); }
  // Escapes and spacing must not change the normalized payload size contract.
  serializeDocument(document);
  return document;
}
export function prepareImport(text) {
  if (typeof text !== 'string' || bytes(text) > MAX_FILE_BYTES) throw sizeError();
  return parseDocument(text);
}
// Recovery shows an exportable fallback draft, not the unreadable stored diary.
// An additive import must never write that fallback over the original bytes.
export function prepareImportCandidate(current, imported, { additive = true, recovery = false } = {}) {
  if (additive && recovery) throw new Error('Добавление недоступно: сохранённый дневник не удалось прочитать. Сначала скачайте исходную запись. Для осознанной замены выберите режим «Заменить весь дневник».');
  const candidate = additive ? mergeLogbookDiary(current, imported) : structuredClone(imported);
  serializeDocument(candidate);
  return candidate;
}
export function loadDocument(storage) {
  let source = null;
  try {
    source = storage.getItem(STORAGE_KEY);
    // Legacy pretty JSON is supported by normalized size, without rewriting it.
    return { document: source === null ? createPersonalProgram() : parseDocument(source), source, error: null };
  } catch (error) {
    return { document: createPersonalProgram(), source, raw: source, error: `Сохранённый дневник недоступен: ${error.message} Исходная запись не изменена. Автосохранение приостановлено; изменения доступны в экспорте.`, recovery: true };
  }
}
async function writePayload(storage, text, options) {
  if (!Object.hasOwn(options, 'expectedSource')) throw new Error('Не указана исходная версия дневника.');
  const locks = options.locks ?? globalThis.navigator?.locks;
  if (!locks?.request) throw new Error('Безопасное сохранение недоступно: браузер не поддерживает Web Locks. Экспортируйте черновик и откройте сайт в поддерживаемом браузере через HTTPS или localhost.');
  return locks.request(`${STORAGE_KEY}.write`, { mode: 'exclusive' }, () => {
    // Compare and write stay inside one inter-tab exclusive lock, without awaits.
    if (storage.getItem(STORAGE_KEY) !== options.expectedSource) throw new StorageConflictError();
    storage.setItem(STORAGE_KEY, text);
    return text;
  });
}
export async function saveDocument(storage, document, options = {}) {
  return writePayload(storage, serializeDocument(document), options);
}
export async function replaceDocument(storage, current, candidate, confirmed, options = {}) {
  serializeDocument(candidate);
  if (!confirmed) return current;
  await saveDocument(storage, candidate, options);
  return structuredClone(candidate);
}

// One instance per tab. Queue rapid inputs, advancing only our own saved source.
// Never silently adopt another tab's source as the basis for an existing draft.
export function createStorageClient(storage, { locks } = {}) {
  const loaded = loadDocument(storage);
  let expectedSource = loaded.source;
  let conflict = false;
  let queue = Promise.resolve();
  const client = {
    loaded,
    save(document) {
      const text = serializeDocument(document);
      const task = queue.then(async () => {
        if (conflict) throw new StorageConflictError();
        try { expectedSource = await writePayload(storage, text, { expectedSource, locks }); }
        catch (error) { if (error instanceof StorageConflictError) conflict = true; throw error; }
      });
      queue = task.catch(() => {});
      return task;
    },
    async replace(current, candidate, confirmed) {
      serializeDocument(candidate);
      if (!confirmed) return current;
      await client.save(candidate);
      return structuredClone(candidate);
    },
    async reload() {
      await queue;
      const result = loadDocument(storage);
      expectedSource = result.source;
      conflict = false;
      return result;
    },
    settle: () => queue
  };
  return client;
}

// Selection is tab-local and never writes the diary key. Preference failure
// leaves selection in memory and cannot affect the diary or export.
export function saveSelection(storage, document) {
  try { storage.setItem(SELECTION_KEY, JSON.stringify(document.selection)); } catch { /* optional preference */ }
}
export function restoreSelection(storage, document) {
  try {
    const selection = JSON.parse(storage.getItem(SELECTION_KEY));
    if (selection === null) return document;
    return editDocument(document, next => { next.selection = selection; });
  } catch { return document; }
}
