import {
  WEEKDAYS, WEEKDAY_NAMES, parsePlan, summarizePlan, findRecipe, nutritionKeyFor, nutritionKeyLabel,
  mergePlanText, SECTION_LABELS, recipeKey,
} from './parser.js';
import { scaleRecipeIngredients } from './scale.js';
import {
  todayKey, addDays, diffDays, weekdayKey, startOfWeek, startOfMonth, addMonths, daysInMonth,
  formatLong, formatShort, formatMonth, formatDate, fromKey,
} from './dates.js';
import {
  parsed, addPlanVersion, planEntryForDate, scheduledPlan, dropScheduledPlans,
  setMealOverride, recipePref, setRecipePref, swapCandidates, currentPlan, trainingFor, nutritionFor, canEdit,
  toggleExercise, setAllExercises, toggleMeal, setTrainingDay, dayStatus, weekStats,
  addGoalValue, removeGoalValue, numberGoalProgress, habitGoalProgress, emptyState, BACKFILL_DAYS,
} from './logic.js';
import { load, save, validate, backupBlob, requestPersistence } from './store.js';

const APP_VERSION = '1.0.0';

let state = load();
const ui = {
  tab: 'today',
  date: todayKey(),
  lastToday: todayKey(),
  calMode: 'month',
  calMonth: startOfMonth(todayKey()),
  calWeek: startOfWeek(todayKey()),
  planTab: 'training',
};

const $view = document.getElementById('view');
const $title = document.getElementById('title');
const $sheet = document.getElementById('sheet');
const $sheetTitle = document.getElementById('sheet-title');
const $sheetBody = document.getElementById('sheet-body');
const $toast = document.getElementById('toast');

// --- Helfer ------------------------------------------------------------------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

const fmtNum = (n) => (Number.isInteger(n) ? String(n) : n.toLocaleString('de-DE', { maximumFractionDigits: 1 }));

function isoWeek(key) {
  const d = fromKey(key);
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
}

let toastTimer;
function toast(msg) {
  $toast.textContent = msg;
  $toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove('show'), 2200);
}

let persistAsked = false;
function commit(next) {
  state = next;
  try {
    save(state);
  } catch (e) {
    toast('Speichern fehlgeschlagen – Speicher voll?');
    console.error(e);
  }
  if (!persistAsked) { persistAsked = true; requestPersistence(); }
  render();
}

function haptic() {
  if (navigator.vibrate) navigator.vibrate(8);
}

// --- Rendering ------------------------------------------------------------------

const TITLES = { today: 'Heute', plans: 'Pläne', history: 'Verlauf', goals: 'Ziele' };

function render() {
  const scroll = window.scrollY;
  $title.textContent = TITLES[ui.tab];
  document.querySelectorAll('.tabbar button').forEach((b) => {
    if (b.dataset.tab === ui.tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const views = { today: viewToday, plans: viewPlans, history: viewHistory, goals: viewGoals };
  $view.innerHTML = views[ui.tab]();
  window.scrollTo(0, scroll);
}

function welcome() {
  return `
    <div class="card empty-state">
      <h2>Willkommen 👋</h2>
      <p>Importiere deinen Trainings- und Ernährungsplan als Textdatei, oder probiere die App mit einem Beispielplan aus.</p>
      <button class="btn" data-action="open-settings">Plan importieren</button>
      <button class="btn secondary" data-action="load-example">Beispielplan ausprobieren</button>
    </div>
    <p class="hint">Alle Daten bleiben auf diesem Gerät. Tipp: In Safari über „Teilen → Zum Home-Bildschirm“ installieren.</p>`;
}

// --- Heute ---------------------------------------------------------------------

function viewToday() {
  if (!state.plans.length) return welcome();
  const today = todayKey();
  const date = ui.date;
  const editable = canEdit(date, today);
  const offset = diffDays(date, today);
  const sub = offset === 0 ? 'Heute' : offset === -1 ? 'Gestern' : offset === 1 ? 'Morgen'
    : offset < 0 ? `vor ${-offset} Tagen` : `in ${offset} Tagen`;

  let html = `
    <div class="datebar">
      <button class="nav-btn" data-action="day" data-delta="-1" aria-label="Vorheriger Tag">‹</button>
      <div class="label">
        <strong>${esc(formatLong(date))}</strong>
        <span>${sub}${offset !== 0 ? ' · <button class="text-btn" style="font-size:13px" data-action="go-today">zu heute</button>' : ''}</span>
      </div>
      <button class="nav-btn" data-action="day" data-delta="1" aria-label="Nächster Tag" ${offset >= 7 ? 'disabled' : ''}>›</button>
    </div>`;

  if (!editable) {
    html += `<div class="banner">${offset > 0
      ? 'Vorschau – abhaken geht erst an dem Tag selbst.'
      : `Nur die letzten ${BACKFILL_DAYS} Tage können nachgetragen werden.`}</div>`;
  }

  const t = trainingFor(state, date);
  const nu = nutritionFor(state, date);
  if (!t) {
    const sch = scheduledPlan(state, todayKey());
    html += sch && date < sch.from
      ? `<div class="banner">📅 Dein Plan startet am <strong>${esc(formatLong(sch.from))}</strong>. Unter „Pläne“ kannst du ihn dir schon ansehen.</div>`
      : '<div class="banner">Für diesen Tag gab es noch keinen Plan.</div>';
    return html;
  }

  html += trainingCard(t, date, editable);
  html += nutritionCard(nu, editable);
  return html;
}

// --- Einklappen ----------------------------------------------------------------
// Merkt sich pro Gerät, welche Blöcke zu sind (nicht Teil der Daten/Backups).

const UI_KEY = 'trainingsplan-app.ui';
const collapsed = (() => {
  try { return new Set(JSON.parse(localStorage.getItem(UI_KEY))?.collapsed || []); } catch { return new Set(); }
})();
const isCollapsed = (key) => collapsed.has(key);

function toggleCollapsed(key) {
  if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key);
  try { localStorage.setItem(UI_KEY, JSON.stringify({ collapsed: [...collapsed] })); } catch { /* egal */ }
}

const TWISTY = '<span class="twisty" aria-hidden="true">▾</span>';

// Abschnittsüberschrift (Training, Ernährung) zum Antippen
function sectionHead(key, label, right = '') {
  const c = isCollapsed(key);
  return `<button class="section-title toggle ${c ? 'collapsed' : ''}" data-action="toggle-block" data-key="${esc(key)}" aria-expanded="${!c}">
    <span>${TWISTY}${label}</span>${right ? `<span class="right">${right}</span>` : ''}</button>`;
}

// Kartenkopf (Mahlzeit, Kochen) zum Antippen
function cardHead(key, title, meta = '', sub = '') {
  const c = isCollapsed(key);
  return `<button class="card-head toggle ${c ? 'collapsed' : ''}" data-action="toggle-block" data-key="${esc(key)}" aria-expanded="${!c}">
    <span class="head-main"><h3>${TWISTY}${title}</h3>${c && sub ? `<span class="head-sub">${sub}</span>` : ''}</span>
    ${meta ? `<span class="meta">${meta}</span>` : ''}</button>`;
}

function trainingSelect(t, date) {
  const plan = currentPlanFor(date);
  const own = weekdayKey(date);
  const opts = [`<option value="">Plan: ${esc(WEEKDAY_NAMES[own])}</option>`];
  for (const d of WEEKDAYS) {
    const s = plan.training[d];
    if (!s || s.rest || d === own) continue;
    opts.push(`<option value="${d}" ${t.overridden && t.dayKey === d ? 'selected' : ''}>${esc(WEEKDAY_NAMES[d])} – ${esc(s.title)}</option>`);
  }
  opts.push(`<option value="rest" ${t.overridden && t.dayKey === 'rest' ? 'selected' : ''}>Ruhetag</option>`);
  return `<select class="inline" data-action="set-training-day" aria-label="Anderes Training wählen">${opts.join('')}</select>`;
}

function currentPlanFor(date) {
  return parsed(planEntryForDate(state, date).raw);
}

function trainingCard(t, date, editable) {
  const done = t.exercises.filter((e) => e.done).length;
  const total = t.exercises.length;
  const allDone = total > 0 && done === total;
  const summary = t.rest ? `😴 ${esc(t.title)}` : `${esc(t.title)} · ${done}/${total}${allDone ? ' ✅' : ''}`;
  if (isCollapsed('training')) return sectionHead('training', 'Training', summary);
  let html = `${sectionHead('training', 'Training')}<div class="card">`;
  html += `<div class="card-head"><h3>${t.rest ? '😴 ' : ''}${esc(t.title)}${allDone ? ' ✅' : ''}</h3>`;
  if (!t.rest) html += `<span class="meta">${done}/${total}</span>`;
  html += '</div>';
  if (!t.rest) {
    html += `<div style="padding:0 16px 10px"><div class="progress"><div style="width:${total ? (done / total) * 100 : 0}%"></div></div></div>`;
    for (const e of t.exercises) {
      const sub = [e.sets, e.weight].filter(Boolean).join(' · ');
      html += `
        <div class="row ${e.done ? 'done' : ''}">
          <button class="check ${e.done ? 'on' : ''}" data-action="toggle-ex" data-name="${esc(e.name)}"
            aria-pressed="${e.done}" aria-label="${esc(e.name)} abhaken" ${editable ? '' : 'disabled'}>${CHECK}</button>
          <div class="main">
            <div class="title">${esc(e.name)}</div>
            ${sub ? `<div class="sub">${esc(sub)}</div>` : ''}
            ${e.note ? `<div class="note">${esc(e.note)}</div>` : ''}
          </div>
        </div>`;
    }
  } else {
    html += '<div class="row"><div class="main"><div class="sub">Heute steht kein Training an. Erholung gehört dazu.</div></div></div>';
  }
  if (editable) {
    html += `<div class="card-foot">${trainingSelect(t, date)}`;
    if (!t.rest) html += `<button class="text-btn" data-action="all-ex" data-value="${allDone ? '0' : '1'}">${allDone ? 'Zurücksetzen' : 'Alle abhaken'}</button>`;
    html += '</div>';
  } else if (t.overridden) {
    html += `<div class="card-foot">Getauscht mit ${t.dayKey === 'rest' ? 'Ruhetag' : esc(WEEKDAY_NAMES[t.dayKey])}</div>`;
  }
  return html + '</div>';
}

function cookCard(cooking) {
  if (!cooking.length) return '';
  let html = '<div class="card cook">';
  html += cardHead('cook', '🍳 Heute kochen', '', esc(cooking.map((c) => c.text).join(' + ')));
  if (isCollapsed('cook')) return `${html}</div>`;
  for (const c of cooking) {
    const r = c.recipeData;
    const sub = [c.portions ? `${fmtNum(c.portions)} Portionen` : '', r?.time, c.note,
      c.pref === 'paused' ? '⏸ pausiert – Plan anpassen?' : ''].filter(Boolean).join(' · ');
    html += r
      ? `<button class="row" data-action="recipe" data-name="${esc(r.name)}" ${c.portions ? `data-portions="${c.portions}"` : ''}>
          <div class="main"><div class="title">${esc(c.text)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div><span class="chev">›</span></button>`
      : `<div class="row"><div class="main"><div class="title">${esc(c.text)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div></div>`;
  }
  return html + '</div>';
}

function nutritionCard(nu, editable) {
  if (!nu || (nu.slots.length === 0 && nu.cooking.length === 0)) return '';
  const required = nu.slots.filter((s) => !s.optional);
  const doneCount = required.filter((s) => s.done).length;
  const dayLabel = esc(nu.title || nu.label);
  if (isCollapsed('nutrition')) {
    const all = required.length > 0 && doneCount === required.length;
    return sectionHead('nutrition', 'Ernährung', `${dayLabel} · ${doneCount}/${required.length}${all ? ' ✅' : ''}`);
  }
  let html = sectionHead('nutrition', 'Ernährung', dayLabel);
  html += cookCard(nu.cooking);
  const candidates = editable ? swapCandidates(state, currentPlanFor(ui.date)) : [];
  for (const s of nu.slots) {
    const key = `slot:${s.name}`;
    const title = `${esc(s.name)}${s.optional ? '<span class="tag">optional</span>' : ''}${s.overridden ? '<span class="tag">getauscht</span>' : ''}`;
    const sub = s.done ? esc(s.options[s.choice].text) : `${s.visible.length} ${s.visible.length === 1 ? 'Gericht' : 'Gerichte'}`;
    html += `<div class="card">${cardHead(key, title, s.done ? '✅' : '', sub)}`;
    if (isCollapsed(key)) { html += '</div>'; continue; }
    for (const o of s.visible) {
      const chosen = s.choice === o.idx;
      const r = o.recipeData;
      const facts = r ? [r.kcal ? `${fmtNum(r.kcal)} kcal` : '', r.protein ? `${fmtNum(r.protein)} g Eiweiß` : '', r.time].filter(Boolean).join(' · ') : '';
      html += `
        <div class="row indent ${chosen ? 'done' : ''}">
          <button class="check ${chosen ? 'on' : ''}" data-action="toggle-meal" data-slot="${esc(s.name)}" data-idx="${o.idx}"
            aria-pressed="${chosen}" aria-label="${esc(o.text)} gegessen" ${editable ? '' : 'disabled'}>${CHECK}</button>
          <div class="main">
            <div class="title">${o.pref === 'fav' ? '<span class="star" title="Favorit">★</span> ' : ''}${esc(o.text)}${o.pref === 'paused' ? '<span class="tag">pausiert</span>' : ''}</div>
            ${facts ? `<div class="sub">${esc(facts)}</div>` : ''}
          </div>
          ${r ? `<button class="info-btn" data-action="recipe" data-name="${esc(r.name)}">Rezept</button>` : ''}
        </div>`;
    }
    if (!s.visible.length) {
      html += '<div class="row"><div class="main"><div class="sub">Alle Gerichte hier sind pausiert. Wähle unten ein anderes.</div></div></div>';
    } else if (s.hiddenCount) {
      html += `<div class="row"><div class="main"><div class="sub">${s.hiddenCount} pausierte${s.hiddenCount === 1 ? 's Gericht' : ' Gerichte'} ausgeblendet</div></div></div>`;
    }
    if (editable && candidates.length) {
      const opts = [`<option value="">${s.overridden ? 'Wie im Plan' : 'Anderes Gericht heute …'}</option>`]
        .concat(candidates.map((r) => `<option value="${esc(r.name)}" ${s.overridden && recipeKey(s.overridden) === recipeKey(r.name) ? 'selected' : ''}>${r.pref === 'fav' ? '★ ' : ''}${esc(r.name)}</option>`));
      html += `<div class="card-foot"><select class="inline" data-action="set-meal-override" data-slot="${esc(s.name)}" aria-label="Anderes Gericht für ${esc(s.name)}">${opts.join('')}</select>
        ${s.overridden ? `<button class="text-btn" style="font-size:15px" data-action="reset-meal" data-slot="${esc(s.name)}">Zurück</button>` : ''}</div>`;
    }
    html += '</div>';
  }
  const { kcal, protein } = nu.eaten;
  if (kcal || protein) {
    html += `<p class="hint">Gegessen laut Rezepten: <strong>${fmtNum(kcal)} kcal · ${fmtNum(protein)} g Eiweiß</strong> (je 1 Portion)</p>`;
  }
  return html;
}

// --- Pläne ---------------------------------------------------------------------

function segmented(action, current, items) {
  return `<div class="segmented" role="group">${items.map(([v, label]) =>
    `<button data-action="${action}" data-value="${v}" aria-pressed="${v === current}">${label}</button>`).join('')}</div>`;
}

function viewPlans() {
  const plan = currentPlan(state);
  if (!plan) return welcome();
  let html = segmented('plan-tab', ui.planTab, [['training', 'Training'], ['nutrition', 'Ernährung'], ['recipes', 'Rezepte']]);
  if (ui.planTab === 'training') html += plansTraining(plan);
  if (ui.planTab === 'nutrition') html += plansNutrition(plan);
  if (ui.planTab === 'recipes') html += plansRecipes(plan);
  return html;
}

function plansTraining(plan) {
  const todayDay = weekdayKey(todayKey());
  let html = '<div class="section-title">Wochenplan</div><div class="card">';
  for (const d of WEEKDAYS) {
    const s = plan.training[d];
    const isToday = d === todayDay;
    const rest = !s || s.rest;
    const title = s ? s.title : 'Ruhetag';
    if (rest) {
      html += `<div class="row"><div class="main"><div class="title">${esc(WEEKDAY_NAMES[d])}${isToday ? '<span class="today-mark">HEUTE</span>' : ''}</div><div class="sub">${esc(title)}</div></div></div>`;
      continue;
    }
    html += `<details class="day" ${isToday ? 'open' : ''}><summary class="row tappable">
      <div class="main"><div class="title">${esc(WEEKDAY_NAMES[d])}${isToday ? '<span class="today-mark">HEUTE</span>' : ''}</div>
      <div class="sub">${esc(title)} · ${s.exercises.length} ${s.exercises.length === 1 ? 'Übung' : 'Übungen'}</div></div><span class="chev">›</span></summary>`;
    for (const e of s.exercises) {
      const sub = [e.sets, e.weight, e.note].filter(Boolean).join(' · ');
      html += `<div class="ex">${esc(e.name)}${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>`;
    }
    html += '</details>';
  }
  return html + '</div>';
}

function plansNutrition(plan) {
  const todayKeyN = nutritionKeyFor(plan, weekdayKey(todayKey()));
  const hasDays = WEEKDAYS.some((d) => plan.nutrition[d]);
  const keys = [...WEEKDAYS.filter((d) => plan.nutrition[d])];
  const coversAll = WEEKDAYS.every((d) => plan.nutrition[d]);
  if (!coversAll) {
    const weekdaysLeft = WEEKDAYS.slice(0, 5).some((d) => !plan.nutrition[d]);
    const weekendLeft = !plan.nutrition.sa || !plan.nutrition.so;
    if (weekdaysLeft && (plan.nutrition.werktag.length || !hasDays)) keys.push('werktag');
    if (weekendLeft && (plan.nutrition.wochenende.length || !hasDays)) keys.push('wochenende');
  }
  let html = '<div class="section-title">Wochenplan</div><div class="card">';
  for (const key of keys) {
    const slots = plan.nutrition[key];
    const cooking = plan.cooking[key] || [];
    let label = nutritionKeyLabel(key);
    if (key === 'werktag') label = hasDays ? 'Übrige Werktage' : 'Werktag (Mo–Fr)';
    if (key === 'wochenende') label = hasDays ? 'Übriges Wochenende' : 'Wochenende (Sa–So)';
    const isToday = key === todayKeyN;
    const subParts = [plan.nutritionTitles[key], cooking.length ? '🍳 Kochtag' : '', `${slots.length} Mahlzeiten`].filter(Boolean);
    html += `<details class="day" ${isToday ? 'open' : ''}><summary class="row tappable">
      <div class="main"><div class="title">${esc(label)}${isToday ? '<span class="today-mark">HEUTE</span>' : ''}</div>
      <div class="sub">${esc(subParts.join(' · '))}</div></div><span class="chev">›</span></summary>`;
    if (!slots.length && !cooking.length) html += '<div class="ex"><span class="sub">Nichts geplant.</span></div>';
    if (cooking.length) {
      html += `<div class="ex"><strong>🍳 Kochen</strong>
        <div class="sub">${cooking.map((c) => esc(c.text) + (c.portions ? ` (${fmtNum(c.portions)})` : '')).join(' + ')}</div></div>`;
    }
    for (const s of slots) {
      html += `<div class="ex"><strong>${esc(s.name)}</strong>${s.optional ? '<span class="tag">optional</span>' : ''}
        <div class="sub">${s.options.map((o) => esc(o.text)).join(' oder ') || '–'}</div></div>`;
    }
    html += '</details>';
  }
  html += '</div>';
  return html;
}

function plansRecipes(plan) {
  const rank = (p) => (p === 'fav' ? 0 : p === 'paused' ? 2 : 1);
  const recipes = Object.values(plan.recipes)
    .map((r) => ({ ...r, pref: recipePref(state, r.name) }))
    .sort((a, b) => rank(a.pref) - rank(b.pref) || a.name.localeCompare(b.name, 'de'));
  if (!recipes.length) {
    return '<div class="card empty-state" style="margin-top:16px"><h2>Noch keine Rezepte</h2><p>Rezepte kommen unter „# Rezepte“ in deine Plan-Datei.</p></div>';
  }
  let html = `<div class="section-title">${recipes.length} Rezepte</div><div class="card">`;
  for (const r of recipes) {
    const facts = [r.kcal ? `${fmtNum(r.kcal)} kcal` : '', r.protein ? `${fmtNum(r.protein)} g Eiweiß` : '', r.time].filter(Boolean).join(' · ');
    html += `<button class="row ${r.pref === 'paused' ? 'paused-row' : ''}" data-action="recipe" data-name="${esc(r.name)}"><div class="main"><div class="title">${r.pref === 'fav' ? '<span class="star">★</span> ' : ''}${esc(r.name)}${r.pref === 'paused' ? '<span class="tag">pausiert</span>' : ''}</div>${facts ? `<div class="sub">${esc(facts)}</div>` : ''}</div><span class="chev">›</span></button>`;
  }
  return html + '</div>';
}

function openRecipe(r, portions) {
  ui.recipe = { name: r.name, portions: portions || r.portions || null };
  openSheet(r.name, recipeHtml(r, ui.recipe.portions));
}

function recipeHtml(r, portions) {
  const base = r.portions;
  const n = portions || base;
  const facts = [
    r.time ? `⏱ ${r.time}` : '',
    r.kcal ? `${fmtNum(r.kcal)} kcal` : '',
    r.protein ? `${fmtNum(r.protein)} g Eiweiß` : '',
  ].filter(Boolean);
  const pref = recipePref(state, r.name);
  let html = '<div class="recipe">';
  html += `<div class="pref-bar">
    <button class="pref-btn ${pref === 'fav' ? 'on fav' : ''}" data-action="recipe-pref" data-value="fav" aria-pressed="${pref === 'fav'}">${pref === 'fav' ? '★ Favorit' : '☆ Favorit'}</button>
    <button class="pref-btn ${pref === 'paused' ? 'on paused' : ''}" data-action="recipe-pref" data-value="paused" aria-pressed="${pref === 'paused'}">${pref === 'paused' ? '⏸ Pausiert' : '⏸ Pausieren'}</button>
  </div>`;
  if (pref === 'paused') html += '<p class="hint" style="margin-top:6px">Pausiert: wird beim Abhaken und in „Anderes Gericht heute“ ausgeblendet. Nochmal tippen zum Aufheben.</p>';
  if (facts.length) html += `<div class="recipe-facts" style="margin-top:14px">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</div>`;
  if (r.kcal || r.protein) html += '<p class="hint" style="margin-top:0">Nährwerte pro Portion.</p>';
  if (base) {
    const choices = [...new Set([2, 4, base])].sort((a, b) => a - b);
    html += `<div class="section-title">Portionen</div>
      <div class="segmented" role="group" aria-label="Portionen">${choices.map((c) =>
        `<button data-action="recipe-scale" data-value="${c}" aria-pressed="${c === n}">${fmtNum(c)}${c === base ? ' (Original)' : ''}</button>`).join('')}</div>`;
    if (n !== base) html += `<p class="hint" style="margin-top:4px">Mengen umgerechnet von ${fmtNum(base)} auf ${fmtNum(n)} Portionen, gerundet. Angaben „pro Stück“ bleiben gleich.</p>`;
  }
  if (r.ingredients.length) {
    const lines = base ? scaleRecipeIngredients(r.ingredients, base, n) : r.ingredients;
    html += `<div class="section-title">Zutaten</div><div class="card" style="padding:6px 0"><ul>${lines.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`;
  }
  if (r.steps.length) {
    html += `<div class="section-title">Zubereitung</div><div class="card" style="padding:6px 0"><ol>${r.steps.map((i) => `<li>${esc(i)}</li>`).join('')}</ol></div>`;
  }
  if (r.notes.length) {
    html += `<div class="section-title">Notizen</div><div class="card pad">${r.notes.map(esc).join('<br>')}</div>`;
  }
  return html + '</div>';
}

// --- Verlauf --------------------------------------------------------------------

const halfClass = (st, future) => (future ? '' : st === null ? 'off' : st);

function viewHistory() {
  if (!state.plans.length) return welcome();
  let html = segmented('cal-mode', ui.calMode, [['month', 'Monat'], ['week', 'Woche']]);
  html += ui.calMode === 'month' ? historyMonth() : historyWeek();
  html += `
    <div class="legend">
      <span><i style="background:var(--ok)"></i>alles erledigt</span>
      <span><i style="background:var(--partial)"></i>teilweise</span>
      <span><i style="background:var(--empty)"></i>nichts</span>
      <span><i style="background:repeating-linear-gradient(45deg,transparent 0 3px,var(--sep) 3px 5px)"></i>nichts geplant</span>
    </div>`;
  return html;
}

function historyMonth() {
  const today = todayKey();
  const first = ui.calMonth;
  const n = daysInMonth(first);
  const lead = WEEKDAYS.indexOf(weekdayKey(first));
  let html = `
    <div class="cal-head">
      <button class="nav-btn" data-action="month" data-delta="-1" aria-label="Vorheriger Monat">‹</button>
      <h3>${esc(formatMonth(first))}</h3>
      <button class="nav-btn" data-action="month" data-delta="1" aria-label="Nächster Monat" ${first >= startOfMonth(today) ? 'disabled' : ''}>›</button>
    </div>
    <p class="hint" style="margin:0 4px 8px;text-align:center">Obere Hälfte: Training · untere Hälfte: Ernährung</p>
    <div class="cal">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d) => `<div class="dow">${d}</div>`).join('')}`;
  for (let i = 0; i < lead; i++) html += '<div class="cal-day blank"></div>';
  let tDone = 0; let tPlanned = 0; let nDone = 0; let nPlanned = 0;
  for (let i = 0; i < n; i++) {
    const d = addDays(first, i);
    const future = d > today;
    const st = dayStatus(state, d);
    if (!future) {
      if (st.training !== null) tPlanned++;
      if (st.training === 'done') tDone++;
      if (st.nutrition !== null) nPlanned++;
      if (st.nutrition === 'done') nDone++;
    }
    html += `<button class="cal-day ${d === today ? 'today' : ''} ${future ? 'future' : ''}" data-action="open-day" data-date="${d}"
      aria-label="${esc(formatLong(d))}: Training ${statusLabel(st.training)}, Ernährung ${statusLabel(st.nutrition)}">
      <div class="half ${halfClass(st.training, future)}"></div><div class="half ${halfClass(st.nutrition, future)}"></div>
      <span class="num">${i + 1}</span></button>`;
  }
  html += '</div>';
  html += statsHtml(tDone, tPlanned, nDone, nPlanned, 'bisher in diesem Monat');
  return html;
}

function statusLabel(st) {
  return { done: 'erledigt', partial: 'teilweise', none: 'offen' }[st] || 'nichts geplant';
}

function statsHtml(tDone, tPlanned, nDone, nPlanned, label) {
  return `
    <div class="stats">
      <div class="stat"><div class="k">Trainings</div><div class="v">${tDone}<small> / ${tPlanned}</small></div></div>
      <div class="stat"><div class="k">Ernährung grün</div><div class="v">${nDone}<small> / ${nPlanned} Tage</small></div></div>
    </div>
    <p class="hint">${label}</p>`;
}

function historyWeek() {
  const today = todayKey();
  const ws = ui.calWeek;
  let html = `
    <div class="cal-head">
      <button class="nav-btn" data-action="week" data-delta="-1" aria-label="Vorherige Woche">‹</button>
      <h3>KW ${isoWeek(ws)} <span style="font-weight:400;color:var(--muted);font-size:15px">${esc(formatShort(ws))} – ${esc(formatShort(addDays(ws, 6)))}</span></h3>
      <button class="nav-btn" data-action="week" data-delta="1" aria-label="Nächste Woche" ${ws >= startOfWeek(today) ? 'disabled' : ''}>›</button>
    </div><div class="card">`;
  for (let i = 0; i < 7; i++) {
    const d = addDays(ws, i);
    const future = d > today;
    const st = dayStatus(state, d);
    const t = trainingFor(state, d);
    const tLabel = !t ? 'kein Plan' : t.rest ? 'Ruhetag' : t.title;
    html += `<button class="row" data-action="open-day" data-date="${d}" ${future ? 'style="opacity:.5"' : ''}>
      <div class="main"><div class="title">${esc(WEEKDAY_NAMES[weekdayKey(d)])}${d === today ? '<span class="today-mark">HEUTE</span>' : ''}</div>
      <div class="sub">${esc(tLabel)}</div></div>
      <span class="status-dot ${future ? '' : halfClass(st.training, false)}" title="Training"></span>
      <span class="status-dot ${future ? '' : halfClass(st.nutrition, false)}" title="Ernährung"></span>
      <span class="chev">›</span></button>`;
  }
  html += '</div><p class="hint" style="text-align:right">Punkte: Training · Ernährung</p>';
  const s = weekStats(state, ws);
  html += statsHtml(s.trainingDone, s.trainingPlanned, s.nutritionDone, s.nutritionPlanned, 'in dieser Woche');
  return html;
}

// --- Ziele ---------------------------------------------------------------------

function viewGoals() {
  const plan = currentPlan(state);
  if (!plan) return welcome();
  if (!plan.goals.length) {
    return `<div class="card empty-state" style="margin-top:16px"><h2>Noch keine Ziele</h2>
      <p>Ziele kommen unter „# Ziele“ in deine Plan-Datei, z. B.<br><code>- Körpergewicht | 80 kg | bis 2027-06-01</code><br><code>- Training pro Woche | 4</code></p></div>`;
  }
  return plan.goals.map((g, i) => `<div class="section-title">${g.type === 'habit' ? 'Gewohnheit' : g.type === 'number' ? 'Ziel' : 'Vorsatz'}</div>${goalCard(g, i)}`).join('');
}

function goalCard(g, i) {
  if (g.type === 'text') {
    return `<div class="card pad"><h3 style="margin:0;font-size:20px">${esc(g.name)}</h3>${g.note ? `<p class="sub" style="margin:6px 0 0;color:var(--muted)">${esc(g.note)}</p>` : ''}</div>`;
  }
  if (g.type === 'habit') {
    const p = habitGoalProgress(state, g);
    const ratio = Math.min(1, p.current / p.target);
    const max = Math.max(p.target, ...p.history.map((h) => h.count), 1);
    const thisWeek = startOfWeek(todayKey());
    return `<div class="card pad">
      <h3 style="margin:0;font-size:20px">${esc(g.name)}</h3>
      ${g.note ? `<div class="sub" style="color:var(--muted);font-size:14px">${esc(g.note)}</div>` : ''}
      <div class="goal-value"><span class="big">${p.current}</span><span class="of">von ${fmtNum(p.target)} diese Woche${p.current >= p.target ? ' 🎉' : ''}</span></div>
      <div class="progress"><div style="width:${ratio * 100}%"></div></div>
      ${p.history.length > 1 ? `
        <div class="weeks" aria-label="Letzte Wochen">${p.history.map((h) => `<div class="${h.count >= p.target ? 'hit' : ''} ${h.weekStart === thisWeek ? 'cur' : ''}" style="height:${Math.max(8, (h.count / max) * 100)}%" title="KW ${isoWeek(h.weekStart)}: ${h.count}"></div>`).join('')}</div>
        <p class="hint" style="margin:6px 0 0">Letzte ${p.history.length} Wochen · grün = Ziel erreicht</p>` : ''}
    </div>`;
  }
  // Zahlenziel
  const p = numberGoalProgress(state, g);
  const unit = g.unit ? ` ${esc(g.unit)}` : '';
  let deadline = '';
  if (g.deadline) {
    const left = diffDays(g.deadline, todayKey());
    deadline = `bis ${esc(formatDate(g.deadline))} · ${left >= 0 ? `noch ${left} Tage` : 'abgelaufen'}`;
  }
  let html = `<div class="card pad">
    <h3 style="margin:0;font-size:20px">${esc(g.name)}</h3>
    ${deadline ? `<div style="color:var(--muted);font-size:14px">${deadline}</div>` : ''}
    ${g.note ? `<div class="sub" style="color:var(--muted);font-size:14px">${esc(g.note)}</div>` : ''}
    <div class="goal-value"><span class="big">${p.current === null ? '–' : fmtNum(p.current)}${unit}</span><span class="of">Ziel ${fmtNum(g.target)}${unit}</span></div>`;
  if (p.ratio !== null) {
    html += `<div class="progress"><div style="width:${p.ratio * 100}%"></div></div>
      <p class="hint" style="margin:6px 0 0">${p.reached ? 'Ziel erreicht 🎉' : `${Math.round(p.ratio * 100)} % geschafft`} · Start ${fmtNum(p.start)}${unit}</p>`;
    html += sparkline(p.values, g.target);
  } else {
    html += '<p class="hint" style="margin:0">Trag deinen aktuellen Wert ein – der erste Wert ist dein Startpunkt.</p>';
  }
  html += `<form class="goal-input" data-action="add-value" data-goal="${i}">
      <input type="text" inputmode="decimal" pattern="\\s*-?[0-9]+([.,][0-9]+)?\\s*" autocomplete="off" placeholder="Wert heute${unit ? ` (${esc(g.unit)})` : ''}" aria-label="Neuer Wert für ${esc(g.name)}" required>
      <button type="submit">Eintragen</button>
    </form>`;
  if (p.values.length) {
    html += `<details class="values-list"><summary>Alle Einträge (${p.values.length})</summary>
      ${[...p.values].reverse().map((v) => `<div class="vrow"><span>${esc(formatDate(v.date))}</span><span>${fmtNum(v.value)}${unit}
        <button class="text-btn danger" style="font-size:15px;margin-left:12px" data-action="del-value" data-goal="${i}" data-date="${v.date}">Löschen</button></span></div>`).join('')}
    </details>`;
  }
  return html + '</div>';
}

function sparkline(values, target) {
  if (values.length < 2) return '';
  const W = 300; const H = 56; const P = 6;
  const nums = values.map((v) => v.value).concat(target);
  const min = Math.min(...nums); const max = Math.max(...nums);
  const span = max - min || 1;
  const t0 = fromKey(values[0].date).getTime();
  const t1 = fromKey(values[values.length - 1].date).getTime();
  const tx = (d) => P + ((fromKey(d).getTime() - t0) / (t1 - t0 || 1)) * (W - 2 * P);
  const ty = (v) => H - P - ((v - min) / span) * (H - 2 * P);
  const path = values.map((v, i) => `${i ? 'L' : 'M'}${tx(v.date).toFixed(1)},${ty(v.value).toFixed(1)}`).join(' ');
  const last = values[values.length - 1];
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <line class="target" x1="0" x2="${W}" y1="${ty(target)}" y2="${ty(target)}"/>
    <path class="line" d="${path}"/>
    <circle cx="${tx(last.date)}" cy="${ty(last.value)}" r="3.5"/></svg>`;
}

// --- Einstellungen / Import ----------------------------------------------------

function openSheet(title, html) {
  $sheetTitle.textContent = title;
  $sheetBody.innerHTML = html;
  $sheetBody.scrollTop = 0;
  if (!$sheet.open) $sheet.showModal();
}

function closeSheet() {
  if ($sheet.open) $sheet.close();
}

const FORMAT_HELP = `# Training
## Montag – Push
- Bankdrücken | 4x8 | 60kg | Notiz
## Mittwoch – Ruhetag

# Ernährung
## Montag – Kochtag
### Kochen
- Rezept: Hähnchen-Bowl | 4 Portionen
### Mittag
- Rezept: Hähnchen-Bowl
- Freitext-Gericht
## Werktag
// gilt für Tage ohne eigenen Abschnitt
### Mittag
- Rezept: Hähnchen-Bowl
## Wochenende
### Frühstück (optional)
- Rezept: Protein-Pancakes

# Rezepte
## Hähnchen-Bowl
Portionen: 2
Zeit: 25 min
kcal: 620
Eiweiß: 48 g
### Zutaten
- 300 g Hähnchen
### Zubereitung
1. Anbraten …

# Ziele
- Körpergewicht | 80 kg | bis 2027-06-01
- Training pro Woche | 4
- Ernährung pro Woche | 5`;

function planSummaryLine(entry) {
  const s = summarizePlan(parsed(entry.raw));
  return `<span style="color:var(--muted);font-size:15px">${s.trainingDays} Trainingstage · ${s.meals} Mahlzeiten · ${s.recipes} Rezepte · ${s.goals} Ziele</span>`;
}

const nextMonday = (today) => addDays(startOfWeek(today), 7);

function openSettings() {
  const today = todayKey();
  const entry = state.plans.length ? state.plans[state.plans.length - 1] : null;
  const active = planEntryForDate(state, today);
  const scheduled = scheduledPlan(state, today);
  let status = '';
  if (active) {
    status += `<div class="card pad">Aktiver Plan seit <strong>${esc(formatDate(active.from))}</strong><br>${planSummaryLine(active)}</div>`;
  }
  if (scheduled) {
    status += `<div class="card pad">📅 Geplant ab <strong>${esc(formatLong(scheduled.from))}</strong><br>${planSummaryLine(scheduled)}
      <div style="margin-top:8px"><button class="text-btn danger" style="font-size:15px" data-action="drop-scheduled">Geplanten Plan verwerfen</button></div></div>`;
  }
  if (!status) status = '<div class="card pad"><span style="color:var(--muted)">Noch kein Plan importiert.</span></div>';
  // Vorschlag fürs Startdatum: heute – oder das Datum eines bereits eingeplanten Plans
  const defaultFrom = scheduled ? scheduled.from : today;
  const minFrom = state.plans.length ? addDays(today, -BACKFILL_DAYS) : today;
  openSheet('Einstellungen', `
    <div class="section-title">Plan</div>
    ${status}
    <div class="section-title">Plan importieren oder ändern</div>
    <textarea class="plan" id="plan-text" spellcheck="false" autocapitalize="off" autocomplete="off"
      placeholder="Plan-Text hier einfügen …"></textarea>
    <div id="plan-check"></div>
    <div class="card" style="margin-top:10px">
      <div class="row">
        <label class="main" for="plan-from"><div class="title">Gilt ab</div><div class="sub" id="plan-from-label"></div></label>
        <input type="date" id="plan-from" class="date-input" value="${defaultFrom}" min="${minFrom}" required>
      </div>
      <div class="row" style="gap:16px">
        <button class="text-btn" style="font-size:15px" data-action="from-today">Heute</button>
        <button class="text-btn" style="font-size:15px" data-action="from-monday">Nächster Montag</button>
      </div>
    </div>
    <div style="margin-top:10px">
      <button class="btn" id="apply-plan" data-action="apply-plan" disabled>Übernehmen</button>
      <label class="btn secondary" style="text-align:center">Datei wählen …<input type="file" id="plan-file"></label>
      ${entry ? '<button class="btn secondary" data-action="edit-current">Aktuellen Plan bearbeiten</button>' : ''}
      <button class="btn secondary" data-action="fill-example">Beispielplan einfügen</button>
    </div>
    <p class="hint">Der Verlauf bleibt erhalten. Vergangene Tage zeigen weiterhin den Plan, der damals galt.
      Enthält der Text nur einzelne Abschnitte (z. B. nur „# Training“), bleiben die übrigen aus dem aktuellen Plan erhalten.</p>
    <details style="margin-top:12px"><summary class="text-btn" style="list-style:none">Format-Spickzettel anzeigen</summary>
      <pre class="card pad" style="white-space:pre-wrap;font-size:13px;margin-top:8px">${esc(FORMAT_HELP)}</pre>
    </details>

    <div class="section-title">Backup</div>
    <button class="btn secondary" data-action="export">Backup exportieren</button>
    <label class="btn secondary" style="text-align:center">Backup wiederherstellen …<input type="file" id="backup-file" accept=".json,application/json"></label>
    <p class="hint">Speichert alles (Pläne, Häkchen, Werte) als eine Datei, z. B. in „Dateien → Auf meinem iPhone“. Lösch die App vom Home-Bildschirm, sind ohne Backup alle Daten weg.</p>

    <div class="section-title">Daten</div>
    <button class="btn danger" data-action="reset">Alle Daten löschen</button>
    <p class="hint" style="text-align:center;margin-top:24px">Fitplan ${APP_VERSION} · Daten nur auf diesem Gerät</p>
  `);
  updateFromLabel();
}

function updateFromLabel() {
  const input = document.getElementById('plan-from');
  const label = document.getElementById('plan-from-label');
  const btn = document.getElementById('apply-plan');
  if (!input || !label) return;
  const today = todayKey();
  const from = input.value || today;
  const d = diffDays(from, today);
  label.textContent = d === 0 ? 'heute' : d > 0 ? `${formatLong(from)} (in ${d} ${d === 1 ? 'Tag' : 'Tagen'})` : `${formatLong(from)} (rückwirkend)`;
  if (btn) btn.textContent = d === 0 ? 'Übernehmen (gilt ab heute)' : `Übernehmen (gilt ab ${formatShort(from)})`;
}

function checkPlanText() {
  const ta = document.getElementById('plan-text');
  const out = document.getElementById('plan-check');
  const btn = document.getElementById('apply-plan');
  if (!ta || !out) return;
  if (!ta.value.trim()) { out.innerHTML = ''; btn.disabled = true; return; }
  const { raw, kept } = mergedPlanText(ta.value);
  const p = parsePlan(raw);
  const s = summarizePlan(p);
  const empty = !s.trainingDays && !s.meals && !s.recipes && !s.goals;
  let html = empty
    ? '<div class="warnings" style="padding-left:14px">Nichts erkannt. Beginnt der Text mit „# Training“, „# Ernährung“, „# Rezepte“ oder „# Ziele“?</div>'
    : `<div class="ok-box">Erkannt: ${s.trainingDays} Trainingstage · ${s.meals} Mahlzeiten · ${s.recipes} Rezepte · ${s.goals} Ziele${kept.length
      ? `<br><span style="font-size:14px">Unverändert aus dem aktuellen Plan: ${kept.map((k) => SECTION_LABELS[k]).join(', ')}</span>` : ''}</div>`;
  if (p.warnings.length) {
    html += `<ul class="warnings">${p.warnings.slice(0, 20).map((w) => `<li>${esc(w)}</li>`).join('')}${p.warnings.length > 20 ? `<li>… und ${p.warnings.length - 20} weitere</li>` : ''}</ul>`;
  }
  out.innerHTML = html;
  btn.disabled = empty;
}

// Abschnitte, die im neuen Text fehlen, aus dem zuletzt importierten Plan übernehmen.
function mergedPlanText(text) {
  const last = state.plans.length ? state.plans[state.plans.length - 1].raw : null;
  return mergePlanText(text, last);
}

// Gibt das tatsächliche Startdatum zurück.
function applyPlan(raw, chosenFrom) {
  const today = todayKey();
  let from = chosenFrom || today;
  if (from < addDays(today, -BACKFILL_DAYS)) from = addDays(today, -BACKFILL_DAYS);
  // Beim allerersten Plan ab heute: eine Woche rückwirkend, damit man nachtragen kann.
  if (!state.plans.length && from === today) from = addDays(today, -BACKFILL_DAYS);
  commit(addPlanVersion(state, raw, from));
  return from;
}

async function fetchExample() {
  const res = await fetch('beispiel-plan.md', { cache: 'no-cache' });
  if (!res.ok) throw new Error('Beispielplan nicht gefunden');
  return res.text();
}

async function exportBackup() {
  const blob = backupBlob(state);
  const name = `fitplan-backup-${todayKey()}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Fitplan Backup' });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Ereignisse --------------------------------------------------------------

document.addEventListener('click', async (ev) => {
  const tabBtn = ev.target.closest('[data-tab]');
  if (tabBtn) {
    ui.tab = tabBtn.dataset.tab;
    if (ui.tab === 'today') ui.date = todayKey();
    render();
    window.scrollTo(0, 0);
    return;
  }
  const el = ev.target.closest('[data-action]');
  if (!el || el.tagName === 'SELECT' || el.tagName === 'FORM') return;
  const a = el.dataset.action;

  switch (a) {
    case 'toggle-ex':
      haptic();
      commit(toggleExercise(state, ui.date, el.dataset.name));
      break;
    case 'all-ex': {
      const t = trainingFor(state, ui.date);
      commit(setAllExercises(state, ui.date, t.exercises.map((e) => e.name), el.dataset.value === '1'));
      break;
    }
    case 'reset-meal':
      commit(setMealOverride(state, ui.date, el.dataset.slot, null));
      break;
    case 'recipe-pref': {
      const plan = ui.tab === 'today' ? currentPlanFor(ui.date) : currentPlan(state);
      const r = ui.recipe && findRecipe(plan, ui.recipe.name);
      if (!r) break;
      const want = el.dataset.value;
      const next = recipePref(state, r.name) === want ? null : want;
      commit(setRecipePref(state, r.name, next));
      const top = $sheetBody.scrollTop;
      $sheetBody.innerHTML = recipeHtml(r, ui.recipe.portions);
      $sheetBody.scrollTop = top;
      toast(next === 'fav' ? '★ Als Favorit markiert' : next === 'paused' ? 'Pausiert – wird in Auswahlen ausgeblendet' : 'Markierung entfernt');
      break;
    }
    case 'toggle-block':
      toggleCollapsed(el.dataset.key);
      render();
      break;
    case 'toggle-meal':
      haptic();
      commit(toggleMeal(state, ui.date, el.dataset.slot, Number(el.dataset.idx)));
      break;
    case 'recipe': {
      const plan = ui.tab === 'today' ? currentPlanFor(ui.date) : currentPlan(state);
      const r = findRecipe(plan, el.dataset.name);
      if (r) openRecipe(r, Number(el.dataset.portions) || null);
      break;
    }
    case 'recipe-scale': {
      const plan = ui.tab === 'today' ? currentPlanFor(ui.date) : currentPlan(state);
      const r = ui.recipe && findRecipe(plan, ui.recipe.name);
      if (r) {
        ui.recipe.portions = Number(el.dataset.value);
        const top = $sheetBody.scrollTop;
        $sheetBody.innerHTML = recipeHtml(r, ui.recipe.portions);
        $sheetBody.scrollTop = top;
      }
      break;
    }
    case 'day':
      ui.date = addDays(ui.date, Number(el.dataset.delta));
      render();
      break;
    case 'go-today':
      ui.date = todayKey();
      render();
      break;
    case 'plan-tab':
      ui.planTab = el.dataset.value;
      render();
      break;
    case 'cal-mode':
      ui.calMode = el.dataset.value;
      render();
      break;
    case 'month':
      ui.calMonth = addMonths(ui.calMonth, Number(el.dataset.delta));
      render();
      break;
    case 'week':
      ui.calWeek = addDays(ui.calWeek, 7 * Number(el.dataset.delta));
      render();
      break;
    case 'open-day':
      ui.date = el.dataset.date;
      ui.tab = 'today';
      render();
      window.scrollTo(0, 0);
      break;
    case 'del-value': {
      const g = currentPlan(state).goals[Number(el.dataset.goal)];
      if (g && confirm(`Eintrag vom ${formatDate(el.dataset.date)} löschen?`)) {
        commit(removeGoalValue(state, g.name, el.dataset.date));
      }
      break;
    }
    case 'open-settings':
      openSettings();
      break;
    case 'close-sheet':
      closeSheet();
      break;
    case 'load-example':
      try {
        applyPlan(await fetchExample());
        toast('Beispielplan geladen');
      } catch (e) { toast(e.message); }
      break;
    case 'fill-example':
      try {
        document.getElementById('plan-text').value = await fetchExample();
        checkPlanText();
      } catch (e) { toast(e.message); }
      break;
    case 'edit-current':
      document.getElementById('plan-text').value = state.plans[state.plans.length - 1].raw;
      checkPlanText();
      document.getElementById('plan-text').focus();
      break;
    case 'apply-plan': {
      const chosen = document.getElementById('plan-from').value || todayKey();
      const from = applyPlan(mergedPlanText(document.getElementById('plan-text').value).raw, chosen);
      closeSheet();
      toast(from > todayKey() ? `Plan gilt ab ${formatLong(from)}` : 'Plan übernommen');
      break;
    }
    case 'from-today':
    case 'from-monday': {
      const today = todayKey();
      document.getElementById('plan-from').value = a === 'from-today' ? today : nextMonday(today);
      updateFromLabel();
      break;
    }
    case 'drop-scheduled': {
      const sch = scheduledPlan(state);
      if (sch && confirm(`Den ab ${formatLong(sch.from)} geplanten Plan verwerfen?`)) {
        commit(dropScheduledPlans(state));
        openSettings();
        toast('Geplanter Plan verworfen');
      }
      break;
    }
    case 'export':
      exportBackup();
      break;
    case 'reset':
      if (confirm('Wirklich ALLE Daten löschen? Pläne, Häkchen und Werte sind danach weg. Mach vorher ein Backup.')
        && confirm('Letzte Chance: endgültig löschen?')) {
        commit(emptyState());
        closeSheet();
        toast('Alle Daten gelöscht');
      }
      break;
    default:
      break;
  }
});

document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (el.id === 'plan-from') {
    updateFromLabel();
    return;
  }
  if (el.dataset?.action === 'set-meal-override') {
    commit(setMealOverride(state, ui.date, el.dataset.slot, el.value || null));
    return;
  }
  if (el.dataset?.action === 'set-training-day') {
    commit(setTrainingDay(state, ui.date, el.value || null));
    return;
  }
  if (el.id === 'plan-file' && el.files[0]) {
    document.getElementById('plan-text').value = await el.files[0].text();
    el.value = '';
    checkPlanText();
    return;
  }
  if (el.id === 'backup-file' && el.files[0]) {
    try {
      const data = validate(JSON.parse(await el.files[0].text()));
      if (confirm('Backup wiederherstellen? Alle aktuellen Daten auf diesem Gerät werden ersetzt.')) {
        commit(data);
        closeSheet();
        toast('Backup wiederhergestellt');
      }
    } catch (e) {
      toast(e instanceof SyntaxError ? 'Datei ist kein gültiges Backup.' : e.message);
    }
    el.value = '';
  }
});

let checkTimer;
document.addEventListener('input', (ev) => {
  if (ev.target.id === 'plan-text') {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(checkPlanText, 250);
  }
});

document.addEventListener('submit', (ev) => {
  const form = ev.target.closest('form[data-action="add-value"]');
  if (!form) return;
  ev.preventDefault();
  const input = form.querySelector('input');
  const value = parseFloat(String(input.value).replace(',', '.'));
  if (Number.isNaN(value)) return;
  const g = currentPlan(state).goals[Number(form.dataset.goal)];
  if (!g) return;
  commit(addGoalValue(state, g.name, todayKey(), value));
  toast('Wert eingetragen');
});

// Tippen auf den Hintergrund schließt das Sheet
$sheet.addEventListener('click', (ev) => { if (ev.target === $sheet) closeSheet(); });

// Tageswechsel, während die App offen/im Hintergrund war
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const now = todayKey();
  if (now !== ui.lastToday) {
    if (ui.date === ui.lastToday) ui.date = now;
    ui.lastToday = now;
    render();
  }
});

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service Worker nicht registriert', e));
}

render();
