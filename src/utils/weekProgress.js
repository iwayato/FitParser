// The 7-day plan as a checklist. The plan is saved when it's created and stays
// the same until the athlete changes it, so uploading a ride checks off a
// session instead of recalculating the week.
//
// Saved plan (localStorage):
//   start      'yyyy-MM-dd', first day
//   week       7 entries by day: { id, kind, hours } or null (rest)
//   suggested  the week as last suggested, to undo moves
//   hours      weekly volume it was created for
//   links      routeKey → session id, or EXTRA: set by hand, wins over the matching
//   dismissed  keys of the suggestions already answered
//   profile    training days and hours it was created with
import { addDays, differenceInCalendarDays, format, startOfDay } from 'date-fns';
import { asTomorrow, describeSplit, hasMeasuredIntensity, isHardSession, LONG_RIDE_MIN, minutesOf, r1, startOf } from './trainingMetrics';
import { assignDays, dayName, fmtH, isDemanding, order, parseTrainingDays, weekdayOf, weekLabel } from './weekPlanner';
import { routeKey } from './routeStorage';
import { reviewSession, reviewText, workShare } from './sessionReview';

const KEY = 'coachWeekPlan';
/** Link of a ride that isn't any of the plan's sessions. */
export const EXTRA = 'extra';

const KINDS = ['larga', 'intensa', 'suave'];
const dayKey = (date) => format(date, 'yyyy-MM-dd');
export const planStart = (plan) => new Date(`${plan.start}T00:00:00`);
const profileKey = (profile) => `${parseTrainingDays(profile.trainingDays).join('')}|${profile.weeklyHours ?? ''}`;
const sumHours = (sessions) => sessions.reduce((sum, s) => sum + s.hours, 0);

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

function cleanWeek(week) {
    if (!Array.isArray(week) || week.length !== 7) return null;
    const ids = new Set();
    for (const s of week) {
        if (s === null) continue;
        if (typeof s?.id !== 'string' || ids.has(s.id) || !KINDS.includes(s.kind) || !(s.hours > 0 && s.hours <= 24)) return null;
        ids.add(s.id);
    }
    return week.map(s => s && { id: s.id, kind: s.kind, hours: s.hours });
}

/** The saved plan, or null when there's none or it can't be read. */
export function loadWeekPlan() {
    try {
        const p = JSON.parse(localStorage.getItem(KEY));
        const week = cleanWeek(p?.week);
        if (!week || !/^\d{4}-\d{2}-\d{2}$/.test(p.start) || isNaN(planStart(p))) return null;
        return {
            start: p.start,
            week,
            suggested: cleanWeek(p.suggested) ?? week,
            hours: p.hours > 0 ? p.hours : sumHours(week.filter(Boolean)),
            links: Object.fromEntries(Object.entries(p.links ?? {}).filter(([, v]) => typeof v === 'string')),
            dismissed: Array.isArray(p.dismissed) ? p.dismissed.filter(k => typeof k === 'string') : [],
            profile: String(p.profile ?? ''),
        };
    } catch {
        return null;
    }
}

/** Without storage (full or blocked) the plan still works until the page is closed. */
export function saveWeekPlan(plan) {
    try {
        localStorage.setItem(KEY, JSON.stringify(plan));
    } catch (err) {
        console.error('The 7-day plan could not be saved', err);
    }
}

// ---------------------------------------------------------------------------
// Creating a plan
// ---------------------------------------------------------------------------

/**
 * New plan from the coach's week 1. It starts today with the session the rules
 * give for today; or tomorrow when today is already trained, is for recovery, or
 * isn't one of the athlete's training days.
 * @param {Object} m - computeTrainingMetrics output, without a plan applied
 */
export function createWeekPlan(m, profile = {}) {
    const today = startOfDay(m.now);
    const preferred = parseTrainingDays(profile.trainingDays);
    const sessions = m.plan.week1Split.map((s, i) => ({ id: `s${i + 1}`, kind: s.kind, hours: s.hours }));
    const t = m.today;
    const trainsToday = !t.done && t.kind !== 'descanso' && m.recovery.decision !== 'descanso o muy suave' &&
        (!preferred.length || preferred.includes(weekdayOf(today)));
    const first = trainsToday ? sessions.find(s => s.kind === t.kind) : null;

    let start, week;
    if (first) {
        start = today;
        week = assignDays(sessions.filter(s => s !== first), preferred, {
            start, from: 1, placed: [{ day: 0, session: { ...first, hours: t.hours } }],
        });
    }
    else {
        start = addDays(today, 1);
        week = assignDays(sessions, preferred, { start, hardDays: t.done && (m.last.hard || m.last.long) ? [-1] : [] });
    }
    return {
        start: dayKey(start),
        week,
        suggested: week,
        hours: sumHours(week.filter(Boolean)),
        links: {},
        dismissed: [],
        profile: profileKey(profile),
    };
}

// ---------------------------------------------------------------------------
// Matching rides to sessions
// ---------------------------------------------------------------------------

const MIN_DONE = 0.75;           // under this share of the planned time, the session is partial
const MAX_DONE = 1.5;            // over it (and by MUCH_LONGER_MIN), it's a different session
const MUCH_LONGER_MIN = 45;
const MIN_WORK = 0.5;            // share of the intervals' time in Z4–Z5 that counts as having done them
const MATCH_RATIO = [0.6, 1.75]; // ride / planned time for a ride of another day to count as the session

/** true / false, or null when the ride has no data to tell. */
function rideIsHard(route, opts) {
    if (isHardSession(route, opts)) return true;
    return hasMeasuredIntensity(route, opts) || route.summary.aerobicTrainingEffect > 0 ? false : null;
}

/** Whether the whole ride was well above Z2: a long ride may have hard climbs. */
function averagedHard({ summary: s }, { hrMax, hrMaxReliable, ftp }) {
    if (hrMax && hrMaxReliable && s.avgHeartRate) return s.avgHeartRate / hrMax >= 0.8;
    return Boolean(ftp && s.avgPower && s.avgPower / ftp >= 0.85);
}

/** How different a ride of another day is from a session (lower = closer), or null if it can't be that session. */
function matchCost(route, session, opts) {
    const ratio = minutesOf(route) / (session.hours * 60);
    if (ratio < MATCH_RATIO[0] || ratio > MATCH_RATIO[1]) return null;
    const hard = rideIsHard(route, opts);
    if ((session.kind === 'intensa' && hard === false) || (session.kind === 'suave' && hard)) return null;
    const mismatch = hard === null ? (session.kind === 'intensa' ? 0.3 : 0) : session.kind === 'larga' && hard ? 0.2 : 0;
    return Math.abs(Math.log(ratio)) + mismatch;
}

/**
 * How the rides done for a session compare with what was planned.
 * @returns {{ status: 'cumplida' | 'parcial' | 'distinta', notes: string[], harder: boolean, minutes: number, review }}
 *   review: goal met or not, what went well and what to improve (sessionReview.js)
 */
export function evaluateSession(session, rides, opts) {
    const minutes = rides.reduce((sum, r) => sum + minutesOf(r), 0);
    const planned = session.hours * 60;
    const notes = [];
    const short = minutes < planned * MIN_DONE;
    const long = minutes > planned * MAX_DONE && minutes - planned >= MUCH_LONGER_MIN;
    const levels = rides.map(r => rideIsHard(r, opts));
    const tooHard = session.kind === 'suave' ? levels.includes(true)
        : session.kind === 'larga' && rides.some(r => averagedHard(r, opts));
    // Intervals in low Z4 don't make a ride "hard", but they are what the plan asks for
    const tooEasy = session.kind === 'intensa' && levels.every(l => l === false) && !(workShare(session, rides, opts) >= MIN_WORK);

    if (tooHard) notes.push('más intensa de lo previsto');
    if (tooEasy) notes.push('tocaban intervalos y fue suave');
    if (short) notes.push('más corta de lo previsto');
    if (long) notes.push('más larga de lo previsto');
    return {
        status: tooHard || tooEasy || long ? 'distinta' : short ? 'parcial' : 'cumplida',
        notes,
        harder: tooHard || long,
        minutes,
        review: reviewSession(session, rides, opts, { minutes, short, long, tooHard, tooEasy }),
    };
}

/**
 * What happened with each session of the plan. Rides are matched by hand (links),
 * then by date, and then those of rest days with the closest session without a ride.
 * @returns {{ start, today, ended, days, extras, assigned, hardDays, hardRides, riddenHours, total, done }}
 *   today: index of today in the plan (may be out of 0–6)
 *   days: per day, null for rest, or { session, status, rides, notes, harder, minutes, review }
 *     (status also 'pendiente' or 'perdida')
 *   extras: [{ route, day }], rides that aren't any session
 *   assigned: routeKey → { id: session id | EXTRA, manual }
 */
export function weekProgress(plan, m) {
    const start = planStart(plan);
    const today = differenceInCalendarDays(m.now, start);
    const dayOf = (r) => differenceInCalendarDays(startOf(r), start);
    const rides = m.sorted
        .filter(r => dayOf(r) >= 0 && dayOf(r) < 7)
        .sort((a, b) => startOf(a) - startOf(b));

    const sessions = plan.week.filter(Boolean);
    const bySession = new Map(sessions.map(s => [s.id, []]));
    const assigned = {};
    const assign = (route, id, manual = false) => {
        assigned[routeKey(route)] = { id, manual };
        bySession.get(id)?.push(route);
    };

    const auto = rides.filter(r => {
        const link = plan.links[routeKey(r)];
        if (link !== EXTRA && !bySession.has(link)) return true;
        assign(r, link, true);
        return false;
    });
    const restDay = auto.filter(r => {
        const s = plan.week[dayOf(r)];
        if (s) assign(r, s.id);
        return !s;
    });
    for (const r of restDay) {
        const best = plan.week
            .map((s, day) => ({ s, day }))
            .filter(({ s }) => s && !bySession.get(s.id).length)
            // Similar sessions: the nearest day
            .map(({ s, day }) => ({ s, cost: matchCost(r, s, m.opts), gap: Math.abs(day - dayOf(r)) }))
            .filter(x => x.cost !== null)
            .sort((a, b) => (a.cost + a.gap * 0.05) - (b.cost + b.gap * 0.05))[0];
        assign(r, best ? best.s.id : EXTRA);
    }

    const days = plan.week.map((session, d) => {
        if (!session) return null;
        const own = bySession.get(session.id);
        if (own.length) return { session, rides: own, ...evaluateSession(session, own, m.opts) };
        return { session, rides: own, status: d < today ? 'perdida' : 'pendiente', notes: [], harder: false, minutes: 0, review: null };
    });
    const isLong = (r) => minutesOf(r) >= LONG_RIDE_MIN || sessions.some(s => s.kind === 'larga' && s.id === assigned[routeKey(r)].id);

    return {
        start,
        today,
        ended: today > 6,
        days,
        extras: rides.filter(r => assigned[routeKey(r)].id === EXTRA).map(route => ({ route, day: dayOf(route) })),
        assigned,
        // Days that need recovery after them, by what was really ridden
        hardDays: [...new Set(rides.filter(r => isHardSession(r, m.opts) || isLong(r)).map(dayOf))],
        hardRides: rides.filter(r => isHardSession(r, m.opts)).length,
        riddenHours: r1(rides.reduce((sum, r) => sum + minutesOf(r), 0) / 60),
        total: sessions.length,
        done: days.filter(d => d?.rides.length).length,
    };
}

export const STATUS_LABEL = {
    cumplida: 'cumplida', parcial: 'parcial', distinta: 'distinta', pendiente: 'pendiente', perdida: 'no realizada',
};

/** "parcial: más corta de lo previsto (35 min)", per day: for the coach's texts. */
export const statusTexts = (progress) => progress.days.map(d => {
    if (!d) return null;
    const detail = [d.notes.join(' y '), d.rides.length ? `hizo ${fmtH(d.minutes / 60)}` : ''].filter(Boolean).join(', ');
    return `${STATUS_LABEL[d.status]}${detail ? `: ${detail}` : ''}`;
});

/** The plan's session of the most recent ride that counts for one: { day, entry }, or null. */
export function lastReviewed(progress) {
    const newest = (entry) => Math.max(...entry.rides.map(startOf));
    return progress.days
        .map((entry, day) => ({ entry, day }))
        .filter(({ entry }) => entry?.review)
        .sort((a, b) => newest(b.entry) - newest(a.entry))[0] ?? null;
}

/** "Jueves 12/3, sesión de 1 h suave…: Cumpliste la meta (…)", one per session done: for the coach's texts. */
export const reviewLine = (progress, { day, entry }) =>
    `${dayName(progress.start, day)} ${format(addDays(progress.start, day), 'd/M')}, ${describeSplit([entry.session])}: ${reviewText(entry.review)}`;
export const reviewLines = (progress) => progress.days.flatMap((entry, day) => (entry?.review ? [reviewLine(progress, { day, entry })] : []));

// ---------------------------------------------------------------------------
// The plan and the coach's rules: today's session and week 1
// ---------------------------------------------------------------------------

const EASY_MAX_H = 1; // the 60 min of the "suave" recovery

/** Whether the recovery decided for a day rules out its session. */
function conflicts(session, { decision, anyLength }) {
    if (decision === 'entrenar') return false;
    return isDemanding(session) || decision !== 'suave' || (!anyLength && session.hours > EASY_MAX_H);
}

/** The next session the plan gives (today's, or tomorrow's when today is trained) and that day's recovery. */
function nextDay(progress, m) {
    const day = progress.today + (m.today.done ? 1 : 0);
    const entry = progress.days[day];
    let recovery = m.today.done ? m.nextRecovery : m.recovery;
    // The plan puts easy rides after hard ones on purpose: they are recovery too
    if (recovery.decision === 'descanso' && entry?.session.kind === 'suave') {
        // Same rules as the evening before, so the advice doesn't change overnight
        const free = m.nextRecovery.decision === 'entrenar';
        recovery = { ...recovery, decision: 'suave', detail: free ? 'solo Z1–Z2, sin forzar' : 'Z1–Z2, máximo 60 min', anyLength: free };
    }
    return { day, entry, recovery };
}

/**
 * Metrics with the running plan in place of the freshly computed week 1, so the
 * "today" card, the analysis and the chat say the same as the checklist. The
 * recovery rules still win over the plan: a hard session isn't given on a day
 * that needs rest (weekSuggestions proposes how to rearrange it).
 * @param {Object} m - computeTrainingMetrics output
 * @param {Object | null} plan - saved plan
 */
export function withWeekPlan(m, plan) {
    if (!plan) return m;
    const progress = weekProgress(plan, m);
    const split = plan.week.filter(Boolean).sort((a, b) => order(a) - order(b));
    if (progress.ended || !split.length) return m;

    const reviewed = lastReviewed(progress);
    let today = m.today;
    const { day, entry, recovery } = nextDay(progress, m);
    const pending = entry?.status === 'pendiente';
    if (day <= 6 && !(pending && conflicts(entry.session, recovery))) {
        const rest = day < 0 ? 'descanso: tu plan de la semana empieza mañana'
            : entry && !pending ? 'descanso: la sesión de ese día de tu plan ya está hecha'
                : 'descanso según tu plan de la semana';
        const s = pending
            ? { kind: entry.session.kind, hours: entry.session.hours, text: describeSplit([entry.session]) }
            : { kind: 'descanso', hours: null, text: rest };
        // Before the plan starts, keep today's easy or rest day as the rules gave it
        if (day >= 0 || recovery.decision === 'entrenar') today = { ...(m.today.done ? asTomorrow(s) : { ...s, done: false }), fromPlan: true };
    }
    else if (pending && entry.session.kind === 'suave' && recovery.decision === 'suave') {
        // Same easy session, within the time that day allows
        const s = { kind: 'suave', hours: EASY_MAX_H, text: describeSplit([{ kind: 'suave', hours: EASY_MAX_H }]) };
        today = { ...(m.today.done ? asTomorrow(s) : { ...s, done: false }), fromPlan: true };
    }

    return {
        ...m,
        today,
        recovery: m.today.done ? m.recovery : recovery,
        plan: {
            ...m.plan,
            week1Hours: sumHours(split),
            week1Split: split,
            // Limits the analysis is checked against: the plan's own sessions fit in them
            hardSessionsPerWeek: Math.max(m.plan.hardSessionsPerWeek, split.filter(s => s.kind === 'intensa').length),
            longestRideHours: Math.max(m.plan.longestRideHours, ...split.filter(s => s.kind === 'larga').map(s => s.hours)),
        },
        weekPlan: {
            label: weekLabel(progress.start),
            lines: statusTexts(progress).flatMap((text, d) => (text
                ? [`${dayName(progress.start, d)} ${format(addDays(progress.start, d), 'd/M')}: ${describeSplit([plan.week[d]])} → ${text}`]
                : [])),
            lastReview: reviewed && reviewLine(progress, reviewed),
            extraHours: r1(progress.extras.reduce((sum, x) => sum + minutesOf(x.route), 0) / 60),
        },
    };
}

// ---------------------------------------------------------------------------
// Suggestions: the plan only changes when the athlete accepts
// ---------------------------------------------------------------------------

const missedKey = (session, day) => `missed:${session.id}:${day}`;
const LONG_EXTRA_MIN = 90; // an unplanned easy ride this long adds real load

/**
 * Reasons to rearrange what's left of the plan, without the ones already answered.
 * @param {Object} m - computeTrainingMetrics output, without a plan applied
 * @returns {Array<{ key, text }>}
 */
export function weekSuggestions(plan, progress, m, profile = {}) {
    const out = [];
    const { start } = progress;
    const next = nextDay(progress, m);
    if (progress.ended || next.day > 6) return out;
    const name = (d) => dayName(start, d).toLowerCase();
    // Something left to rearrange: a pending session, or a missed one to recover
    const pending = progress.days.some((d, i) => d?.status === 'pendiente' ||
        (d?.status === 'perdida' && !plan.dismissed.includes(missedKey(d.session, i))));

    progress.days.forEach((d, i) => {
        if (d?.status === 'perdida') {
            out.push({ key: missedKey(d.session, i), text: `No hay salida para la sesión del ${name(i)} (${describeSplit([d.session])}).` });
        }
        else if (d?.harder && pending) {
            out.push({ key: `harder:${d.session.id}`, text: `La sesión del ${name(i)} fue ${d.notes.join(' y ')}.` });
        }
    });
    if (pending) {
        for (const { route, day } of progress.extras) {
            const hard = isHardSession(route, m.opts);
            if (!hard && minutesOf(route) < LONG_EXTRA_MIN) continue;
            out.push({ key: `extra:${routeKey(route)}`, text: `El ${name(day)} hiciste una salida ${hard ? 'exigente' : 'larga'} que no estaba en el plan (${fmtH(minutesOf(route) / 60)}).` });
        }
    }
    if (next.entry?.status === 'pendiente' && conflicts(next.entry.session, next.recovery)) {
        const { decision } = next.recovery;
        const advice = decision !== 'suave' ? decision
            : next.entry.session.kind === 'suave' ? 'que no pase de 1 h' : 'una sesión suave de máximo 1 h';
        out.push({
            key: `recovery:${plan.start}:${next.day}`,
            text: `El ${name(next.day)} tienes ${describeSplit([next.entry.session])}, pero ese día conviene ${advice}: ${next.recovery.reason}.`,
        });
    }
    if (plan.profile !== profileKey(profile)) {
        out.push({ key: `profile:${profileKey(profile)}`, text: 'Cambiaste tus días o tus horas disponibles en el perfil después de crear este plan.' });
    }
    return out.filter(s => !plan.dismissed.includes(s.key));
}

/**
 * Rearrange what's left of the plan. Sessions with a ride stay as they are, and
 * the pending ones keep their day when they can:
 * - missed sessions aren't piled up: a long ride or intervals take the place of
 *   a less important pending session,
 * - hard rides already done count against the week's hard sessions, and all the
 *   rides against its volume,
 * - no hard session on a day that needs recovery.
 * @param {Object} m - computeTrainingMetrics output, without a plan applied
 */
export function adjustWeek(plan, progress, m, profile = {}) {
    const preferred = parseTrainingDays(profile.trainingDays);
    const profileChanged = plan.profile !== profileKey(profile);
    const { start } = progress;
    const next = nextDay(progress, m);
    const from = Math.max(0, next.day + (next.recovery.decision.startsWith('descanso') ? 1 : 0));
    const easyDays = next.day >= 0 && next.recovery.decision !== 'entrenar' ? [next.day] : [];
    const hours = profileChanged ? m.plan.week1Hours : plan.hours;

    const entries = progress.days.flatMap((d, day) => (d ? [{ ...d, day }] : []));
    const pending = entries.filter(e => e.status === 'pendiente');
    // Missed sessions already answered about don't come back
    const missed = entries.filter(e => e.status === 'perdida' && isDemanding(e.session) && !plan.dismissed.includes(missedKey(e.session, e.day)));

    // Days it can use: the profile's, and the ones the plan was already using
    const weekday = (d) => weekdayOf(addDays(start, d));
    const usual = preferred.length ? [...new Set([...preferred, ...(profileChanged ? [] : pending.map(e => weekday(e.day)))])] : [];
    const open = [0, 1, 2, 3, 4, 5, 6].filter(d => d >= from && !progress.days[d]?.rides.length && (!usual.length || usual.includes(weekday(d))));
    const session = ({ id, kind, hours: h }) => ({ id, kind, hours: h });

    const layout = (recoverable) => {
        // The most important sessions first, as many as were left (one, if only missed ones are)
        let left = [...pending, ...recoverable]
            .sort((a, b) => order(a.session) - order(b.session))
            .slice(0, Math.min(open.length, Math.max(pending.length, recoverable.length ? 1 : 0)))
            .map(e => ({ ...e.session, day: e.day }));

        let hardLeft = Math.max(0, m.plan.hardSessionsPerWeek - progress.hardRides);
        left = left.map(s => (s.kind === 'intensa' && hardLeft-- <= 0 ? { ...s, kind: 'suave' } : s));

        // Within the week's volume: shorten the easy sessions, then the long ride
        const budget = hours - progress.riddenHours;
        while (left.length && sumHours(left) > budget + 0.5) {
            const s = left.findLast(x => x.kind === 'suave') ?? left.find(x => x.kind === 'larga') ?? left.at(-1);
            if (s.hours > 1) s.hours = Math.max(1, s.hours - 0.5);
            else if (left.length > 1) left = left.filter(x => x !== s);
            else break;
        }

        const keepsDay = (s) => open.includes(s.day) &&
            !(isDemanding(s) && (easyDays.includes(s.day) || progress.hardDays.includes(s.day - 1)));
        const recovered = new Set(left.map(s => s.id));
        const week = assignDays(left.filter(s => !keepsDay(s)).map(session), usual, {
            start,
            from,
            placed: [
                ...entries.filter(e => e.status !== 'pendiente' && !recovered.has(e.session.id)).map(e => ({ day: e.day, session: e.session })),
                ...left.filter(keepsDay).map(s => ({ day: s.day, session: session(s) })),
            ],
            hardDays: progress.hardDays,
            easyDays,
        }).map((s, d) => (s && easyDays.includes(d) && open.includes(d) ? { ...s, kind: 'suave', hours: next.recovery.anyLength ? s.hours : Math.min(EASY_MAX_H, s.hours) } : s));
        return { week, kept: new Set(left.filter(keepsDay).map(s => s.id)) };
    };

    // Intervals left next to another demanding day by the changes (not by the athlete)
    const isOpen = (d) => open.includes(d) && week[d];
    const crowded = () => week.findIndex((s, d) => isOpen(d) && s.kind === 'intensa' && (
        progress.hardDays.includes(d - 1) ||
        [d - 1, d + 1].some(n => isOpen(n) && isDemanding(week[n]) && !(kept.has(s.id) && kept.has(week[n].id)))
    ));
    let recoverable = missed;
    let { week, kept } = layout(recoverable);
    for (let d = crowded(); d >= 0; d = crowded()) {
        const { id } = week[d];
        // A missed one isn't worth that: leave it out. Another one becomes easy.
        if (recoverable.some(e => e.session.id === id)) {
            recoverable = recoverable.filter(e => e.session.id !== id);
            ({ week, kept } = layout(recoverable));
        }
        else week = week.with(d, { ...week[d], kind: 'suave' });
    }
    return pinRides({ ...plan, week, suggested: week, hours, profile: profileKey(profile) }, progress, m);
}

/**
 * Keep each ride with the session it already counts for after changing the plan's
 * days: the automatic matching could give it to a session moved to its day.
 * @param {Object} plan - the plan after the change
 * @param {Object} progress - weekProgress before it
 */
export function pinRides(plan, progress, m) {
    const { assigned } = weekProgress(plan, m);
    const moved = Object.entries(progress.assigned).filter(([key, { id }]) => assigned[key]?.id !== id);
    return moved.length ? { ...plan, links: { ...plan.links, ...Object.fromEntries(moved.map(([key, { id }]) => [key, id])) } } : plan;
}

export const sameWeek = (a, b) => JSON.stringify(a) === JSON.stringify(b);
