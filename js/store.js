// Speicherung auf dem Gerät (localStorage) plus Backup-Export/-Import.

import { emptyState } from './logic.js';

const KEY = 'trainingsplan-app.v1';

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyState();
    return validate(JSON.parse(raw));
  } catch (e) {
    // Kaputte Daten nicht überschreiben, sondern beiseitelegen.
    console.error('Konnte Daten nicht laden', e);
    const broken = localStorage.getItem(KEY);
    if (broken) localStorage.setItem(`${KEY}.defekt.${Date.now()}`, broken);
    return emptyState();
  }
}

export function save(state) {
  localStorage.setItem(KEY, JSON.stringify(state));
}

// iOS soll den Speicher nicht automatisch räumen.
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch { /* nicht unterstützt – egal */ }
}

export function validate(data) {
  if (!data || typeof data !== 'object' || data.version !== 1) {
    throw new Error('Keine gültige Backup-Datei dieser App.');
  }
  const s = emptyState();
  s.plans = Array.isArray(data.plans)
    ? data.plans.filter((p) => p && typeof p.from === 'string' && typeof p.raw === 'string')
    : [];
  s.log = data.log && typeof data.log === 'object' ? data.log : {};
  s.goalValues = data.goalValues && typeof data.goalValues === 'object' ? data.goalValues : {};
  s.recipePrefs = data.recipePrefs && typeof data.recipePrefs === 'object' ? data.recipePrefs : {};
  return s;
}

export function backupBlob(state) {
  const data = { ...state, exportedAt: new Date().toISOString() };
  return new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
}
