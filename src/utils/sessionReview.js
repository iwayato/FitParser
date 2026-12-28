// The coach's review of a planned session once it's ridden: whether its goal was
// met, what went well and what to improve. Decided by rules from the ride's data,
// with the same targets the plan gives (describeSession), so it's instant and the
// model only has to explain it.
import { decoupling, intervalsFor, minutesOf, zoneSeconds } from './trainingMetrics';

const MAX_GAP_S = 30;
const WORK_FROM = 0.8;        // Z4 starts here: intervals are prescribed in Z4–Z5
const EASY_BELOW = 0.7;       // top of Z2
const EASY_OK = 0.75;         // share of the ride in Z1–Z2 for an easy or long session
const EASY_WARN = 0.5;
// HR takes 1–2 min to rise in each rep, so its time in zone never reaches 100 %
const WORK_OK = 0.7;
const WORK_WARN = 0.4;
const WORK_TOO_MUCH = 1.75;
const BLOCK_DIP_S = 20;       // a shorter dip under Z4 doesn't split a rep
const WARMUP_S = 10 * 60;
const LOW_CADENCE = 70;
const GOOD_CADENCE = 80;
const HOT_C = 28;
const STOPPED_SHARE = 0.25;

const secondsOf = (p) => new Date(p.timestamp).getTime() / 1000;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const pct = (x) => `${Math.round(x * 100)}%`;
const mins = (seconds) => `${Math.round(seconds / 60)} min`;
const duration = (minutes) => {
    const m = Math.round(minutes);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};

/** Time in zones of all the rides of a session, or null when HR covers less than half of it. */
export function zonesOf(rides, hrMax) {
    if (!hrMax) return null;
    const seconds = [0, 0, 0, 0, 0];
    for (const r of rides) zoneSeconds(r.points, hrMax).forEach((s, i) => { seconds[i] += s; });
    const total = sum(seconds);
    return total >= sum(rides.map(minutesOf)) * 60 * 0.5 && total > 0 ? { seconds, total } : null;
}

/**
 * Share of the prescribed work (reps × minutes) done in Z4–Z5, or null without
 * HR or a trusted max HR.
 */
export function workShare(session, rides, { hrMax, hrMaxReliable }) {
    const zones = zonesOf(rides, hrMaxReliable ? hrMax : null);
    if (!zones) return null;
    const { reps, minutes } = intervalsFor(session.hours);
    return (zones.seconds[3] + zones.seconds[4]) / (reps * minutes * 60);
}

/** Stretches in Z4–Z5 of at least `minSeconds` ({ seconds, hr: average }), and the time in them before the end of the warm-up. */
export function workBlocks(points, hrMax, minSeconds) {
    const blocks = [];
    let start = null, lastHigh = null, early = 0, beats = 0, time = 0;
    const close = () => {
        if (start !== null && lastHigh - start >= minSeconds) blocks.push({ seconds: lastHigh - start, hr: Math.round(beats / time) });
        start = null;
        beats = 0;
        time = 0;
    };
    const t0 = points.length ? secondsOf(points[0]) : 0;
    let previous = null;
    for (const p of points) {
        const t = secondsOf(p);
        const gap = previous === null ? 0 : t - previous;
        previous = t;
        if (gap > MAX_GAP_S) close();
        if (p.heartRate >= hrMax * WORK_FROM) {
            if (start === null) start = t;
            const dt = Math.min(Math.max(gap, 1), MAX_GAP_S);
            beats += p.heartRate * dt;
            time += dt;
            lastHigh = t;
            if (t - t0 <= WARMUP_S && gap <= MAX_GAP_S) early += gap;
        }
        else if (start !== null && t - lastHigh > BLOCK_DIP_S) close();
    }
    close();
    return { blocks, early };
}

const levelOf = (value, ok, warn) => (value >= ok ? 'ok' : value >= warn ? 'parcial' : 'falta');

/**
 * @param {Object} session - { kind, hours }
 * @param {Array} rides - the rides done for it (at least one)
 * @param {Object} opts - metrics' opts: { hrMax, hrMaxReliable }
 * @param {Object} evaluation - evaluateSession output: the review never contradicts it
 * @returns {{ verdict: 'si' | 'parcial' | 'no', headline, goals, good: string[], improve: string[], direction: 'bajar' | 'subir' | null }}
 *   direction: how the intensity has to change next time
 *   goals: [{ label, target, actual, level: 'ok' | 'parcial' | 'falta' | 'sin datos' }]
 */
export function reviewSession(session, rides, opts, evaluation) {
    const { kind } = session;
    const hrMax = opts.hrMaxReliable ? opts.hrMax : null;
    const planned = session.hours * 60;
    const { minutes, short, long, tooHard, tooEasy } = evaluation;
    const goals = [], good = [], improve = [];

    // Duration
    goals.push({
        label: 'Duración', target: duration(planned), actual: duration(minutes),
        level: short ? (minutes >= planned * 0.5 ? 'parcial' : 'falta') : long ? 'parcial' : 'ok',
    });
    if (short) {
        improve.push(`Te faltaron ${duration(planned - minutes)}. Si tienes poco tiempo, ${kind === 'intensa' ? 'recorta el rodaje, no los intervalos' : 'es mejor una salida corta que ninguna, pero intenta completar la próxima'}.`);
    }
    else if (long) improve.push(`Hiciste ${duration(minutes - planned)} más de lo previsto. Ese extra también cansa: guárdalo para los días de salida larga.`);
    else good.push(kind === 'larga' ? 'Completaste el tiempo de la salida larga, que es lo que más construye resistencia.' : 'Completaste el tiempo previsto.');

    // Intensity
    const zones = zonesOf(rides, hrMax);
    const temperature = Math.max(...rides.map(r => r.summary.avgTemperature ?? -Infinity));
    let easy = null, overdone = false;
    let intensity;
    if (kind === 'intensa') {
        const { reps, minutes: rep } = intervalsFor(session.hours);
        const goal = { label: 'Intensidad', target: `${reps} × ${rep} min en Z4–Z5${hrMax ? ` (${Math.round(hrMax * WORK_FROM)}+ lpm)` : ''}` };
        if (!zones) intensity = { ...goal, actual: null, level: tooEasy ? 'falta' : 'sin datos' };
        else {
            const work = zones.seconds[3] + zones.seconds[4];
            const share = workShare(session, rides, opts);
            const found = rides.map(r => workBlocks(r.points, hrMax, rep * 60 * 0.4));
            const blocks = found.flatMap(f => f.blocks);
            const level = levelOf(share, WORK_OK, WORK_WARN);
            intensity = {
                ...goal,
                actual: `${mins(work)} en Z4–Z5${blocks.length ? `, en ${blocks.length} ${blocks.length === 1 ? 'bloque' : 'bloques'}` : ''}`,
                level: tooEasy ? 'falta' : level,
            };
            overdone = share > WORK_TOO_MUCH;
            if (level === 'ok' && share <= WORK_TOO_MUCH) good.push(`Llegaste a la intensidad que buscaba la sesión: ${mins(work)} en Z4–Z5.`);
            else if (share > WORK_TOO_MUCH) improve.push(`Pasaste ${mins(work)} en Z4–Z5 y bastaban ${reps * rep}: recupera de verdad entre series para que cada una sea de calidad.`);
            else improve.push(`Solo ${mins(work)} en Z4–Z5 de los ${reps * rep} de trabajo previstos. Sube el ritmo en cada serie hasta pasar de ${Math.round(hrMax * WORK_FROM)} lpm; una subida constante ayuda.`);
            if (level !== 'falta' && blocks.length === 1 && blocks[0].seconds >= rep * 60 * 2) {
                improve.push(`Fue un solo esfuerzo de ${mins(blocks[0].seconds)} en vez de series: con pausas suaves de ${rep} min puedes rendir más en cada una.`);
            }
            else if (share <= WORK_TOO_MUCH && blocks.length >= reps && blocks.length <= reps + 2) good.push(`Separaste bien los esfuerzos: ${blocks.length} bloques en Z4–Z5.`);
            const early = found[0]?.early ?? 0;
            if (early > 120) improve.push('Entraste en Z4 durante los primeros 10 min: calienta 15 min suaves antes de exigirte.');
            else if (level !== 'falta') good.push('Empezaste suave, con un buen calentamiento.');
        }
    }
    else {
        const limit = hrMax ? ` (hasta ${Math.round(hrMax * EASY_BELOW)} lpm)` : '';
        const goal = { label: 'Intensidad', target: `suave, en Z1–Z2${limit}` };
        if (!zones) intensity = { ...goal, actual: null, level: tooHard ? 'falta' : 'sin datos' };
        else {
            easy = (zones.seconds[0] + zones.seconds[1]) / zones.total;
            const level = tooHard ? 'falta' : levelOf(easy, EASY_OK, EASY_WARN);
            const hard = zones.seconds[3] + zones.seconds[4];
            intensity = { ...goal, actual: `${pct(easy)} del tiempo en Z1–Z2`, level };
            if (level === 'ok') good.push(`Controlaste el ritmo: ${pct(easy)} del tiempo en Z1–Z2.`);
            else {
                improve.push(`Fuiste más fuerte de lo previsto: ${pct(1 - easy)} del tiempo sobre Z2${hard >= 60 ? `, con ${mins(hard)} en Z4–Z5` : ''}. ` +
                    `Baja el ritmo cuando pases de ${Math.round(hrMax * EASY_BELOW)} lpm, sobre todo en las subidas: debes poder conversar.`);
                if (temperature >= HOT_C) improve.push(`Hacía calor (${Math.round(temperature)} °C de media), y eso sube el pulso aunque el esfuerzo sea suave: sal más temprano o ve más lento.`);
            }
        }
    }
    if (intensity.level === 'sin datos') {
        improve.push(rides.some(r => r.summary.avgHeartRate > 0) && !hrMax
            ? 'Todavía no hay una FC máxima confiable, así que no puedo evaluar la intensidad.'
            : 'Usa el sensor de FC durante toda la salida para que pueda evaluar la intensidad.');
    }
    else if (!zones) improve.push(tooHard ? 'Fue más intensa de lo previsto: guarda ese esfuerzo para el día de intervalos.' : 'Tocaban intervalos y fue suave.');
    goals.push(intensity);

    // Long ride: steady effort and few stops
    if (kind === 'larga' && rides.length === 1) {
        const [ride] = rides;
        // Drift only says something about endurance when the ride was easy
        const drift = easy >= EASY_OK && !tooHard ? decoupling(ride.points, ride.summary) : null;
        if (drift && drift.pct < 5) good.push(`Mantuviste el rendimiento hasta el final: deriva cardíaca de ${drift.pct}%.`);
        else if (drift && drift.pct >= 10) improve.push(`Tu pulso subió bastante para el mismo ritmo en la segunda mitad (deriva cardíaca de ${drift.pct}%): empieza más suave, y come y bebe cada 30–45 min.`);
        const stopped = ride.summary.totalTime > 0 ? 1 - ride.summary.totalMovingTime / ride.summary.totalTime : 0;
        if (stopped > STOPPED_SHARE) improve.push(`Estuviste detenido el ${pct(stopped)} del tiempo: intenta hacerla más continua.`);
    }

    const cadences = rides.map(r => r.summary.avgCadence).filter(c => c > 0);
    if (cadences.length && kind !== 'intensa') {
        const cadence = Math.round(sum(cadences) / cadences.length);
        if (cadence < LOW_CADENCE) improve.push(`Tu cadencia media fue de ${cadence} rpm: usa un cambio más liviano y busca 80–90 rpm para cargar menos las piernas.`);
        else if (cadence >= GOOD_CADENCE) good.push(`Buena cadencia: ${cadence} rpm de media.`);
    }

    if (!good.length) good.push('Hiciste la sesión, y mantener la constancia es la base para mejorar.');
    const missed = intensity.level === 'parcial' || intensity.level === 'falta';
    const direction = kind === 'intensa' ? (overdone ? 'bajar' : missed ? 'subir' : null) : missed ? 'bajar' : null;
    return { ...verdictOf({ short, long, tooHard, tooEasy, overdone }, intensity.level), goals, good, improve, direction };
}

function verdictOf({ short, long, tooHard, tooEasy, overdone }, intensity) {
    if (tooHard) return { verdict: 'no', headline: 'No cumpliste la meta: fue más intensa de lo previsto' };
    if (tooEasy) return { verdict: 'no', headline: 'No cumpliste la meta: tocaban intervalos y fue suave' };
    if (short) return { verdict: 'parcial', headline: 'Cumpliste la meta a medias: faltó tiempo' };
    if (long) return { verdict: 'parcial', headline: 'Cumpliste la meta a medias: fue mucho más larga de lo previsto' };
    if (intensity === 'sin datos') return { verdict: 'parcial', headline: 'Cumpliste el tiempo; la intensidad no se puede evaluar' };
    if (intensity === 'falta') return { verdict: 'parcial', headline: 'Cumpliste el tiempo, pero no la intensidad' };
    if (intensity === 'parcial') return { verdict: 'parcial', headline: 'Cumpliste el tiempo, y la intensidad a medias' };
    return { verdict: 'si', headline: overdone ? 'Cumpliste la meta, con más intensidad de la necesaria' : 'Cumpliste la meta' };
}

/** The review as text, for the coach's model. */
export function reviewText({ headline, goals, good, improve }) {
    const measured = goals.map(g => `${g.label.toLowerCase()}: meta ${g.target}, real ${g.actual ?? 'sin datos'}`).join('; ');
    return `${headline} (${measured}). Bien: ${good.join(' ')}${improve.length ? ` Por mejorar: ${improve.join(' ')}` : ''}`;
}
