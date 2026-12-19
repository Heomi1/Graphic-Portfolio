// Parses the "key: value" form used in info / about / room files.
// Lines starting with "#" are comments. A line without "key:" continues the previous value,
// so long descriptions may wrap over several lines.
export function parseInfo(text, { multi = [] } = {}) {
  const out = {};
  let lastKey = null;
  for (const rawLine of String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) { lastKey = line ? lastKey : null; continue; }
    const m = line.match(/^([a-z_]+)\s*:\s*(.*)$/i);
    if (m) {
      const key = m[1].toLowerCase();
      const value = m[2].trim();
      if (multi.includes(key)) (out[key] ||= []).push(value);
      else out[key] = value;
      lastKey = multi.includes(key) ? null : key;
    } else if (lastKey) {
      out[lastKey] = `${out[lastKey]} ${line}`.trim();
    }
  }
  return out;
}

// "50 x 35", "50×35", "50 х 35" (Cyrillic х), "50 x 35 cm" → { w: 50, h: 35 }
export function parseSize(value) {
  const m = String(value || '').match(/(\d+(?:[.,]\d+)?)\s*[x×х*]\s*(\d+(?:[.,]\d+)?)/i);
  if (!m) return null;
  const w = parseFloat(m[1].replace(',', '.'));
  const h = parseFloat(m[2].replace(',', '.'));
  return w > 0 && h > 0 ? { w, h } : null;
}

// "01 - The First Picture" → { order: 1, name: "The First Picture" }
export function splitOrderName(folder) {
  const m = folder.match(/^\s*(\d+)\s*[-–—.)_]?\s*(.*)$/);
  return m ? { order: parseInt(m[1], 10), name: m[2].trim() || folder } : { order: 999, name: folder.trim() };
}

const CYR = { а:'a',б:'b',в:'v',г:'h',ґ:'g',д:'d',е:'e',є:'ie',ж:'zh',з:'z',и:'y',і:'i',ї:'i',й:'i',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ь:'',ю:'iu',я:'ia',ё:'e',ы:'y',э:'e',ъ:'' };
export function slugify(s) {
  return String(s).toLowerCase().split('').map((c) => CYR[c] ?? c).join('')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}
