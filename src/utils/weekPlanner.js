// Layout of a 7-day plan built from the coach's rule-based split
// (trainingMetrics.planTargets): which day gets the long ride, the hard sessions
// and the easy ones, and what to do in each. Saving the plan and matching rides
// to its sessions is in weekProgress.js.
// A week here is 7 entries indexed by days from its start, not by weekday.
import { addDays, format } from 'date-fns';
import { es } from 'date-fns/locale';
import { intervalsFor } from './trainingMetrics';
import { parseTrainingDays } from './trainingDays';

export const DAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

export { parseTrainingDays };

/** 0 = Monday … 6 = Sunday */
export const weekdayOf = (date) => (date.getDay() + 6) % 7;

/** "Viernes": the weekday of day `d` of a week that starts on `start` */
export const dayName = (start, d) => DAY_NAMES[weekdayOf(addDays(start, d))];

/** The long ride and the intervals: sessions that need recovery around them. */
export const isDemanding = (s) => s?.kind === 'intensa' || s?.kind === 'larga';

/**
 * Put each session of the split on a day of the 7 days from `start`.
 * Long ride on the weekend; hard sessions as far as possible from the long ride
 * and from each other, so a hard day is never followed by another hard one when
 * the days allow it.
 * @param {Array<{hours, kind}>} split
 * @param {number[]} preferredDays - weekdays (0 = Monday) from the profile; other days are used only if they aren't enough (empty = any day)
 * @param {Object} opts
 * @param {Date} opts.start - first day of the week
 * @param {number} [opts.from] - first day that can get a session
 * @param {Array<{day, session}>} [opts.placed] - sessions already on a day, kept there
 * @param {number[]} [opts.hardDays] - days with a hard ride (-1 = the day before `start`), kept away from hard sessions
 * @param {number[]} [opts.easyDays] - days that can only get an easy session
 * @returns {Array<{hours, kind} | null>} 7 entries by day from `start`, null = rest
 */
export function assignDays(split, preferredDays = [], { start, from = 0, placed = [], hardDays = [], easyDays = [] } = {}) {
    const first = weekdayOf(start);
    const wd = (d) => (first + d) % 7;
    const week = Array(7).fill(null);
    const used = hardDays.map(day => ({ day, kind: 'intensa' })); // { day, kind }
    for (const { day, session } of placed) {
        week[day] = session;
        used.push({ day, kind: session.kind });
    }

    const open = [0, 1, 2, 3, 4, 5, 6].filter(d => d >= from && !week[d]);
    const n = Math.min(split.length, open.length);
    const free = new Set(open.filter(d => !preferredDays.length || preferredDays.includes(wd(d))));
    // Not enough of those days left: add the ones farthest from the days in use
    while (free.size < n) {
        const taken = [...free, ...used.map(u => u.day)];
        const gap = (d) => Math.min(7, ...taken.map(t => Math.abs(t - d)));
        free.add(open.filter(d => !free.has(d)).sort((a, b) => gap(b) - gap(a) || a - b)[0]);
    }

    const take = (session, score) => {
        // An easy-only day gets a hard session only when no other is left
        const total = (d) => score(d) - (isDemanding(session) && easyDays.includes(d) ? 100 : 0);
        const day = [...free].sort((a, b) => total(b) - total(a) || a - b)[0];
        free.delete(day);
        week[day] = session;
        used.push({ day, kind: session.kind });
    };
    const distanceTo = (day, kinds) => {
        const ds = used.filter(u => kinds.includes(u.kind)).map(u => Math.abs(u.day - day));
        return ds.length ? Math.min(...ds) : 7;
    };

    const ordered = [...split].sort((a, b) => order(a) - order(b)).slice(0, n);
    // With several hard sessions, a day between them is enough: more would leave no room for the next
    const hardGap = ordered.filter(s => s.kind === 'intensa').length > 1 ? 2 : 3;
    for (const s of ordered) {
        if (s.kind === 'larga') take(s, d => (wd(d) === 5 ? 3 : wd(d) === 6 ? 2 : 0) + d / 10 - (distanceTo(d, ['intensa']) < 2 ? 4 : 0));
        else if (s.kind === 'intensa') take(s, d => Math.min(distanceTo(d, ['larga', 'intensa']), hardGap) * 10 - d);
        // Easy sessions: away from the hard ones when possible, then earliest
        else take(s, d => Math.min(distanceTo(d, ['larga', 'intensa', 'suave']), 2) * 10 - d);
    }
    return week;
}

/** Order of importance: long ride, hard sessions, easy ones. */
export const order = (s) => ({ larga: 0, intensa: 1, suave: 2 }[s.kind] ?? 3);

export const fmtH = (h) => {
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
    const out = [];
    for (let d = 0; d < 6; d++) {
        if (isDemanding(week[d]) && isDemanding(week[d + 1])) {
            out.push(`${dayName(start, d)} y ${dayName(start, d + 1).toLowerCase()} quedan seguidos con sesiones exigentes: deja un día suave o de descanso entre ellos.`);
        }
    }
    return out;
}

export const weekLabel = (start) =>
    `${format(start, "d 'de' MMMM", { locale: es })} al ${format(addDays(start, 6), "d 'de' MMMM", { locale: es })}`;

/**
 * Plan for the coach's chat: one line per day.
 * @param {string[]} [status] - what happened with each day's session, by day
 */
export function weekPlanText(start, week, opts, status = []) {
    return week.map((s, d) => {
        const day = `${dayName(start, d)} ${format(addDays(start, d), 'd/M')}`;
        if (!s) return `${day}: descanso`;
        const { title, detail } = describeSession(s, opts);
        return `${day}: ${title}${status[d] ? ` [${status[d]}]` : ''}. ${detail}`;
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
            // Same session, same event: exporting again after a change moves it
            `UID:${format(start, 'yyyyMMdd')}-${s.id}@bike-routes`,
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
