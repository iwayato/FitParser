// Day-by-day plan for the 7 days after the analysis, built from the coach's
// rule-based split (trainingMetrics.planTargets): which day gets the long ride,
// the hard sessions and the easy ones, and what to do in each.
// A week here is 7 entries indexed by days from its start (0 = the day after
// the analysis), not by weekday.
import { startOfDay, addDays, differenceInCalendarDays, format } from 'date-fns';
import { es } from 'date-fns/locale';
import { startOf, minutesOf, intervalsFor } from './trainingMetrics';
import { parseTrainingDays } from './trainingDays';

export const DAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

export { parseTrainingDays };

// Training days when the profile doesn't say: long ride on Saturday, the rest spread out
const DEFAULT_DAYS = {
    1: [5],
    2: [2, 5],
    3: [1, 3, 5],
    4: [1, 3, 5, 6],
    5: [1, 2, 3, 5, 6],
    6: [1, 2, 3, 4, 5, 6],
    7: [0, 1, 2, 3, 4, 5, 6],
};

/** 0 = Monday … 6 = Sunday */
export const weekdayOf = (date) => (date.getDay() + 6) % 7;

/** "Viernes": the weekday of day `d` of a week that starts on `start` */
export const dayName = (start, d) => DAY_NAMES[weekdayOf(addDays(start, d))];

/** The planner covers the 7 days after the analysis day. */
export const plannerStart = (now = new Date()) => startOfDay(addDays(now, 1));

/**
 * Put each session of the split on a day of the 7 days from `start`.
 * Long ride on the weekend; hard sessions as far as possible from the long ride
 * and from each other, so a hard day is never followed by another hard one when
 * the days allow it.
 * @param {Array<{hours, kind}>} split
 * @param {number[]} preferredDays - weekdays (0 = Monday) from the profile; ignored if they don't fit the split
 * @param {Object} opts
 * @param {Date} opts.start - first day of the week
 * @param {string} [opts.before] - kind of the session the day before `start` (today's), kept away from hard ones
 * @returns {Array<{hours, kind} | null>} 7 entries by day from `start`, null = rest
 */
export function assignDays(split, preferredDays = [], { start, before = null } = {}) {
    const n = Math.min(split.length, 7);
    const weekdays = preferredDays.length >= n ? preferredDays : DEFAULT_DAYS[n] || DEFAULT_DAYS[7];
    const first = weekdayOf(start);
    const week = Array(7).fill(null);
    const free = new Set(weekdays.map(w => (w - first + 7) % 7));
    const used = before ? [{ day: -1, kind: before }] : []; // { day, kind }
    const wd = (d) => (first + d) % 7;

    const take = (session, score) => {
        const day = [...free].sort((a, b) => score(b) - score(a) || a - b)[0];
        if (day === undefined) return;
        free.delete(day);
        week[day] = session;
        used.push({ day, kind: session.kind });
    };
    const distanceTo = (day, kinds) => {
        const ds = used.filter(u => kinds.includes(u.kind)).map(u => Math.abs(u.day - day));
        return ds.length ? Math.min(...ds) : 7;
    };

    const ordered = [...split.slice(0, n)].sort((a, b) => order(a) - order(b));
    for (const s of ordered) {
        if (s.kind === 'larga') take(s, d => (wd(d) === 5 ? 3 : wd(d) === 6 ? 2 : 0) + d / 10);
        else if (s.kind === 'intensa') take(s, d => Math.min(distanceTo(d, ['larga', 'intensa']), 3) * 10 - d);
        // Easy sessions: away from the hard ones when possible, then earliest
        else take(s, d => Math.min(distanceTo(d, ['larga', 'intensa', 'suave']), 2) * 10 - d);
    }
    return week;
}
const order = (s) => ({ larga: 0, intensa: 1, suave: 2 }[s.kind] ?? 3);

const fmtH = (h) => {
    const m = Math.round(h * 60);
    return m % 60 ? `${Math.floor(m / 60) ? `${Math.floor(m / 60)} h ` : ''}${m % 60} min` : `${m / 60} h`;
};

/** "Z2 (122–142 lpm)" when the max HR is known */
function zone(label, from, to, hrMax) {
    if (!hrMax) return label;
    return `${label} (${Math.round(hrMax * from)}–${Math.round(hrMax * to)} lpm)`;
}

/** Title and concrete instructions for one session. */
export function describeSession(s, { hrMax } = {}) {
    const z2 = zone('Z2', 0.6, 0.7, hrMax);
    if (s.kind === 'larga') {
        return {
            title: `Salida larga · ${fmtH(s.hours)}`,
            detail: `Ritmo continuo en ${z2}: debes poder conversar. Come y bebe cada 30–45 min. Si el pulso sube a Z3 en subidas, baja el ritmo.`,
        };
    }
    if (s.kind === 'intensa') {
        const { reps, minutes: rep } = intervalsFor(s.hours);
        return {
            title: `Intervalos · ${fmtH(s.hours)}`,
            detail: `Calienta 15 min en Z1–Z2. Luego ${reps} × ${rep} min en ${zone('Z4–Z5', 0.8, 0.95, hrMax)} con ${rep} min suaves entre series. ` +
                `El resto del tiempo en Z2 y enfría 10 min.`,
        };
    }
    return {
        title: `Rodaje suave · ${fmtH(s.hours)}`,
        detail: `Todo en ${zone('Z1–Z2', 0.5, 0.7, hrMax)}, cadencia ágil y sin forzar en las subidas. Sirve para recuperar y sumar base.`,
    };
}

/** Problems with a (possibly edited) week: back-to-back hard days. */
export function weekWarnings(week, start) {
    const hard = (s) => s && (s.kind === 'intensa' || s.kind === 'larga');
    const out = [];
    for (let d = 0; d < 6; d++) {
        if (hard(week[d]) && hard(week[d + 1])) {
            out.push(`${dayName(start, d)} y ${dayName(start, d + 1).toLowerCase()} quedan seguidos con sesiones exigentes: deja un día suave o de descanso entre ellos.`);
        }
    }
    return out;
}

/** Minutes ridden on each day of the week (for days already past). */
export function riddenByDay(routes, weekStart) {
    const out = Array(7).fill(0);
    for (const r of routes || []) {
        if (!r?.summary?.startTime) continue;
        const d = differenceInCalendarDays(startOf(r), weekStart);
        if (d >= 0 && d < 7) out[d] += minutesOf(r);
    }
    return out;
}

export const weekLabel = (start) =>
    `${format(start, "d 'de' MMMM", { locale: es })} al ${format(addDays(start, 6), "d 'de' MMMM", { locale: es })}`;

/** Plan for the coach's chat: one line per day. */
export function weekPlanText(start, week, opts) {
    return week.map((s, d) => {
        const day = `${dayName(start, d)} ${format(addDays(start, d), 'd/M')}`;
        if (!s) return `${day}: descanso`;
        const { title, detail } = describeSession(s, opts);
        return `${day}: ${title}. ${detail}`;
    }).join('\n');
}

const icsText = (s) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

/** iCalendar file with one all-day event per session. */
export function weekToIcs(start, week, opts) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''); // UTC, e.g. 20261224T152055Z
    const events = week.flatMap((s, d) => {
        if (!s) return [];
        const day = addDays(start, d);
        const { title, detail } = describeSession(s, opts);
        return [
            'BEGIN:VEVENT',
            `UID:${format(day, 'yyyyMMdd')}-${s.kind}-${d}@bike-routes`,
            `DTSTAMP:${stamp}`,
            `DTSTART;VALUE=DATE:${format(day, 'yyyyMMdd')}`,
            `DTEND;VALUE=DATE:${format(addDays(day, 1), 'yyyyMMdd')}`,
            `SUMMARY:${icsText(`🚴 ${title}`)}`,
            `DESCRIPTION:${icsText(detail)}`,
            'END:VEVENT',
        ];
    });
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//My Bike Routes//Coach//ES', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR'].join('\r\n');
}

// ---------------------------------------------------------------------------
// Saved edits: the moved days are kept per week while the coach's split is the same
// ---------------------------------------------------------------------------

const KEY = 'coachWeekPlan';
const signature = (start, split) => `${format(start, 'yyyy-MM-dd')}|${split.map(s => `${s.kind}${s.hours}`).join(',')}`;

export function loadWeekEdits(start, split) {
    try {
        const saved = JSON.parse(localStorage.getItem(KEY));
        if (saved?.signature !== signature(start, split) || !Array.isArray(saved.order) || saved.order.length !== 7) return null;
        // order[d] = index in split, or null for rest: rebuilt from the split, never trusted as data
        const seen = new Set();
        const week = saved.order.map(i => {
            if (i === null) return null;
            if (!Number.isInteger(i) || !split[i] || seen.has(i)) throw new Error('bad plan');
            seen.add(i);
            return split[i];
        });
        return seen.size === Math.min(split.length, 7) ? week : null;
    } catch {
        return null;
    }
}

export function saveWeekEdits(start, split, week) {
    const used = new Set();
    const order = week.map(s => {
        if (!s) return null;
        const i = split.findIndex((x, j) => x === s && !used.has(j));
        used.add(i);
        return i;
    });
    localStorage.setItem(KEY, JSON.stringify({ signature: signature(start, split), order }));
}

export const clearWeekEdits = () => localStorage.removeItem(KEY);
