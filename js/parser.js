// Parser für das Plan-Textformat (Markdown-artig).
// Ergebnis: { training, nutrition, recipes, goals, warnings }

export const WEEKDAYS = ['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so'];
export const WEEKDAY_NAMES = {
  mo: 'Montag', di: 'Dienstag', mi: 'Mittwoch', do: 'Donnerstag',
  fr: 'Freitag', sa: 'Samstag', so: 'Sonntag',
};

const DAY_ALIASES = {
  montag: 'mo', mo: 'mo',
  dienstag: 'di', di: 'di',
  mittwoch: 'mi', mi: 'mi',
  donnerstag: 'do', do: 'do',
  freitag: 'fr', fr: 'fr',
  samstag: 'sa', sa: 'sa',
  sonntag: 'so', so: 'so',
};

const SECTION_ALIASES = {
  training: 'training', trainingsplan: 'training',
  ernährung: 'nutrition', ernaehrung: 'nutrition', ernährungsplan: 'nutrition', essen: 'nutrition',
  rezepte: 'recipes', rezept: 'recipes',
  ziele: 'goals', ziel: 'goals',
};

const DAYTYPE_ALIASES = {
  werktag: 'werktag', werktage: 'werktag', 'mo-fr': 'werktag', wochentag: 'werktag', wochentage: 'werktag',
  wochenende: 'wochenende', 'sa-so': 'wochenende',
};

const norm = (s) => s.trim().toLowerCase();
const splitFields = (s) => s.split('|').map((f) => f.trim());

function parseHeading(line) {
  const m = /^(#{1,3})\s+(.*)$/.exec(line);
  return m ? { level: m[1].length, text: m[2].trim() } : null;
}

function parseListItem(line) {
  const m = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
  return m ? m[1].trim() : null;
}

// "Montag – Push" / "Montag: Push" / "Mo - Push" / "Montag"
function parseDayHeading(text) {
  const m = /^([A-Za-zÄÖÜäöüß]+)\s*(?:[–—:-]\s*(.*))?$/.exec(text);
  if (!m) return null;
  const day = DAY_ALIASES[norm(m[1])];
  if (!day) return null;
  return { day, title: (m[2] || '').trim() };
}

function parseNumber(s) {
  const m = /-?\d+(?:[.,]\d+)?/.exec(s);
  return m ? parseFloat(m[0].replace(',', '.')) : null;
}

const WEIGHT_RE = /^\s*(?:\d+(?:[.,]\d+)?\s*(?:kg|lbs?|g)|bw|kg|körpergewicht)\b/i;
const SETS_RE = /^\s*\d+\s*[x×]\s*[\d\-–]+/i;
const DATE_RE = /(\d{4}-\d{2}-\d{2})|(\d{1,2})\.(\d{1,2})\.(\d{4})/;

export function parseDate(s) {
  const m = DATE_RE.exec(s);
  if (!m) return null;
  if (m[1]) return m[1];
  return `${m[4]}-${m[3].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

function parseExercise(text) {
  const [name, ...rest] = splitFields(text);
  const ex = { name, sets: '', weight: '', note: '' };
  const notes = [];
  for (const f of rest) {
    if (!f) continue;
    if (!ex.sets && SETS_RE.test(f)) ex.sets = f;
    else if (!ex.weight && WEIGHT_RE.test(f)) ex.weight = f;
    else if (!ex.sets && !ex.weight && /^\d/.test(f)) ex.sets = f; // z. B. "3 Runden"
    else notes.push(f);
  }
  ex.note = notes.join(' · ');
  return ex;
}

// "Rezept: Name | 4 Portionen | Notiz" oder "Freitext"
function parseMealEntry(text) {
  const [first, ...rest] = splitFields(text);
  const m = /^rezept\s*:\s*(.+)$/i.exec(first);
  const entry = m ? { recipe: m[1].trim(), text: m[1].trim() } : { recipe: null, text: first };
  const notes = [];
  for (const f of rest) {
    if (!f) continue;
    if (entry.portions === undefined && /^\d+(?:[.,]\d+)?\s*(portion|stück|stk|x\b|$)/i.test(f)) entry.portions = parseNumber(f);
    else notes.push(f);
  }
  if (notes.length) entry.note = notes.join(' · ');
  return entry;
}

const COOK_RE = /^(kochen|vorkochen|meal[\s-]?prep|zubereiten)\b/i;

function parseSlotHeading(text) {
  const optional = /\(\s*optional\s*\)/i.test(text);
  const name = text.replace(/\(\s*optional\s*\)/i, '').trim();
  return { name, optional };
}

function parseGoal(text, warnings, lineNo) {
  const [name, target, ...rest] = splitFields(text);
  if (!name) return null;
  const lname = norm(name);
  // Gewohnheitsziel: "... pro Woche | 4"
  if (/pro\s+woche|\/\s*woche|je\s+woche/.test(lname)) {
    let kind = null;
    if (/training|workout|sport/.test(lname)) kind = 'training';
    else if (/ernährung|ernaehrung|essen|mahlzeit/.test(lname)) kind = 'nutrition';
    if (!kind) {
      warnings.push(`Zeile ${lineNo}: Gewohnheitsziel „${name}“ – unklar ob Training oder Ernährung (Wort „Training“ oder „Ernährung“ in den Namen schreiben).`);
      return null;
    }
    const n = parseNumber(target || '');
    if (!n) {
      warnings.push(`Zeile ${lineNo}: Gewohnheitsziel „${name}“ braucht eine Zahl, z. B. „| 4“.`);
      return null;
    }
    return { type: 'habit', name, kind, perWeek: n, note: rest.filter(Boolean).join(' · ') };
  }
  // Zahlenziel: "Körpergewicht | 80 kg | bis 2027-06-01 | Notiz"
  const value = parseNumber(target || '');
  if (value === null) {
    // reines Freitext-Ziel
    return { type: 'text', name, note: [target, ...rest].filter(Boolean).join(' · ') };
  }
  const unit = (target || '').replace(/-?\d+(?:[.,]\d+)?/, '').trim();
  let deadline = null;
  const notes = [];
  for (const f of rest) {
    if (!f) continue;
    const d = parseDate(f);
    if (d && !deadline) deadline = d;
    else notes.push(f);
  }
  return { type: 'number', name, target: value, unit, deadline, note: notes.join(' · ') };
}

export function parsePlan(raw) {
  const plan = {
    training: {},            // { mo: { title, exercises: [...] } }
    // Schlüssel: 'werktag', 'wochenende' oder ein Wochentag ('mo' …). Ein Wochentag hat Vorrang.
    nutrition: { werktag: [], wochenende: [] }, // [{ name, optional, options: [{recipe, text}] }]
    nutritionTitles: {},     // { mo: 'Kochtag' }
    cooking: {},             // { mo: [{ recipe, text, portions }] }
    recipes: {},             // { name: { name, portions, time, kcal, protein, ingredients, steps, notes } }
    goals: [],
    warnings: [],
  };
  const warnings = plan.warnings;
  const lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n');

  let section = null;
  let day = null;        // Trainingstag
  let dayType = null;    // Ernährungs-Tagestyp
  let slot = null;
  let cookList = null;   // aktive "### Kochen"-Liste
  let recipe = null;
  let recipePart = null; // 'ingredients' | 'steps' | null

  lines.forEach((rawLine, i) => {
    const lineNo = i + 1;
    const line = rawLine.trim();
    if (!line || line.startsWith('//') || line.startsWith('<!--')) return;

    const h = parseHeading(line);
    if (h) {
      if (h.level === 1) {
        section = SECTION_ALIASES[norm(h.text)] || null;
        day = dayType = slot = cookList = recipe = recipePart = null;
        if (!section) warnings.push(`Zeile ${lineNo}: unbekannter Abschnitt „${h.text}“ (erlaubt: Training, Ernährung, Rezepte, Ziele).`);
        return;
      }
      if (section === 'training' && h.level === 2) {
        const d = parseDayHeading(h.text);
        if (!d) { warnings.push(`Zeile ${lineNo}: „${h.text}“ ist kein Wochentag.`); day = null; return; }
        if (plan.training[d.day]) warnings.push(`Zeile ${lineNo}: ${WEEKDAY_NAMES[d.day]} kommt doppelt vor – der spätere Eintrag gilt.`);
        const rest = /^(ruhetag|pause|frei|rest)$/i.test(d.title);
        day = d.day;
        plan.training[day] = { title: d.title || 'Training', exercises: [], rest };
        return;
      }
      if (section === 'nutrition' && h.level === 2) {
        slot = cookList = null;
        const t = DAYTYPE_ALIASES[norm(h.text)];
        const d = t ? null : parseDayHeading(h.text);
        if (!t && !d) {
          warnings.push(`Zeile ${lineNo}: „${h.text}“ – erwartet einen Wochentag, „Werktag“ oder „Wochenende“.`);
          dayType = null;
          return;
        }
        dayType = t || d.day;
        if (d && plan.nutrition[dayType]) warnings.push(`Zeile ${lineNo}: ${WEEKDAY_NAMES[dayType]} kommt im Ernährungsplan doppelt vor – der spätere Eintrag gilt.`);
        plan.nutrition[dayType] = [];
        delete plan.cooking[dayType];
        if (d?.title) plan.nutritionTitles[dayType] = d.title;
        return;
      }
      if (section === 'nutrition' && h.level === 3) {
        if (!dayType) { warnings.push(`Zeile ${lineNo}: „${h.text}“ steht vor „## Montag“/„## Werktag“/„## Wochenende“.`); return; }
        if (COOK_RE.test(h.text)) {
          slot = null;
          cookList = plan.cooking[dayType] = plan.cooking[dayType] || [];
          return;
        }
        cookList = null;
        slot = { ...parseSlotHeading(h.text), options: [] };
        plan.nutrition[dayType].push(slot);
        return;
      }
      if (section === 'recipes' && h.level === 2) {
        recipe = { name: h.text, portions: null, time: '', kcal: null, protein: null, ingredients: [], steps: [], notes: [] };
        recipePart = null;
        plan.recipes[norm(h.text)] = recipe;
        return;
      }
      if (section === 'recipes' && h.level === 3 && recipe) {
        const t = norm(h.text);
        recipePart = /zutat/.test(t) ? 'ingredients' : /zubereitung|schritt|anleitung/.test(t) ? 'steps' : null;
        if (!recipePart) warnings.push(`Zeile ${lineNo}: unbekannter Rezeptteil „${h.text}“ (erlaubt: Zutaten, Zubereitung).`);
        return;
      }
      warnings.push(`Zeile ${lineNo}: Überschrift „${h.text}“ passt hier nicht hin.`);
      return;
    }

    const item = parseListItem(line);

    if (section === 'training') {
      if (!day) { warnings.push(`Zeile ${lineNo}: Übung ohne Wochentag darüber.`); return; }
      if (item === null) { warnings.push(`Zeile ${lineNo}: Übungen mit „- “ beginnen.`); return; }
      plan.training[day].exercises.push(parseExercise(item));
      plan.training[day].rest = false;
      return;
    }

    if (section === 'nutrition') {
      if (cookList) {
        if (item === null) { warnings.push(`Zeile ${lineNo}: Kochliste-Einträge mit „- “ beginnen.`); return; }
        cookList.push(parseMealEntry(item));
        return;
      }
      if (!slot) { warnings.push(`Zeile ${lineNo}: Eintrag ohne Mahlzeit („### Mittag“) darüber.`); return; }
      if (item === null) { warnings.push(`Zeile ${lineNo}: Gerichte mit „- “ beginnen.`); return; }
      slot.options.push(parseMealEntry(item));
      return;
    }

    if (section === 'recipes') {
      if (!recipe) { warnings.push(`Zeile ${lineNo}: Text ohne Rezept-Überschrift („## Name“) darüber.`); return; }
      if (item !== null && recipePart) { recipe[recipePart].push(item); return; }
      const kv = /^([A-Za-zÄÖÜäöüß ]+)\s*:\s*(.+)$/.exec(line);
      if (kv && !recipePart) {
        const k = norm(kv[1]);
        const v = kv[2].trim();
        if (/portion/.test(k)) recipe.portions = parseNumber(v);
        else if (/zeit|dauer/.test(k)) recipe.time = v;
        else if (/kcal|kalorien/.test(k)) recipe.kcal = parseNumber(v);
        else if (/eiweiß|eiweiss|protein/.test(k)) recipe.protein = parseNumber(v);
        else recipe.notes.push(line);
        return;
      }
      if (recipePart) recipe[recipePart].push(item ?? line);
      else recipe.notes.push(item ?? line);
      return;
    }

    if (section === 'goals') {
      if (item === null) { warnings.push(`Zeile ${lineNo}: Ziele mit „- “ beginnen.`); return; }
      const g = parseGoal(item, warnings, lineNo);
      if (g) plan.goals.push(g);
      return;
    }

    warnings.push(`Zeile ${lineNo}: steht außerhalb eines Abschnitts (# Training, # Ernährung, # Rezepte, # Ziele).`);
  });

  // Querverweise prüfen
  const missing = new Set();
  const checkRef = (o) => {
    if (o.recipe && !plan.recipes[norm(o.recipe)]) missing.add(o.recipe);
  };
  for (const [key, slots] of Object.entries(plan.nutrition)) {
    for (const s of slots) {
      if (s.options.length === 0) warnings.push(`Mahlzeit „${s.name}“ (${nutritionKeyLabel(key)}) hat keine Gerichte.`);
      s.options.forEach(checkRef);
    }
  }
  for (const list of Object.values(plan.cooking)) list.forEach(checkRef);
  for (const name of missing) warnings.push(`Rezept „${name}“ wird verwendet, steht aber nicht unter „# Rezepte“.`);
  for (const t of Object.values(plan.training)) {
    if (t.exercises.length === 0) t.rest = true;
  }

  return plan;
}

// Text in seine Hauptabschnitte zerlegen: { preamble, sections: [{ key, text }] }
function splitSections(raw) {
  const lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n');
  const out = { preamble: [], sections: [] };
  let cur = null;
  for (const line of lines) {
    const m = /^#\s+(.*)$/.exec(line.trim());
    const key = m ? SECTION_ALIASES[norm(m[1])] : null;
    if (key) {
      cur = { key, lines: [line] };
      out.sections.push(cur);
    } else if (cur) cur.lines.push(line);
    else out.preamble.push(line);
  }
  return {
    preamble: out.preamble.join('\n'),
    sections: out.sections.map((s) => ({ key: s.key, text: s.lines.join('\n').replace(/\s+$/, '') })),
  };
}

const SECTION_ORDER = ['training', 'nutrition', 'recipes', 'goals'];
export const SECTION_LABELS = { training: 'Training', nutrition: 'Ernährung', recipes: 'Rezepte', goals: 'Ziele' };

// Teil-Import: Abschnitte, die im neuen Text fehlen, werden aus dem alten übernommen.
// Ergebnis: { raw, kept: ['nutrition', …] }
export function mergePlanText(newRaw, oldRaw) {
  const neu = splitSections(newRaw);
  if (!oldRaw || neu.sections.length === 0) return { raw: newRaw, kept: [] };
  const old = splitSections(oldRaw);
  const present = new Set(neu.sections.map((s) => s.key));
  const kept = old.sections.filter((s) => !present.has(s.key));
  if (!kept.length) return { raw: newRaw, kept: [] };
  const all = [...neu.sections, ...kept]
    .sort((a, b) => SECTION_ORDER.indexOf(a.key) - SECTION_ORDER.indexOf(b.key));
  // Teil-Import: Kopf des bestehenden Plans behalten (Hinweise gehören in den jeweiligen Abschnitt).
  const preamble = old.preamble.trim() ? old.preamble : neu.preamble;
  const raw = `${preamble.trim() ? `${preamble.replace(/\s+$/, '')}\n\n` : ''}${all.map((s) => s.text).join('\n\n')}\n`;
  return { raw, kept: [...new Set(kept.map((s) => s.key))] };
}

export const recipeKey = (name) => norm(name);

export function findRecipe(plan, name) {
  if (!name) return null;
  return plan.recipes[norm(name)] || null;
}

export function nutritionKeyLabel(key) {
  if (key === 'werktag') return 'Werktag';
  if (key === 'wochenende') return 'Wochenende';
  return WEEKDAY_NAMES[key] || key;
}

// Welche Ernährungs-Liste gilt für einen Wochentag? Eigener Tag vor Werktag/Wochenende.
export function nutritionKeyFor(plan, weekday) {
  if (plan.nutrition[weekday]) return weekday;
  return weekday === 'sa' || weekday === 'so' ? 'wochenende' : 'werktag';
}

export function summarizePlan(plan) {
  const trainingDays = Object.values(plan.training).filter((t) => !t.rest).length;
  const meals = Object.values(plan.nutrition).reduce((n, slots) => n + slots.length, 0);
  return {
    trainingDays,
    meals,
    recipes: Object.keys(plan.recipes).length,
    goals: plan.goals.length,
  };
}
