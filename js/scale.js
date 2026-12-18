// Mengenangaben in Zutatenzeilen auf eine andere Portionenzahl umrechnen.
// Bewusst NICHT skaliert: Prozente ("4 %"), Temperaturen, Größen ("25 cm"), "Type 405"
// und alles mit "pro …" ("35 g Käse pro Burrito", "Pro Pizza: …").

const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75 };
const NUM = String.raw`(?:\d{1,3}(?:\.\d{3})+(?!\d)|\d+(?:,\d+)?|[½¼¾])`;
const QTY_RE = new RegExp(String.raw`(?<![\w.,])(${NUM})(?:\s*([–-])\s*(${NUM}))?(\s*)([A-Za-zÄÖÜäöüß]+)`, 'g');
const SMALL_UNIT = { kg: 'g', l: 'ml' };

const NO_SCALE_WORDS = /^(cm|mm|min|minute|minuten|sekunde|sekunden|stunde|stunden|grad|uhr|x|mal|prozent)$/i;
const MASS = /^(g|kg|ml|l)$/i;

export function parseQty(s) {
  if (FRACTIONS[s] !== undefined) return FRACTIONS[s];
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, ''));
  return Number(s.replace(',', '.'));
}

const FRAC_OUT = [[0.25, '¼'], [0.5, '½'], [0.75, '¾']];

export function formatQty(v, unit = '') {
  if (MASS.test(unit)) {
    const u = unit.toLowerCase();
    if (u === 'kg' || u === 'l') return trimNum(Math.round(v * 100) / 100);
    if (v >= 1000) return trimNum(Math.round(v / 10) * 10);
    if (v >= 100) return trimNum(Math.round(v / 5) * 5);
    if (v >= 10) return trimNum(Math.round(v));
    return trimNum(Math.round(v * 10) / 10);
  }
  // Löffel, Stück, Zehen …: auf Viertel (klein) bzw. Halbe runden
  const step = v < 4 ? 0.25 : v < 10 ? 0.5 : 1;
  const r = Math.max(step, Math.round(v / step) * step);
  const whole = Math.floor(r);
  const frac = r - whole;
  const f = FRAC_OUT.find(([x]) => Math.abs(x - frac) < 1e-9);
  if (f) return whole ? `${whole}${f[1]}` : f[1];
  return trimNum(r);
}

function trimNum(n) {
  return String(n).replace('.', ',');
}

export function scaleLine(line, factor) {
  if (!factor || factor === 1) return line;
  if (/^\s*pro\b/i.test(line)) return line;
  return line.replace(QTY_RE, (match, a, dash, b, ws, word, offset) => {
    if (NO_SCALE_WORDS.test(word)) return match;
    if (/type\s*$/i.test(line.slice(0, offset))) return match;
    // Gilt die Menge "pro Stück/Portion"? Dann nicht skalieren.
    const after = line.slice(offset + match.length);
    const segment = after.split(/[,;)(]/)[0];
    if (/\bpro\b/i.test(segment)) return match;
    let va = parseQty(a) * factor;
    let vb = dash ? parseQty(b) * factor : null;
    let unit = word;
    // 0,6 kg → 600 g
    const small = SMALL_UNIT[word.toLowerCase()];
    if (small && Math.max(va, vb ?? 0) < 1) {
      va *= 1000;
      if (vb !== null) vb *= 1000;
      unit = small;
    }
    const out = formatQty(va, unit);
    return `${dash ? `${out}${dash}${formatQty(vb, unit)}` : out}${ws}${unit}`;
  });
}

export function scaleRecipeIngredients(ingredients, from, to) {
  if (!from || !to || from === to) return ingredients;
  return ingredients.map((l) => scaleLine(l, to / from));
}
