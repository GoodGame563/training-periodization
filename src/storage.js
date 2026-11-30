import { createDemo, validateDocument } from './domain.js';

export const STORAGE_KEY = 'cycle.diary.v1';
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

export function prepareImport(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_FILE_BYTES) throw new Error('Файл должен быть не больше 5 МБ.');
  let document;
  try { document = JSON.parse(text); } catch { throw new Error('Не удалось прочитать JSON. Выберите файл экспорта «Цикла».'); }
  return validateDocument(document);
}
export function serializeDocument(document) {
  validateDocument(document);
  return JSON.stringify(document, null, 2);
}
export function saveDocument(storage, document) {
  const text = serializeDocument(document);
  // localStorage.setItem is atomic: on quota/security failure the previous value survives.
  storage.setItem(STORAGE_KEY, text);
}
export function loadDocument(storage) {
  let text = null;
  try {
    text = storage.getItem(STORAGE_KEY);
    return { document: text === null ? createDemo() : prepareImport(text), error: null };
  } catch (error) {
    return { document: createDemo(), raw: text, error: `Сохранённый дневник недоступен: ${error.message} Исходная запись не изменена. Автосохранение приостановлено; изменения доступны в экспорте.`, recovery: true };
  }
}
export function replaceDocument(storage, current, candidate, confirmed) {
  validateDocument(candidate);
  if (!confirmed) return current;
  // Persist first so errors cannot replace either in-memory or saved diary.
  saveDocument(storage, candidate);
  return structuredClone(candidate);
}
