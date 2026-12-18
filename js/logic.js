// Fachlogik: was ist an einem Tag geplant, was ist erledigt, wie steht es um die Ziele.
// Reine Funktionen über den gespeicherten Zustand – kein DOM, damit testbar.

import {
  parsePlan, findRecipe, nutritionKeyFor, nutritionKeyLabel, recipeKey, WEEKDAYS,
} from './parser.js';
import { addDays, diffDays, startOfWeek, todayKey, weekdayKey } from './dates.js';

export const BACKFILL_DAYS = 7;

export function emptyState() {
  return { version: 1, plans: [], log: {}, goalValues: {}, recipePrefs: {} };
}

// --- Pläne -----------------------------------------------------------------

const parsedCache = new Map();
export function parsed(raw) {
  if (!parsedCache.has(raw)) parsedCache.set(raw, parsePlan(raw));
  return parsedCache.get(raw);
}

// Neuer Plan gilt ab `from`. Pläne vom selben Tag oder später (z. B. ein früher eingeplanter)
// werden ersetzt – der zuletzt importierte Plan gilt ab seinem Datum.
export function addPlanVersion(state, raw, from) {
  const plans = state.plans.filter((p) => p.from < from);
  plans.push({ from, raw });
  plans.sort((a, b) => a.from.localeCompare(b.from));
  return { ...state, plans };
}

export function planEntryForDate(state, date) {
  let found = null;
  for (const p of state.plans) if (p.from <= date) found = p;
  return found;
}

export function planForDate(state, date) {
  const e = planEntryForDate(state, date);
  return e ? parsed(e.raw) : null;
}

// Ein Plan, der erst in der Zukunft startet (oder null).
export function scheduledPlan(state, today = todayKey()) {
  const last = state.plans[state.plans.length - 1];
  return last && last.from > today ? last : null;
}

export function dropScheduledPlans(state, today = todayKey()) {
  return { ...state, plans: state.plans.filter((p) => p.from <= today) };
}

export function currentPlan(state, today = todayKey()) {
  return planForDate(state, today) || (state.plans.length ? parsed(state.plans[state.plans.length - 1].raw) : null);
}

// --- Tagesinhalt -------------------------------------------------------------

const dayLog = (state, date) => state.log[date] || {};

export function trainingFor(state, date) {
  const plan = planForDate(state, date);
  if (!plan) return null;
  const override = dayLog(state, date).trainingDay;
  const dayKey = override || weekdayKey(date);
  const session = dayKey === 'rest' ? null : plan.training[dayKey];
  const done = dayLog(state, date).ex || {};
  if (!session || session.rest) {
    return { dayKey, overridden: !!override, rest: true, title: session?.title || 'Ruhetag', exercises: [] };
  }
  return {
    dayKey,
    overridden: !!override,
    rest: false,
    title: session.title,
    exercises: session.exercises.map((e) => ({ ...e, done: !!done[e.name] })),
  };
}

export function nutritionFor(state, date) {
  const plan = planForDate(state, date);
  if (!plan) return null;
  const type = nutritionKeyFor(plan, weekdayKey(date));
  const day = dayLog(state, date);
  const meals = day.meals || {};
  const overrides = day.mealOverride || {};
  const cooking = (plan.cooking[type] || []).map((c) => ({
    ...c, recipeData: findRecipe(plan, c.recipe), pref: recipePref(state, c.recipe),
  }));
  const slots = plan.nutrition[type].map((s) => {
    const ov = overrides[s.name];
    // Getauscht: nur das gewählte Rezept. Sonst die Optionen aus dem Plan.
    const base = ov ? [{ recipe: ov, text: ov }] : s.options;
    const options = base.map((o, idx) => ({
      ...o, idx, recipeData: findRecipe(plan, o.recipe), pref: recipePref(state, o.recipe),
    }));
    const eaten = meals[s.name];
    const choice = typeof eaten === 'number' && options[eaten] ? eaten : null;
    // Anzeige: pausierte ausblenden (außer schon gegessen), Favoriten zuerst
    const visible = options
      .filter((o) => o.pref !== 'paused' || o.idx === choice)
      .sort((a, b) => (b.pref === 'fav') - (a.pref === 'fav') || a.idx - b.idx);
    return {
      ...s,
      overridden: ov || null,
      choice,
      done: choice !== null,
      options,
      visible,
      hiddenCount: options.length - visible.length,
    };
  });
  let kcal = 0;
  let protein = 0;
  for (const s of slots) {
    if (s.choice === null) continue;
    const r = s.options[s.choice].recipeData;
    if (r?.kcal) kcal += r.kcal;
    if (r?.protein) protein += r.protein;
  }
  return {
    type,
    label: nutritionKeyLabel(type),
    title: plan.nutritionTitles[type] || '',
    cooking,
    slots,
    eaten: { kcal, protein },
  };
}

// --- Abhaken -------------------------------------------------------------------

export function canEdit(date, today = todayKey()) {
  const d = diffDays(today, date);
  return d >= 0 && d <= BACKFILL_DAYS;
}

function withDay(state, date, fn) {
  const day = { ...(state.log[date] || {}) };
  fn(day);
  const log = { ...state.log, [date]: day };
  return { ...state, log };
}

export function toggleExercise(state, date, name) {
  return withDay(state, date, (day) => {
    const ex = { ...(day.ex || {}) };
    if (ex[name]) delete ex[name]; else ex[name] = true;
    day.ex = ex;
  });
}

export function setAllExercises(state, date, names, value) {
  return withDay(state, date, (day) => {
    const ex = { ...(day.ex || {}) };
    for (const n of names) { if (value) ex[n] = true; else delete ex[n]; }
    day.ex = ex;
  });
}

// Tippen auf eine Option: gegessen markieren; nochmal tippen: zurücknehmen.
export function toggleMeal(state, date, slotName, optionIndex) {
  return withDay(state, date, (day) => {
    const meals = { ...(day.meals || {}) };
    if (meals[slotName] === optionIndex) delete meals[slotName];
    else meals[slotName] = optionIndex;
    day.meals = meals;
  });
}

// Für einen Tag ein anderes Rezept in einer Mahlzeit (null = wie im Plan).
// Ein vorher abgehaktes Gericht dieser Mahlzeit wird zurückgesetzt.
export function setMealOverride(state, date, slotName, recipeName) {
  return withDay(state, date, (day) => {
    const ov = { ...(day.mealOverride || {}) };
    if (recipeName) ov[slotName] = recipeName; else delete ov[slotName];
    day.mealOverride = ov;
    const meals = { ...(day.meals || {}) };
    delete meals[slotName];
    day.meals = meals;
  });
}

// --- Rezept-Vorlieben (gelten für alle Tage) --------------------------------------

export function recipePref(state, name) {
  if (!name) return null;
  return (state.recipePrefs || {})[recipeKey(name)] || null;
}

// pref: 'fav' | 'paused' | null
export function setRecipePref(state, name, pref) {
  const prefs = { ...(state.recipePrefs || {}) };
  if (pref) prefs[recipeKey(name)] = pref; else delete prefs[recipeKey(name)];
  return { ...state, recipePrefs: prefs };
}

// Rezepte, die als Gericht taugen (mit Nährwerten – Gewürzmischungen fallen raus),
// ohne pausierte, Favoriten zuerst.
export function swapCandidates(state, plan) {
  return Object.values(plan.recipes)
    .filter((r) => r.kcal || r.protein)
    .map((r) => ({ ...r, pref: recipePref(state, r.name) }))
    .filter((r) => r.pref !== 'paused')
    .sort((a, b) => (b.pref === 'fav') - (a.pref === 'fav') || a.name.localeCompare(b.name, 'de'));
}

// dayKey: 'mo'..'so', 'rest' oder null (= Plan des Wochentags)
export function setTrainingDay(state, date, dayKey) {
  return withDay(state, date, (day) => {
    if (!dayKey || dayKey === weekdayKey(date)) delete day.trainingDay;
    else day.trainingDay = dayKey;
  });
}

// --- Status ------------------------------------------------------------------

// 'done' | 'partial' | 'none' | null (nichts geplant)
export function trainingStatus(state, date) {
  const t = trainingFor(state, date);
  if (!t || t.rest) return null;
  const n = t.exercises.filter((e) => e.done).length;
  if (n === 0) return 'none';
  return n === t.exercises.length ? 'done' : 'partial';
}

export function nutritionStatus(state, date) {
  const nu = nutritionFor(state, date);
  if (!nu || nu.slots.length === 0) return null;
  const required = nu.slots.filter((s) => !s.optional);
  const anyDone = nu.slots.some((s) => s.done);
  if (!anyDone) return 'none';
  if (required.length === 0) return 'done';
  return required.every((s) => s.done) ? 'done' : 'partial';
}

export function dayStatus(state, date) {
  return { training: trainingStatus(state, date), nutrition: nutritionStatus(state, date) };
}

export function weekStats(state, weekStart) {
  const s = { trainingDone: 0, trainingPlanned: 0, nutritionDone: 0, nutritionPlanned: 0 };
  for (let i = 0; i < 7; i++) {
    const d = addDays(weekStart, i);
    const st = dayStatus(state, d);
    if (st.training !== null) s.trainingPlanned++;
    if (st.training === 'done') s.trainingDone++;
    if (st.nutrition !== null) s.nutritionPlanned++;
    if (st.nutrition === 'done') s.nutritionDone++;
  }
  return s;
}

// --- Ziele ---------------------------------------------------------------------

export function addGoalValue(state, goalName, date, value) {
  const list = (state.goalValues[goalName] || []).filter((v) => v.date !== date);
  list.push({ date, value });
  list.sort((a, b) => a.date.localeCompare(b.date));
  return { ...state, goalValues: { ...state.goalValues, [goalName]: list } };
}

export function removeGoalValue(state, goalName, date) {
  const list = (state.goalValues[goalName] || []).filter((v) => v.date !== date);
  return { ...state, goalValues: { ...state.goalValues, [goalName]: list } };
}

export function numberGoalProgress(state, goal) {
  const values = state.goalValues[goal.name] || [];
  if (values.length === 0) return { values, start: null, current: null, ratio: null };
  const start = values[0].value;
  const current = values[values.length - 1].value;
  let ratio;
  if (start === goal.target) ratio = current === goal.target ? 1 : 0;
  else ratio = (start - current) / (start - goal.target);
  ratio = Math.max(0, Math.min(1, ratio));
  return { values, start, current, ratio, reached: start > goal.target ? current <= goal.target : current >= goal.target };
}

// Gewohnheitsziel: diese Woche + die letzten Wochen (älteste zuerst)
export function habitGoalProgress(state, goal, today = todayKey(), weeks = 8) {
  const key = goal.kind === 'training' ? 'trainingDone' : 'nutritionDone';
  const thisWeek = startOfWeek(today);
  const history = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const ws = addDays(thisWeek, -7 * i);
    // Wochen vor dem ersten Plan nicht mitzählen
    if (!state.plans.length || addDays(ws, 6) < state.plans[0].from) continue;
    history.push({ weekStart: ws, count: weekStats(state, ws)[key] });
  }
  const current = history.length && history[history.length - 1].weekStart === thisWeek
    ? history[history.length - 1].count : 0;
  return { current, target: goal.perWeek, history };
}

export { WEEKDAYS };
