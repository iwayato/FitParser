// Reading the profile's free-text training days ("mar, jue, sáb", "lun a vie").
// Shared by the coach's plan (how many sessions) and the week planner (which days).

const DAY_TOKENS = [
    ['lun', 'lunes', 'lu'],
    ['mar', 'martes', 'ma'],
    ['mie', 'miercoles', 'mi', 'x'],
    ['jue', 'jueves', 'ju'],
    ['vie', 'viernes', 'vi'],
    ['sab', 'sabado', 'sa'],
    ['dom', 'domingo', 'do'],
];
const deaccent = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** "mar, jue, sáb y dom" → [1, 3, 5, 6]; "lun a vie" or "lun-vie" → [0..4]; [] when no day can be read. */
export function parseTrainingDays(text = '') {
    const days = new Set();
    const tokens = deaccent(String(text).toLowerCase()).replace(/-/g, ' a ').split(/[,;/\s.]+/).filter(Boolean);
    let prev = null;
    let range = false;
    for (const t of tokens) {
        if (t === 'a' || t === 'al') { range = prev !== null; continue; }
        const i = DAY_TOKENS.findIndex(names => names.includes(t));
        if (i < 0) { range = false; continue; }
        if (range) for (let d = prev; d <= i; d++) days.add(d);
        days.add(i);
        prev = i;
        range = false;
    }
    return [...days].sort((a, b) => a - b);
}

/**
 * Sessions per week the profile asks for: the days it names, else a number in
 * the text ("3 días por semana"), else null.
 */
export function sessionsFromTrainingDays(text = '') {
    const days = parseTrainingDays(text);
    if (days.length) return days.length;
    const n = Number(String(text).match(/\b([1-7])\b/)?.[1]);
    return n || null;
}
