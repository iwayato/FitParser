// The model's comment on a planned session. The rules (sessionReview.js) already
// decided whether its goal was met; the model only interprets. To make that
// trustworthy, it gets a numbered list of computed facts, must cite the ones
// behind each point, and every point is checked here before it's shown.
import { differenceInCalendarDays } from 'date-fns';
import { ascentOf, decoupling, describeSplit, isHardSession, minutesOf, r1, startOf } from './trainingMetrics';
import { workBlocks, zonesOf } from './sessionReview';
import { dayName, fmtH } from './weekPlanner';
import { routeKey } from './routeStorage';

const MAX_GAP_S = 30;
const MOVING_KMH = 5;
const CLIMB_GRADE = 0.03;
const CLIMB_STRETCH_KM = 0.15;   // grade is measured over stretches this long
const SIMILAR_DAYS = 56;
const MAX_POINT_CHARS = 320;

const secondsOf = (p) => new Date(p.timestamp).getTime() / 1000;
const pct = (x) => `${Math.round(x * 100)}%`;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

/** Average HR and speed of each half of the moving time, or null without HR. */
function halves(points) {
    const samples = [];
    for (let i = 1; i < points.length; i++) {
        const dt = secondsOf(points[i]) - secondsOf(points[i - 1]);
        const { heartRate, speed } = points[i];
        if (dt > 0 && dt <= MAX_GAP_S && heartRate && speed >= MOVING_KMH) samples.push({ dt, heartRate, speed });
    }
    const total = samples.reduce((s, x) => s + x.dt, 0);
    if (total < 20 * 60) return null;
    const out = [{ t: 0, hr: 0, v: 0 }, { t: 0, hr: 0, v: 0 }];
    let elapsed = 0;
    for (const x of samples) {
        const h = out[elapsed < total / 2 ? 0 : 1];
        h.t += x.dt;
        h.hr += x.heartRate * x.dt;
        h.v += x.speed * x.dt;
        elapsed += x.dt;
    }
    return out.map(h => ({ hr: Math.round(h.hr / h.t), speed: r1(h.v / h.t) }));
}

/** Share of the time above `limit` bpm that was ridden uphill, or null when there's too little of it or no altitude. */
function climbingShare(points, limit) {
    let above = 0, uphill = 0, from = 0, stretchAbove = 0;
    for (let i = 1; i < points.length; i++) {
        const dt = secondsOf(points[i]) - secondsOf(points[i - 1]);
        if (dt > 0 && dt <= MAX_GAP_S && points[i].heartRate > limit) stretchAbove += dt;
        const km = points[i].distance - points[from].distance;
        if (!(km >= CLIMB_STRETCH_KM) && i < points.length - 1) continue;
        above += stretchAbove;
        if (km > 0 && (points[i].altitude - points[from].altitude) / (km * 1000) >= CLIMB_GRADE) uphill += stretchAbove;
        from = i;
        stretchAbove = 0;
    }
    return above >= 5 * 60 ? uphill / above : null;
}

const TONE = { ok: 'bien', parcial: 'mejorar', falta: 'mejorar', 'sin datos': 'neutro' };

/**
 * Everything the model may use for its comment.
 * @param {Object} progress - weekProgress output
 * @param {number} day - day of the plan, with at least one ride
 * @param {Object} m - computeTrainingMetrics output
 * @returns {Array<{ id, text, tone: 'bien' | 'mejorar' | 'neutro' }>}
 *   tone: what the rules think of it; a point can't say the opposite
 */
export function sessionFacts(progress, day, m) {
    const { session, rides, review } = progress.days[day];
    const { kind } = session;
    const hrMax = m.opts.hrMaxReliable ? m.opts.hrMax : null;
    const ride = rides.reduce((a, b) => (minutesOf(b) > minutesOf(a) ? b : a));
    const { points, summary: s } = ride;
    const facts = [];
    const add = (tone, text) => facts.push({ id: `H${facts.length + 1}`, tone, text });

    for (const g of review.goals) {
        const reading = g.label !== 'Intensidad' || !review.direction ? ''
            : review.direction === 'subir' ? ' Fue DEMASIADO SUAVE.' : ' Fue DEMASIADO FUERTE.';
        // With more intensity than needed the goal is met, but it isn't something to praise
        add(reading ? 'mejorar' : TONE[g.level], `${g.label}: hizo ${g.actual ?? '(sin datos)'}; la meta era ${g.target}.${reading}`);
    }
    // The only advice the model may give: it chooses and explains, it doesn't make it up
    for (const text of review.improve) add('mejorar', `Consejo: ${text}`);

    const zones = zonesOf(rides, hrMax);
    if (zones) add('neutro', `Tiempo por zona de FC: ${zones.seconds.map((x, i) => `Z${i + 1} ${pct(x / zones.total)}`).join(', ')}.`);

    if (kind === 'intensa' && hrMax) {
        const { blocks } = workBlocks(points, hrMax, 90);
        if (blocks.length > 1 && blocks.length <= 10) {
            add('neutro', `Esfuerzos en Z4–Z5, en orden: ${blocks.map((b, i) => `n.º ${i + 1} de ${r1(b.seconds / 60)} min a ${b.hr} lpm de media`).join('; ')}.`);
        }
    }
    if (kind !== 'intensa') {
        const h = halves(points);
        if (h) add('neutro', `Primera mitad: ${h[0].speed} km/h con ${h[0].hr} lpm de media. Segunda mitad: ${h[1].speed} km/h con ${h[1].hr} lpm.`);
        const drift = isHardSession(ride, m.opts) ? null : decoupling(points, s);
        // A large negative drift comes from the route or the warm-up, not from endurance
        if (drift && drift.pct > -5) add(drift.pct < 5 ? 'bien' : drift.pct >= 10 ? 'mejorar' : 'neutro', `Deriva cardíaca: ${drift.pct}% (menos de 5% es buena resistencia; más de 10%, floja).`);
        const uphill = hrMax ? climbingShare(points, hrMax * 0.7) : null;
        if (uphill !== null) add('neutro', `Del tiempo por encima de Z2 (más de ${Math.round(hrMax * 0.7)} lpm), el ${pct(uphill)} fue subiendo y el ${pct(1 - Math.round(uphill * 100) / 100)} en llano o bajada.`);
    }
    if (ascentOf(ride)) add('neutro', `Recorrido: ${r1(s.totalDistance)} km con ${Math.round(ascentOf(ride))} m de desnivel.`);
    if (s.avgCadence > 0) {
        const c = Math.round(s.avgCadence);
        add(c >= 80 ? 'bien' : c < 70 ? 'mejorar' : 'neutro', `Cadencia media: ${c} rpm (lo recomendable es 80–90 rpm).`);
    }
    if (s.avgTemperature >= 28) add('neutro', `Temperatura media: ${Math.round(s.avgTemperature)} °C; el calor sube el pulso para el mismo esfuerzo.`);
    const stopped = s.totalTime > 0 ? 1 - s.totalMovingTime / s.totalTime : 0;
    if (kind === 'larga' && stopped > 0.1) add(stopped > 0.25 ? 'mejorar' : 'neutro', `Estuvo detenido el ${pct(stopped)} del tiempo total.`);

    // What came before it
    const own = new Set(rides.map(routeKey));
    const before = m.sorted.filter(r => startOf(r) < startOf(ride) && !own.has(routeKey(r)));
    if (before.length) {
        const gap = differenceInCalendarDays(startOf(ride), startOf(before[0]));
        const what = `una salida ${isHardSession(before[0], m.opts) ? 'exigente' : 'no exigente'} de ${fmtH(minutesOf(before[0]) / 60)}`;
        add('neutro', gap <= 1 ? `${gap ? 'El día anterior' : 'Ese mismo día, antes,'} hizo ${what}.` : `Venía de ${gap - 1} ${gap === 2 ? 'día' : 'días'} sin salir; la salida previa fue ${what.replace('una salida ', '')}.`);
    }
    const hard = isHardSession(ride, m.opts);
    const similar = before.filter(r => {
        const ratio = minutesOf(r) / minutesOf(ride);
        return startOf(ride) - startOf(r) < SIMILAR_DAYS * 86400000 && ratio > 0.7 && ratio < 1.4 &&
            r.summary.avgHeartRate > 0 && r.summary.avgSpeed > 0 && isHardSession(r, m.opts) === hard;
    }).slice(0, 5);
    if (similar.length >= 2 && s.avgHeartRate > 0 && s.avgSpeed > 0) {
        const hr = Math.round(mean(similar.map(r => r.summary.avgHeartRate)));
        const speed = r1(mean(similar.map(r => r.summary.avgSpeed)));
        const versus = (diff, margin, more, less) => (Math.abs(diff) < margin ? 'casi igual' : diff > 0 ? more : less);
        add('neutro', `Comparación con sus ${similar.length} salidas parecidas anteriores: pulso medio ${versus(s.avgHeartRate - hr, 4, 'más alto', 'más bajo')} (${Math.round(s.avgHeartRate)} lpm ahora, ${hr} antes) y ` +
            `velocidad ${versus(s.avgSpeed - speed, 1, 'más alta', 'más baja')} (${r1(s.avgSpeed)} km/h ahora, ${speed} antes); el terreno y el viento también influyen.`);
    }
    const next = progress.days.findIndex((d, i) => i > day && d?.status === 'pendiente');
    if (next >= 0) add('neutro', `Próxima sesión del plan: ${dayName(progress.start, next).toLowerCase()}, ${describeSplit([progress.days[next].session])}.`);
    return facts;
}

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

const SYSTEM = `Eres un entrenador de ciclismo. Comentas UNA sesión que el deportista ya hizo. Escribes en español neutro, tuteando ("hiciste", "puedes"), con frases cortas y claras.

El veredicto y los hechos ya están calculados y son correctos. Tu trabajo es interpretarlos: qué es lo más importante, cómo se relacionan y qué conviene cambiar.

REGLAS:
- Cada punto indica en "hechos" los identificadores (H1, H2…) en los que se basa. No escribas los identificadores dentro del texto.
- Usa solo números que aparezcan en los hechos, con su misma unidad. No calcules números nuevos.
- No contradigas el veredicto. Si la intensidad fue DEMASIADO FUERTE, hay que ir más suave; si fue DEMASIADO SUAVE, hay que ir más fuerte.
- Cada punto de "bien" se basa en al menos un hecho marcado [bien], y cada punto de "mejorar", en al menos uno marcado [mejorar].
- En "mejorar" usa solo los hechos que empiezan con "Consejo" o los marcados [mejorar]: explícalos con tus palabras y relaciónalos con los demás hechos. No agregues otros consejos.
- No supongas causas que los hechos no muestran (sueño, comida, motivación, viento). Si relacionas dos hechos, dilo como posibilidad: "puede deberse a".
- No des consejos médicos.
- "comentario": 1 o 2 frases con lo más importante de la sesión; no repitas la lista de datos.
- "bien": 1 o 2 puntos. "mejorar": 1 o 2 puntos concretos, hablándole al deportista ("baja el ritmo…", no "bajar el ritmo"). Si no hay hechos marcados [mejorar], deja la lista vacía.`;

const pointSchema = (ids) => ({
    type: 'object',
    properties: {
        hechos: { type: 'array', items: { type: 'string', enum: ids }, minItems: 1, maxItems: 4 },
        texto: { type: 'string' },
    },
    required: ['hechos', 'texto'],
});

/** Messages, output schema and what's needed to check the answer. */
export function buildSessionRequest(progress, day, m) {
    const { session, review } = progress.days[day];
    const facts = sessionFacts(progress, day, m);
    const point = pointSchema(facts.map(f => f.id));
    const improvable = facts.some(f => f.tone === 'mejorar');
    const mark = { bien: ' [bien]', mejorar: ' [mejorar]', neutro: '' };
    return {
        facts,
        verdict: review.verdict,
        direction: review.direction,
        messages: [
            { role: 'system', content: SYSTEM },
            {
                role: 'user',
                content: `SESIÓN PREVISTA: ${describeSplit([session])}.\nVEREDICTO: ${review.headline}.\nHECHOS:\n${facts.map(f => `${f.id}${mark[f.tone]}: ${f.text}`).join('\n')}`,
            },
        ],
        schema: {
            type: 'object',
            properties: {
                comentario: point,
                bien: { type: 'array', items: point, minItems: 1, maxItems: 2 },
                mejorar: { type: 'array', items: point, ...(improvable ? { minItems: 1, maxItems: 2 } : { maxItems: 0 }) },
            },
            required: ['comentario', 'bien', 'mejorar'],
        },
    };
}

// ---------------------------------------------------------------------------
// Check
// ---------------------------------------------------------------------------

const UNITS = 'lpm|km\\/h|km|rpm|°C|%|min(?:utos?)?|h(?:oras?)?|W|m(?:etros)?';
// "150 lpm", "80–90 rpm", "4 × 4 min": the unit goes with every number before it
const QUANTITY_RE = new RegExp(`(?<![\\p{L}\\d.,])(\\d+(?:[.,]\\d+)?)(?:\\s*(?:[–-]|×|x|a|y|o)\\s*(\\d+(?:[.,]\\d+)?))?\\s*(${UNITS})?(?![\\p{L}\\d])`, 'giu');
const unitOf = (u) => {
    const x = (u ?? '').toLowerCase();
    return x.startsWith('min') ? 'min' : x.startsWith('hora') ? 'h' : x.startsWith('metro') ? 'm' : x;
};

function quantities(text) {
    return [...text.matchAll(QUANTITY_RE)].flatMap(([, a, b, unit]) =>
        [a, b].filter(Boolean).map(n => {
            const value = parseFloat(n.replace(',', '.'));
            // "60 min" and "1 h" are the same
            return unitOf(unit) === 'h' ? { value: value * 60, unit: 'min', written: `${n} h` } : { value, unit: unitOf(unit), written: `${n} ${unit ?? ''}`.trim() };
        }));
}

const FOREIGN_RE = /[\u0400-\u04ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/;
const SAYS_MET_RE = /(?<!\bno\s)(?<!\bsin\s)\b(?:cumpliste|lograste|alcanzaste|completaste)\s+(?:con\s+)?(?:la|tu|el)\s+(?:meta|objetivo)/i;
const PARTLY_RE = /a medias|parcial|en parte|pero|aunque|solo/i;
const SAYS_MISSED_RE = /\bno\s+(?:cumpliste|lograste|alcanzaste|completaste)\s+(?:con\s+)?(?:la|tu|el)\s+(?:meta|objetivo)/i;

// Advice or readings that go the wrong way: "aumenta la intensidad", "fue muy ligera"
const WHAT = '(?:\\S+\\s+){0,3}?(?:intensidad|ritmo|esfuerzo|exigencia|velocidad|pulso|frecuencia)';
const NOT = '(?<!\\b(?:no|sin|evita|evitar|evitando)\\s)';
const RAISE_RE = new RegExp(`${NOT}\\b(?:aument(?:a|ar|es)|increment(?:a|ar|es)|sub(?:e|ir|as)|elev(?:a|ar|es)|mejor(?:a|ar)) ${WHAT}|ritmo más (?:exigente|alto|fuerte|intenso)(?!\\s+(?:del?|que)\\b)`, 'i');
const LOWER_RE = new RegExp(`${NOT}\\b(?:baj(?:a|ar|es)|reduc(?:e|ir|zcas)|disminu(?:ye|ir|yas)) ${WHAT}|ritmo más (?:suave|bajo|lento)`, 'i');
const TOO_EASY_RE = /\b(?:muy|demasiado|más)\s+(?:ligera?|suaves?|baj[ao]|fácil)\s*(?:de|que|,|\.|$)|no\s+(?:se\s+)?(?:alcanz|lleg)\S*\s+(?:a\s+)?(?:la|tu)\s+intensidad/i;
const TOO_HARD_RE = /\b(?:muy|demasiado|más)\s+(?:fuerte|intens[ao]|exigente|alt[ao])\s*(?:de|que|,|\.|$)/i;
const TOO_MUCH_EASY_RE = /(?:demasiado|más|mucho) tiempo en Z[12]\b(?!\s*(?:la próxima|para))|tiempo en Z[12]\b[^.]*\bmás (?:de lo|del) /i;
const IMPERSONAL_RE = /^\p{Lu}\p{Ll}+(?:ar|er|ir)\s|^(?:Cumplió|Hizo|Mantuvo|Completó|Logró)\b/u;

// Things that can only be mentioned when a fact measured them
const TOPICS = [
    [/cadencia|\brpm\b/i, /cadencia/i, 'la cadencia'],
    [/deriva/i, /deriva/i, 'la deriva cardíaca'],
    [/\bcalor|temperatura/i, /calor|temperatura/i, 'el calor'],
    [/salidas? (?:parecidas? |similares? )?(?:anterior|previa)|comparad[ao] con/i, /^Comparación|salida previa|anterior hizo/i, 'salidas anteriores'],
];

/** Why a point can't be shown, or [] if it's fine. */
function pointIssues(point, section, { facts, verdict, direction }) {
    const text = typeof point?.texto === 'string' ? point.texto.trim() : '';
    if (!text) return ['está vacío'];
    const issues = [];
    const cited = facts.filter(f => Array.isArray(point.hechos) && point.hechos.includes(f.id));
    if (!cited.length || cited.length !== new Set(point.hechos).size) issues.push('no indica hechos válidos');
    if (text.length > MAX_POINT_CHARS) issues.push('es demasiado largo');
    if (FOREIGN_RE.test(text)) issues.push('tiene texto en otro idioma');
    if (/\bH\d+\b/.test(text)) issues.push('escribe identificadores de hechos dentro del texto');

    // Each number must be in the facts it cites, with the same unit
    const known = cited.flatMap(f => quantities(f.text));
    for (const q of quantities(text)) {
        if (!q.unit && q.value < 10) continue; // "2 mitades", "las 3 series"
        const found = known.some(k => Math.abs(k.value - q.value) < 0.05 && (!q.unit || k.unit === q.unit));
        if (!found) issues.push(`"${q.written}" no está en los hechos que cita`);
    }

    // Sections must rest on what the rules marked (when a ride has nothing good, any fact will do)
    if (cited.length && (section === 'bien' || section === 'mejorar') && !cited.some(f => f.tone === section) &&
        (section === 'mejorar' || facts.some(f => f.tone === 'bien'))) {
        issues.push(`no se basa en ningún hecho marcado [${section}]`);
    }
    if (direction !== 'subir' && RAISE_RE.test(text)) issues.push(`aconseja más intensidad, y ${direction === 'bajar' ? 'la sesión fue demasiado fuerte' : 'la intensidad no hay que cambiarla'}`);
    if (direction !== 'bajar' && LOWER_RE.test(text)) issues.push(`aconseja menos intensidad, y ${direction === 'subir' ? 'la sesión fue demasiado suave' : 'la intensidad no hay que cambiarla'}`);
    if (direction === 'bajar' && TOO_EASY_RE.test(text) && !LOWER_RE.test(text) && section !== 'mejorar') issues.push('dice que fue suave o que faltó intensidad, y fue demasiado fuerte');
    if (direction === 'subir' && TOO_HARD_RE.test(text) && section !== 'mejorar') issues.push('dice que fue fuerte, y fue demasiado suave');
    // Z1–Z2 is the goal of an easy session: there's no such thing as too much of it
    if (direction === 'bajar' && TOO_MUCH_EASY_RE.test(text)) issues.push('dice que pasó demasiado tiempo en Z1–Z2, y esa era la meta');
    for (const [mention, source, name] of TOPICS) {
        if (mention.test(text) && !cited.some(f => source.test(f.text))) issues.push(`habla de ${name} sin citar un hecho que lo mida`);
    }
    if (IMPERSONAL_RE.test(text)) issues.push('no le habla al deportista de "tú"');
    if (verdict === 'si' && SAYS_MISSED_RE.test(text)) issues.push('contradice el veredicto: la meta se cumplió');
    if (verdict !== 'si' && SAYS_MET_RE.test(text) && !(verdict === 'parcial' && PARTLY_RE.test(text))) issues.push('contradice el veredicto: la meta no se cumplió del todo');
    return issues;
}

/**
 * Split the model's answer into the points that can be shown and the problems found.
 * @returns {{ comment: { comentario, bien, mejorar }, issues: string[] }} points as { texto, hechos: fact texts }
 */
export function checkComment(answer, request) {
    const issues = [];
    const seen = new Set();
    const keep = (point, section) => {
        const found = pointIssues(point, section, request);
        const text = point?.texto?.trim?.();
        if (!found.length && seen.has(text)) found.push('está repetido');
        if (found.length) {
            issues.push(`${section}${text ? ` ("${text.slice(0, 60)}${text.length > 60 ? '…' : ''}")` : ''}: ${found.join('; ')}`);
            return null;
        }
        seen.add(text);
        return { texto: text, hechos: request.facts.filter(f => point.hechos.includes(f.id)).map(f => f.text) };
    };
    const list = (section) => (Array.isArray(answer?.[section]) ? answer[section] : []).slice(0, 2).map(p => keep(p, section)).filter(Boolean);
    const comment = { comentario: keep(answer?.comentario, 'comentario'), bien: list('bien'), mejorar: list('mejorar') };
    if (request.facts.some(f => f.tone === 'mejorar') && !comment.mejorar.length && !issues.some(i => i.startsWith('mejorar'))) issues.push('mejorar: falta al menos un punto basado en los hechos marcados [mejorar]');
    return { comment, issues };
}

/**
 * Ask the model for the comment. With problems it's asked once more; what is
 * still wrong is left out, and without a valid main comment there's none.
 * chat(messages, schema) → raw JSON text
 * @returns {{ comment: Object | null, issues: string[], retried: boolean, dropped: number }}
 *   issues: problems of the first answer; dropped: problems left after the retry
 */
export async function commentSession(request, chat) {
    const parse = (raw) => { try { return JSON.parse(raw); } catch { return {}; } };
    const raw = await chat(request.messages, request.schema);
    const first = checkComment(parse(raw), request);
    if (!first.issues.length) return { comment: first.comment, issues: [], retried: false, dropped: 0 };

    const second = checkComment(parse(await chat([
        ...request.messages,
        { role: 'assistant', content: raw },
        { role: 'user', content: `Tu respuesta tiene estos problemas:\n${first.issues.map(i => `- ${i}`).join('\n')}\nResponde de nuevo el JSON completo, corrigiéndolos.` },
    ], request.schema)), request);
    const pick = (section) => (second.comment[section].length ? second.comment[section] : first.comment[section]);
    const comment = { comentario: second.comment.comentario ?? first.comment.comentario, bien: pick('bien'), mejorar: pick('mejorar') };
    return { comment: comment.comentario ? comment : null, issues: first.issues, retried: true, dropped: second.issues.length };
}
