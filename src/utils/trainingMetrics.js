import { subWeeks, startOfWeek, addDays, format, differenceInCalendarDays } from 'date-fns';
import { estimatePower, canEstimatePower, DEFAULT_BIKE_WEIGHT_KG, DEFAULT_RIDER_WEIGHT_KG } from './powerEstimator';

// Pure training metrics. Everything the AI coach is told is computed here,
// including rule-based decisions (load status, recovery), so the model only
// has to explain and plan, not do arithmetic or pick which number matters.

export const DAY_MS = 86400000;
export const r1 = (n) => Math.round(n * 10) / 10;

export const startOf = (r) => new Date(r.summary.startTime);
export const minutesOf = (r) => (r.summary.totalMovingTime || 0) / 60;

export const median = (arr) => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ---------------------------------------------------------------------------
// Intensity and load
// ---------------------------------------------------------------------------

export const DEFAULT_INTENSITY = 0.75;

/**
 * Intensity factor of a session (0–1+). Uses power vs FTP when both exist,
 * otherwise avg HR vs max HR, otherwise assumes a moderate 0.75.
 */
export function intensityOf(route, { hrMax, ftp }) {
    const s = route.summary;
    if (ftp && s.avgPower) return s.avgPower / ftp;
    if (hrMax && s.avgHeartRate) return s.avgHeartRate / hrMax;
    return DEFAULT_INTENSITY;
}

/** Whether a session has a measured intensity (power with FTP, or HR with a trusted max HR). */
export function hasMeasuredIntensity(route, { hrMax, hrMaxReliable, ftp }) {
    const s = route.summary;
    return Boolean((ftp && s.avgPower) || (hrMax && hrMaxReliable && s.avgHeartRate));
}

/**
 * Session load: moving minutes × intensity², a simplified TRIMP/TSS.
 * With opts.durationOnly every session gets the same intensity, so loads stay
 * comparable when only some sessions were recorded with HR or power.
 */
export function sessionLoad(route, opts) {
    const i = opts.durationOnly ? DEFAULT_INTENSITY : intensityOf(route, opts);
    return minutesOf(route) * i * i;
}

export function intensityLabel(pct) {
    if (pct < 70) return 'suave';
    if (pct < 80) return 'moderada';
    if (pct < 87) return 'exigente';
    return 'muy exigente';
}

/** Whether a session was hard enough to need recovery. */
export function isHardSession(route, opts) {
    const s = route.summary;
    if (s.aerobicTrainingEffect >= 4 || s.anaerobicTrainingEffect >= 3) return true;
    if (opts.hrMax && opts.hrMaxReliable && s.avgHeartRate && s.avgHeartRate / opts.hrMax >= 0.8) return true;
    if (opts.ftp && s.avgPower && s.avgPower / opts.ftp >= 0.85) return true;
    return false;
}

/** Ascent of a route, or null when it wasn't measured (devices without altimetry store 0). */
export const ascentOf = (r) => (r.summary.totalAscent > 0 ? r.summary.totalAscent : null);

export function totals(routes, opts) {
    const measured = routes.filter(r => ascentOf(r) !== null);
    return {
        count: routes.length,
        km: r1(routes.reduce((s, r) => s + (r.summary.totalDistance || 0), 0)),
        hours: r1(routes.reduce((s, r) => s + minutesOf(r), 0) / 60),
        // null = no route in the set measured altitude; ascentCount says how many did
        ascent: measured.length ? Math.round(measured.reduce((s, r) => s + ascentOf(r), 0)) : null,
        ascentCount: measured.length,
        load: Math.round(routes.reduce((s, r) => s + sessionLoad(r, opts), 0)),
    };
}

// ---------------------------------------------------------------------------
// Point-level metrics: HR zones and aerobic decoupling
// ---------------------------------------------------------------------------

// Zone upper bounds as fraction of max HR: Z1 <60%, Z2 <70%, Z3 <80%, Z4 <90%, Z5 ≥90%
const ZONE_BOUNDS = [0.6, 0.7, 0.8, 0.9];
export const MIN_HR_COVERAGE = 0.6;           // share of sessions with HR for zones to be conclusive
export const MIN_RIDES_FOR_OBSERVED_MAX = 10; // rides with HR before trusting the highest recorded as max HR
export const MIN_MEASURED_SHARE = 0.8;        // share of sessions with HR/power to score load by intensity
export const MIN_STEADY_DECOUPLING_RIDES = 2; // steady rides before the decoupling average says something about base fitness
const MAX_GAP_S = 30; // longer gaps are pauses, not riding time
const MOVING_KMH = 5;

const tsOf = (p) => new Date(p.timestamp).getTime() / 1000;

// Speed-based decoupling is only meaningful when both halves have similar, mild terrain
const MAX_CLIMB_M_PER_KM = 5;
const MAX_CLIMB_DIFF_M_PER_KM = 1.5;
const CLIMB_HYSTERESIS_M = 3; // ignore altitude noise below this

/** Climbed meters over a run of points, ignoring small altitude jitter. */
export function climbOf(points) {
    let up = 0, ref = null;
    for (const p of points) {
        const a = p.altitude;
        if (a == null) continue;
        if (ref === null) { ref = a; continue; }
        if (a - ref >= CLIMB_HYSTERESIS_M) { up += a - ref; ref = a; }
        else if (ref - a >= CLIMB_HYSTERESIS_M) ref = a;
    }
    return up;
}

/** Distance covered by a run of points (km): from cumulative distance, else speed × time. */
function kmOf(points) {
    const first = points[0].distance, last = points.at(-1).distance;
    if (first != null && last != null && last > first) return last - first;
    let km = 0;
    for (let i = 1; i < points.length; i++) {
        const dt = tsOf(points[i]) - tsOf(points[i - 1]);
        if (dt > 0 && dt <= MAX_GAP_S && points[i].speed > 0) km += (points[i].speed * dt) / 3600;
    }
    return km;
}

/** Whether the ride has real altitude data (devices without altimetry store a constant). */
function hasAltitudeData(points) {
    let min = Infinity, max = -Infinity, count = 0;
    for (const p of points) {
        if (p.altitude == null) continue;
        count++;
        if (p.altitude < min) min = p.altitude;
        if (p.altitude > max) max = p.altitude;
    }
    return count >= points.length * 0.5 && max - min >= CLIMB_HYSTERESIS_M;
}

/** Whether the ride's altitude data shows flat-enough, even terrain for speed-based decoupling. */
function evenTerrain(points) {
    if (!hasAltitudeData(points)) return false;
    const mid = Math.floor(points.length / 2);
    const rate = (pts) => {
        const km = kmOf(pts);
        return km > 0 ? climbOf(pts) / km : Infinity;
    };
    const first = rate(points.slice(0, mid + 1));
    const second = rate(points.slice(mid));
    return Math.max(first, second) <= MAX_CLIMB_M_PER_KM && Math.abs(first - second) <= MAX_CLIMB_DIFF_M_PER_KM;
}

/** Seconds spent in each HR zone [Z1..Z5] for one route. */
export function zoneSeconds(points, hrMax) {
    const zones = [0, 0, 0, 0, 0];
    if (!hrMax || !points?.length) return zones;
    for (let i = 1; i < points.length; i++) {
        const p = points[i];
        if (!p.heartRate) continue;
        const dt = tsOf(p) - tsOf(points[i - 1]);
        if (!(dt > 0) || dt > MAX_GAP_S) continue;
        const frac = p.heartRate / hrMax;
        let z = ZONE_BOUNDS.findIndex(b => frac < b);
        if (z === -1) z = 4;
        zones[z] += dt;
    }
    return zones;
}

const MIN_DECOUPLING_S = 3600;
export const LONG_RIDE_MIN = 240;

/** Seconds of moving time with HR: rides under an hour can't show decoupling. */
function movingHrSeconds(points) {
    let total = 0;
    for (let i = 1; i < points.length; i++) {
        const p = points[i];
        const dt = tsOf(p) - tsOf(points[i - 1]);
        if (dt > 0 && dt <= MAX_GAP_S && p.heartRate && p.speed >= MOVING_KMH) total += dt;
    }
    return total;
}

/**
 * Output used for decoupling, best source first:
 * - measured power (power meter),
 * - estimated power from speed, grade and weight: it accounts for climbs, so
 *   hilly rides can be measured too (wind is still unknown),
 * - speed, only on flat and even terrain (on hills it follows the profile, not fatigue).
 * Returns null when none is reliable.
 */
function decouplingOutput(points, { riderWeight, subSport } = {}) {
    if (points.filter(p => p.power > 0).length > points.length * 0.5) {
        return { source: 'potencia', valueAt: (i) => points[i].power };
    }
    if (hasAltitudeData(points) && canEstimatePower(points)) {
        const { power } = estimatePower(points, {
            riderWeight: riderWeight || DEFAULT_RIDER_WEIGHT_KG,
            bikeWeight: DEFAULT_BIKE_WEIGHT_KG,
            subSport,
        });
        return { source: 'potencia estimada', valueAt: (i) => power[i] };
    }
    if (evenTerrain(points)) return { source: 'velocidad', valueAt: (i) => points[i].speed };
    return null;
}

/**
 * Aerobic decoupling (%): drop in output per heartbeat between the first and
 * second half of a ride (see decouplingOutput for what "output" is). Under 5% =
 * solid aerobic base. Null for rides under 60 min or when it can't be measured
 * reliably.
 * @param {Array} points
 * @param {Object} [summary] - route summary: riderWeight and subSport refine estimated power
 */
// Estimating power is costly on long rides and the same ride is asked for twice
// (as last session and within the 28-day average)
const decouplingCache = new WeakMap();

export function decoupling(points, summary = {}) {
    if (!points?.length) return null;
    if (!decouplingCache.has(points)) decouplingCache.set(points, computeDecoupling(points, summary));
    return decouplingCache.get(points);
}

function computeDecoupling(points, summary) {
    if (movingHrSeconds(points) < MIN_DECOUPLING_S) return null;
    const output = decouplingOutput(points, summary);
    if (!output) return null;

    const samples = [];
    for (let i = 1; i < points.length; i++) {
        const p = points[i];
        const dt = tsOf(p) - tsOf(points[i - 1]);
        const out = output.valueAt(i);
        // Coasting (0 W) is left out: HR drops there for reasons unrelated to fitness
        if (!(dt > 0) || dt > MAX_GAP_S || !p.heartRate || !(out > 0) || p.speed < MOVING_KMH) continue;
        samples.push({ dt, hr: p.heartRate, out });
    }
    const total = samples.reduce((s, x) => s + x.dt, 0);
    if (total < MIN_DECOUPLING_S) return null;

    const halves = [{ hr: 0, out: 0, t: 0 }, { hr: 0, out: 0, t: 0 }];
    let elapsed = 0;
    for (const x of samples) {
        const h = halves[elapsed < total / 2 ? 0 : 1];
        h.hr += x.hr * x.dt;
        h.out += x.out * x.dt;
        h.t += x.dt;
        elapsed += x.dt;
    }
    const ef = halves.map(h => (h.out / h.t) / (h.hr / h.t));
    const pct = r1(((ef[0] - ef[1]) / ef[0]) * 100);
    return { pct, source: output.source, reading: decouplingReading(pct) };
}

export function decouplingReading(pct) {
    if (pct < 5) return 'buena base aeróbica';
    if (pct < 10) return 'base aeróbica mejorable';
    return 'base aeróbica débil o salida muy exigente';
}

// ---------------------------------------------------------------------------
// Rule-based classifications
// ---------------------------------------------------------------------------

export function classifyLoad(ratio) {
    if (ratio < 0.8) return { status: 'baja', reading: 'estás entrenando menos que tu base habitual' };
    if (ratio <= 1.3) return { status: 'óptima', reading: 'la carga reciente está en línea con tu base' };
    if (ratio <= 1.5) return { status: 'elevada', reading: 'la carga subió rápido; vigila la fatiga' };
    return { status: 'muy alta', reading: 'riesgo de sobrecarga' };
}

/** Recovery recommendation for today, decided by rules. */
export function decideRecovery({ hoursSince, lastHard, lastLong, loadRatio, loadStatus, spike, streakDays }) {
    if (spike) {
        return { decision: 'descanso o muy suave', detail: 'Z1, máximo 45 min', reason: 'carga de 7 días muy por encima de tu base' };
    }
    if (hoursSince < 24 && lastHard) {
        return { decision: 'descanso', detail: 'sin entrenamiento', reason: 'última sesión exigente hace menos de 24 h' };
    }
    if (hoursSince < 72 && lastHard && lastLong) {
        return { decision: 'suave', detail: 'Z1–Z2, máximo 60 min', reason: 'última sesión larga y exigente hace menos de 72 h' };
    }
    if (hoursSince < 72 && lastHard && loadStatus === 'elevada') {
        return { decision: 'suave', detail: 'Z1–Z2, máximo 60 min', reason: 'carga elevada y última sesión exigente hace menos de 72 h' };
    }
    if (streakDays >= 3) {
        return { decision: 'suave', detail: 'Z1–Z2, máximo 60 min', reason: `${streakDays} días seguidos entrenando` };
    }
    if (loadRatio !== null && loadRatio < 0.8) {
        return { decision: 'entrenar', detail: 'puedes subir volumen o intensidad', reason: 'carga reciente por debajo de tu base' };
    }
    return { decision: 'entrenar', detail: 'sesión normal según tu plan', reason: 'recuperación suficiente' };
}

export function classifyIntensityDistribution(pctLow, pctMid, pctHigh) {
    if (pctMid >= 40) return 'mucho tiempo en zona media (Z3): entrenas casi siempre a ritmo "cómodo-duro"';
    if (pctLow >= 75 && pctHigh >= 5) return 'distribución polarizada: mayoría suave con algo de intensidad alta';
    if (pctLow >= 80) return 'casi todo suave: poca intensidad alta';
    if (pctHigh >= 25) return 'mucha intensidad alta: revisa la recuperación';
    return 'distribución mixta';
}

const halfHours = (h) => Math.round(h * 2) / 2;
const MIN_SESSION_H = 1;

/**
 * Split a week's hours into sessions that add up exactly (in half hours):
 * one long ride, the hard sessions, and the rest easy.
 * @returns {Array<{ hours, kind: 'larga' | 'intensa' | 'suave' }>}
 */
export function splitWeek(hours, { longest, hard, sessions }) {
    const total = halfHours(hours);
    if (total < 2 * MIN_SESSION_H) return [{ hours: total, kind: 'larga' }];
    // The long ride leaves at least one minimum session for the rest
    // Rounded down so it never exceeds the longest-ride limit
    const long = Math.max(MIN_SESSION_H, Math.min(Math.floor(longest * 2) / 2, total - MIN_SESSION_H));
    const rest = total - long;
    // Other sessions: as many as the profile's training days allow, else ~1.5 h each
    const wanted = sessions ? sessions - 1 : Math.ceil(rest / 1.5);
    const others = Math.max(1, Math.min(wanted, Math.floor(rest / MIN_SESSION_H)));
    const steps = Math.round(rest * 2); // half-hour units
    const base = Math.floor(steps / others);
    const extra = steps - base * others;
    // Most training stays easy: keep at least one easy session besides the long ride
    const hardCount = others > 1 ? Math.min(hard, others - 1) : Math.min(hard, 1);
    const out = [{ hours: long, kind: 'larga' }];
    for (let i = 0; i < others; i++) {
        // Hard sessions first; leftover half hours go to the easy ones at the end
        out.push({ hours: (base + (i >= others - extra ? 1 : 0)) / 2, kind: i < hardCount ? 'intensa' : 'suave' });
    }
    return out;
}

/** "salida larga de 3 h en Z2, sesión de 1.5 h con intensidad en Z4–Z5, sesión de 1 h suave en Z1–Z2" */
export function describeSplit(split) {
    const label = {
        larga: (h) => `salida larga de ${h} h en Z2`,
        intensa: (h) => `sesión de ${h} h con intensidad en Z4–Z5`,
        suave: (h) => `sesión de ${h} h suave en Z1–Z2`,
    };
    return split.map(x => label[x.kind](x.hours)).join(', ');
}

/**
 * Today's session, decided by rules from the recovery decision and the week-1
 * split, so the analysis and the chat always prescribe the same thing.
 * Hard and long sessions already done this week aren't repeated, and a hard or
 * long ride isn't followed by another one. When you already rode today, the
 * session is for your next ride (`done`).
 * @returns {{ kind: 'descanso' | 'larga' | 'intensa' | 'suave', hours: number | null, text: string, done: boolean }}
 */
export function todaySession({ trainedToday = false, ...opts }) {
    const s = pickSession(opts);
    if (!trainedToday) return { ...s, done: false };
    const next = s.kind === 'descanso' ? 'mañana descansa, sin entrenamiento' : `próxima sesión: ${s.text}`;
    return { ...s, done: true, next: s.text, text: `ya entrenaste hoy; descansa el resto del día y ${next}` };
}

function pickSession({ recovery, split, lastHard, lastLong, hardDoneThisWeek, longDoneThisWeek, hardPerWeek }) {
    if (recovery.decision === 'descanso') return { kind: 'descanso', hours: null, text: 'descanso, sin entrenamiento' };
    if (recovery.decision === 'descanso o muy suave') return { kind: 'suave', hours: 0.75, text: 'descanso o como máximo 45 min muy suave en Z1' };
    const easy = split.find(x => x.kind === 'suave');
    if (recovery.decision === 'suave') {
        const hours = Math.min(1, easy?.hours ?? 1);
        return { kind: 'suave', hours, text: describeSplit([{ kind: 'suave', hours }]) };
    }
    const hard = split.find(x => x.kind === 'intensa');
    const long = split.find(x => x.kind === 'larga');
    let pick;
    if (hard && !lastHard && !lastLong && hardDoneThisWeek < hardPerWeek) pick = hard;
    else if (long && !longDoneThisWeek && !lastLong) pick = long;
    else pick = easy || long;
    return { kind: pick.kind, hours: pick.hours, text: describeSplit([pick]) };
}

/**
 * Rule-based targets for the next 2 weeks, so the model doesn't have to do the
 * arithmetic: weekly hours, how many hard sessions, longest ride.
 */
export function planTargets({ loadStatus, lastWeekHours, baseHours, longestRecentH, zonesMid, availableHours, shortHistory, sessionsPerWeek }) {
    const clamp = (h) => {
        let v = Math.max(1.5, h);
        if (availableHours) v = Math.min(v, availableHours);
        return Math.round(v * 2) / 2; // half hours
    };
    let w1, w2, hard, rationale;
    if (shortHistory) {
        // No base to compare: start from what the longest recent ride shows you can handle
        w1 = clamp(availableHours ? availableHours * 0.7 : Math.max(4, longestRecentH)); w2 = clamp(w1 * 1.1);
        hard = 1; rationale = 'historial corto: volumen prudente según tu salida más larga';
    }
    else if (loadStatus === 'muy alta') {
        w1 = clamp(baseHours * 0.7); w2 = clamp(baseHours);
        hard = 1; rationale = 'semana de descarga y luego volver a la base';
    }
    else if (loadStatus === 'elevada') {
        w1 = clamp(Math.min(baseHours, lastWeekHours)); w2 = clamp(baseHours);
        hard = 1; rationale = 'mantener el volumen sin subirlo hasta que la carga se estabilice';
    }
    else if (loadStatus === 'retorno' || loadStatus === 'baja') {
        w1 = clamp(Math.min(baseHours, Math.max(lastWeekHours, baseHours * 0.5) * 1.2));
        w2 = clamp(Math.min(baseHours, w1 * 1.15));
        hard = loadStatus === 'retorno' ? 0 : 1;
        rationale = 'subir de forma gradual (máximo ~15–20% por semana) hacia tu base';
    }
    else {
        w1 = clamp(baseHours * 1.05); w2 = clamp(baseHours * 1.1);
        hard = 2; rationale = 'progresión suave sobre tu base';
    }
    const longest = r1(Math.max(1.5, Math.min(longestRecentH * 1.1, w2 * 0.45)) || 1.5);
    const intensityNote = zonesMid != null && zonesMid >= 40
        ? 'cambia el tiempo de Z3 por Z2: las salidas suaves deben ser realmente suaves'
        : 'mantén el resto del tiempo en Z1–Z2';
    const splitOpts = { longest, hard, sessions: sessionsPerWeek };
    return {
        week1Hours: w1, week2Hours: w2, hardSessionsPerWeek: hard, longestRideHours: longest, intensityNote, rationale,
        week1Split: splitWeek(w1, splitOpts),
        week2Split: splitWeek(w2, splitOpts),
    };
}

// ---------------------------------------------------------------------------
// Full analysis
// ---------------------------------------------------------------------------

/**
 * Compute every metric the coach prompt needs.
 * @param {Array} routes - Stored routes ({ summary, points })
 * @param {Object} profile - From coachProfile: { maxHeartRate, ftp, goal, goalDate, weeklyHours, trainingDays }
 * @param {Date} now
 */
export function computeTrainingMetrics(routes, profile = {}, now = new Date()) {
    const sorted = (routes || [])
        .filter(r => r?.summary?.startTime)
        .sort((a, b) => startOf(b) - startOf(a));
    if (!sorted.length) return null;

    // Max HR: from the profile, else the one configured on the device (most recent
    // file that has it), else the highest recorded. A recorded max from few rides
    // is usually below the real one, which inflates every zone.
    const hrRides = sorted.filter(r => r.summary.maxHeartRate > 0);
    const observedMax = Math.max(0, ...hrRides.map(r => r.summary.maxHeartRate)) || null;
    const deviceMax = sorted.find(r => r.summary.deviceMaxHeartRate)?.summary.deviceMaxHeartRate ?? null;
    const deviceFtp = sorted.find(r => r.summary.deviceFtp)?.summary.deviceFtp ?? null;
    const hrMax = profile.maxHeartRate || deviceMax || observedMax;
    const hrMaxSource = profile.maxHeartRate ? 'perfil' : deviceMax ? 'dispositivo' : 'máxima registrada';
    const hrMaxReliable = hrMaxSource !== 'máxima registrada' || hrRides.length >= MIN_RIDES_FOR_OBSERVED_MAX;
    const ftp = profile.ftp || deviceFtp;
    const baseOpts = { hrMax, hrMaxReliable, ftp };

    const ageDays = (r) => (now - startOf(r)) / DAY_MS;
    const within = (fromDays, toDays = 0) => sorted.filter(r => ageDays(r) >= toDays && ageDays(r) < fromDays);
    const inRange = (from, to) => sorted.filter(r => startOf(r) >= from && startOf(r) < to);

    const historyDays = Math.floor(ageDays(sorted[sorted.length - 1]));
    const shortHistory = sorted.length < 4 || historyDays < 21;
    const last28 = within(28);

    // Load mode: measured intensity only when nearly every recent session has it;
    // otherwise sessions with and without HR would be scored on different scales.
    const recent56 = within(56);
    const measuredShare = recent56.length ? recent56.filter(r => hasMeasuredIntensity(r, baseOpts)).length / recent56.length : 0;
    const durationOnly = measuredShare < MIN_MEASURED_SHARE;
    const opts = { ...baseOpts, durationOnly };

    // Load ratio (acute 7 d vs chronic 28 d weekly average)
    const acute = totals(within(7), opts).load;
    const chronicWeekly = Math.round(totals(last28, opts).load / 4);
    const loadRatio = historyDays >= 21 && chronicWeekly > 0 ? r1(acute / chronicWeekly) : null;
    // After a break the 28-day base collapses and any ride looks like a spike;
    // only call it a spike if the week is also above the 8-week weekly average.
    const longWeekly = Math.round(totals(within(56), opts).load / 8);
    // Longest gap between sessions that ended in the last 14 days (a recent break)
    let breakDays = 0;
    for (let i = 0; i < sorted.length - 1; i++) {
        if (ageDays(sorted[i]) >= 14) break;
        breakDays = Math.max(breakDays, Math.floor((startOf(sorted[i]) - startOf(sorted[i + 1])) / DAY_MS));
    }
    const returning = breakDays >= 10 && loadRatio !== null && (loadRatio <= 1.5 || acute <= longWeekly);
    let loadClass;
    if (loadRatio === null) loadClass = { status: 'sin base', reading: 'historial insuficiente para comparar' };
    else if (returning) loadClass = { status: 'retorno', reading: `vuelves tras una pausa de ${breakDays} días; sube la carga de forma gradual` };
    else if (loadRatio > 1.3 && acute <= longWeekly) loadClass = { status: 'retorno', reading: 'vuelves tras una pausa; la carga aún está por debajo de tu promedio de 8 semanas' };
    else loadClass = classifyLoad(loadRatio);
    const load = { acute, chronicWeekly, longWeekly, ratio: loadRatio, breakDays, ...loadClass };
    const spike = loadClass.status === 'muy alta';

    // Current partial week vs same days last week
    const weekStart = startOfWeek(now, { weekStartsOn: 1 });
    const daysElapsed = differenceInCalendarDays(now, weekStart) + 1;
    const prevWeekStart = subWeeks(weekStart, 1);
    const currentWeek = {
        daysElapsed,
        current: totals(inRange(weekStart, now), opts),
        previousSameDays: totals(inRange(prevWeekStart, addDays(prevWeekStart, daysElapsed)), opts),
    };

    // Completed weeks
    const weeks = [];
    for (let i = 1; i <= 8; i++) {
        const ws = subWeeks(weekStart, i);
        weeks.push({ start: ws, ...totals(inRange(ws, addDays(ws, 7)), opts) });
    }

    // Volume trend: last 4 completed weeks vs the 4 before
    const recentH = weeks.slice(0, 4).reduce((s, w) => s + w.hours, 0) / 4;
    const prevH = weeks.slice(4).reduce((s, w) => s + w.hours, 0) / 4;
    let volumeTrend = null;
    if (prevH > 0) {
        const change = Math.round(((recentH - prevH) / prevH) * 100);
        volumeTrend = {
            recentHoursPerWeek: r1(recentH),
            previousHoursPerWeek: r1(prevH),
            changePct: change,
            direction: change > 10 ? 'subiendo' : change < -10 ? 'bajando' : 'estable',
        };
    }

    // Aerobic efficiency (speed per bpm) trend — summary-based fallback
    const eff = (rs) => {
        const v = rs.filter(r => r.summary.avgHeartRate > 0 && r.summary.avgSpeed > 0);
        return v.length >= 2 ? v.reduce((s, r) => s + r.summary.avgSpeed / r.summary.avgHeartRate, 0) / v.length : null;
    };
    const effNow = eff(last28);
    const effBefore = eff(within(56, 28));
    const efficiencyChangePct = effNow && effBefore ? Math.round(((effNow - effBefore) / effBefore) * 100) : null;

    // HR zones over the last 28 days. Only conclusive when most sessions have HR
    // and max HR is trustworthy; otherwise the few rides with HR aren't representative.
    const zoneTotals = [0, 0, 0, 0, 0];
    let hrSessions = 0;
    for (const r of last28) {
        const secs = zoneSeconds(r.points, hrMax);
        if (secs.some(Boolean)) hrSessions++;
        secs.forEach((s, i) => { zoneTotals[i] += s; });
    }
    const zoneTime = zoneTotals.reduce((a, b) => a + b, 0);
    let zones = null;
    if (zoneTime > 1800) {
        const pct = zoneTotals.map(s => Math.round((s / zoneTime) * 100));
        const low = pct[0] + pct[1], mid = pct[2], high = pct[3] + pct[4];
        const coverage = { withHr: hrSessions, total: last28.length };
        const partial = hrSessions / last28.length < MIN_HR_COVERAGE;
        let unreliableReason = null;
        if (partial) unreliableReason = `solo ${hrSessions} de ${last28.length} salidas tienen FC`;
        else if (!hrMaxReliable) unreliableReason = 'la FC máxima registrada probablemente es menor que la real';
        zones = {
            pct, low, mid, high, coverage,
            reliable: !unreliableReason,
            unreliableReason,
            reading: unreliableReason ? null : classifyIntensityDistribution(low, mid, high),
        };
    }

    // Decoupling: last session and average of long rides in the last 28 days.
    // Pw:HR decoupling reflects aerobic base only on steady, aerobic rides of 1–4 h
    // (Friel); in very long or hard rides fatigue, heat and dehydration raise it too.
    const decoupled = last28.filter(r => decoupling(r.points, r.summary));
    const isSteady = (r) => !isHardSession(r, opts) && minutesOf(r) < LONG_RIDE_MIN;
    const steady = decoupled.filter(isSteady);
    const avgOf = (rs) => (rs.length ? r1(rs.reduce((s, r) => s + decoupling(r.points, r.summary).pct, 0) / rs.length) : null);
    const decouplingStats = {
        steadyAvg: avgOf(steady),
        steadyCount: steady.length,
        demandingAvg: avgOf(decoupled.filter(r => !isSteady(r))),
        demandingCount: decoupled.length - steady.length,
        // Rides of 1 h+ in 28 days, to tell what blocks the measurement when there's none
        longRides: last28.filter(r => minutesOf(r) >= 60).length,
    };

    // Last session in context
    const last = sorted[0];
    const lastEnd = new Date(startOf(last).getTime() + (last.summary.totalTime || last.summary.totalMovingTime || 0) * 1000);
    const hoursSince = Math.max(0, Math.round((now - lastEnd) / 3600000));
    const typicalMin = median(within(56).slice(1).map(minutesOf));
    const lastMin = minutesOf(last);
    const durationVsTypical = typicalMin > 0 ? r1(lastMin / typicalMin) : null;
    const lastHard = isHardSession(last, opts);
    const lastLong = lastMin >= LONG_RIDE_MIN || (durationVsTypical !== null && durationVsTypical >= 1.8);

    // Consecutive training days ending on the last session's day
    const activeDays = new Set(sorted.map(r => format(startOf(r), 'yyyy-MM-dd')));
    let streakDays = 0;
    for (let d = startOf(last); activeDays.has(format(d, 'yyyy-MM-dd')); d = addDays(d, -1)) streakDays++;
    if (differenceInCalendarDays(now, startOf(last)) > 1) streakDays = 0; // streak already broken by rest

    const recovery = decideRecovery({ hoursSince, lastHard, lastLong, loadRatio, loadStatus: load.status, spike, streakDays });

    const activeDays14 = new Set(within(14).map(r => format(startOf(r), 'yyyy-MM-dd'))).size;

    const longestRecentH = Math.max(0, ...last28.map(minutesOf)) / 60;
    const plan = planTargets({
        loadStatus: load.status,
        lastWeekHours: weeks[0].hours,
        baseHours: Math.max(weeks.slice(0, 4).reduce((s, w) => s + w.hours, 0) / 4, prevH, 0),
        longestRecentH,
        zonesMid: zones?.reliable ? zones.mid : null,
        availableHours: profile.weeklyHours || null,
        shortHistory,
        // Training days in the profile ("mar, jue, sáb") set the number of sessions
        sessionsPerWeek: profile.trainingDays ? profile.trainingDays.split(/[,;/]|\sy\s/).filter(d => d.trim()).length : null,
    });

    // Today's session: what this week (Monday to now) already had
    const thisWeek = inRange(weekStart, now);
    const today = todaySession({
        recovery,
        split: plan.week1Split,
        lastHard,
        lastLong,
        hardDoneThisWeek: thisWeek.filter(r => isHardSession(r, opts)).length,
        longDoneThisWeek: thisWeek.some(r => minutesOf(r) >= plan.longestRideHours * 60 * 0.8),
        hardPerWeek: plan.hardSessionsPerWeek,
        trainedToday: differenceInCalendarDays(now, startOf(last)) === 0,
    });

    // Goal context
    let goal = null;
    if (profile.goal) {
        goal = { text: profile.goal };
        if (profile.goalDate) {
            const days = differenceInCalendarDays(new Date(`${profile.goalDate}T00:00:00`), now);
            goal.weeksLeft = days >= 0 ? Math.floor(days / 7) : null;
            goal.daysLeft = days;
        }
    }

    return {
        now,
        opts,
        hrMaxSource,
        hrMaxReliable,
        hrRideCount: hrRides.length,
        loadMode: durationOnly ? 'duración' : 'intensidad',
        measuredShare,
        recentCount: recent56.length,
        recentWithSignal: recent56.filter(r => r.summary.avgHeartRate > 0 || r.summary.avgPower > 0).length,
        ftp,
        ftpSource: profile.ftp ? 'perfil' : deviceFtp ? 'dispositivo' : null,
        profile,
        goal,
        sessionCount: sorted.length,
        historyDays,
        shortHistory,
        sorted,
        last28,
        last: {
            route: last,
            hoursSince,
            typicalMin: Math.round(typicalMin),
            durationVsTypical,
            hard: lastHard,
            long: lastLong,
            decoupling: decoupling(last.points, last.summary),
            steady: isSteady(last),
        },
        streakDays,
        activeDays14,
        load,
        recovery,
        today,
        plan,
        currentWeek,
        weeks,
        volumeTrend,
        efficiencyChangePct,
        zones,
        decouplingStats,
    };
}
