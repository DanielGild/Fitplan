// Text sicher als HTML ausgeben. Links im Format [Titel](https://…) werden antippbar.
// Nur https – alles andere (z. B. javascript:) bleibt normaler Text.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export function richText(s) {
  return esc(s).replace(
    /\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g,
    '<a class="link" href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
  );
}
