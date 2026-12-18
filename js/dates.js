// Datums-Helfer. Alle Tage werden als lokaler Schlüssel "YYYY-MM-DD" gespeichert
// (bewusst kein toISOString, das wäre UTC und würde abends den Tag verschieben).

import { WEEKDAYS } from './parser.js';

const pad = (n) => String(n).padStart(2, '0');

export function toKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12); // Mittag: robust gegen Zeitumstellung
}

export function todayKey(now = new Date()) {
  return toKey(now);
}

export function addDays(key, n) {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return toKey(d);
}

export function diffDays(a, b) {
  return Math.round((fromKey(a) - fromKey(b)) / 86400000);
}

// 'mo' ... 'so'
export function weekdayKey(key) {
  const js = fromKey(key).getDay(); // 0 = Sonntag
  return WEEKDAYS[(js + 6) % 7];
}

export function isWeekend(key) {
  const w = weekdayKey(key);
  return w === 'sa' || w === 'so';
}

export function startOfWeek(key) {
  return addDays(key, -WEEKDAYS.indexOf(weekdayKey(key)));
}

export function startOfMonth(key) {
  return key.slice(0, 8) + '01';
}

export function addMonths(key, n) {
  const d = fromKey(startOfMonth(key));
  d.setMonth(d.getMonth() + n);
  return toKey(d);
}

export function daysInMonth(key) {
  const d = fromKey(startOfMonth(key));
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

const fmtLong = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtShort = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' });
const fmtMonth = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });
const fmtDate = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

export const formatLong = (key) => fmtLong.format(fromKey(key));
export const formatShort = (key) => fmtShort.format(fromKey(key));
export const formatMonth = (key) => fmtMonth.format(fromKey(key));
export const formatDate = (key) => fmtDate.format(fromKey(key));
