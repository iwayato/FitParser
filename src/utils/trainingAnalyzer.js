import { addDays, format, differenceInCalendarDays } from 'date-fns';
import { es } from 'date-fns/locale';
import { computeTrainingMetrics, decouplingReading, describeSplit, minutesOf, sessionLoad, startOf, r1, MIN_STEADY_DECOUPLING_RIDES } from './trainingMetrics';
import { dataRequirements } from './dataRequirements';
import { withWeekPlan } from './weekProgress';

// Builds the AI coach request. Rules and output format go in the system message;
// the user message carries only pre-computed facts. Decisions that can be made by
// rules (load status, recovery) are made in trainingMetrics and handed over as facts.

export const SECTIONS = [
    {
        key: 'carga', label: 'Carga', diagnostic: true,
        hint: 'estado de la carga usando la línea "Carga 7 días", su ratio y su clasificación; nunca la semana en curso',
    },
    {
        // Not validated: besides the decision it prescribes today's session (new numbers are expected)
        key: 'recuperacion', label: 'Recuperación', diagnostic: false,
        hint: 'explica la "Decisión de recuperación" ya tomada (no la cambies) y detalla la "Sesión de hoy" indicada, con la misma duración; si ya entrenó hoy, detalla la sesión de mañana',
    },
    {
        key: 'tendencia', label: 'Tendencia', diagnostic: true,
        hint: 'volumen, eficiencia, distribución por zonas y deriva cardíaca, solo con las líneas dadas',
    },
    {
        key: 'plan', label: 'Próximas 2 semanas', diagnostic: false,
        hint: 'copia las líneas "Semana 1" y "Semana 2" de las PAUTAS DEL PLAN con las mismas sesiones y duraciones, con las mismas series entre paréntesis (no las cambies), y agrega a cada sesión dónde o cómo hacerla, orientado al objetivo si existe',
    },
    {
        key: 'enfoque', label: 'Enfoque', diagnostic: false,
        hint: 'el cambio de mayor impacto, ligado al hallazgo principal',
    },
];

/** JSON schema for Ollama structured output. */
export const RESPONSE_SCHEMA = {
    type: 'object',
    properties: Object.fromEntries(SECTIONS.map(s => [s.key, { type: 'string' }])),
    required: SECTIONS.map(s => s.key),
};

const fmtDay = (d) => format(d, 'EEE d MMM', { locale: es });
const fmtLongDay = (d) => format(d, "EEEE d 'de' MMMM", { locale: es });
const agoText = (days) => (days === 0 ? 'HOY' : days === 1 ? 'ayer' : `hace ${days} d`);
const fmtWeek = (d) => format(d, 'd MMM', { locale: es });
const signed = (n) => `${n >= 0 ? '+' : ''}${n}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// Ascent only when measured: devices without altimetry would otherwise read as flat rides
const describeAscent = (t) => {
    if (t.ascent === null) return '';
    return t.ascentCount < t.count
        ? `, ${t.ascent} m desnivel (medido en ${t.ascentCount} de ${t.count})`
        : `, ${t.ascent} m desnivel`;
};
const describeTotals = (t) =>
    `${plural(t.count, 'salida', 'salidas')}, ${t.km} km, ${t.hours} h${describeAscent(t)}, carga ${t.load}`;

function sessionLine(route, m) {
    const s = route.summary;
    const { hrMax, ftp } = m.opts;
    const parts = [
        `${fmtDay(startOf(route))} (${agoText(differenceInCalendarDays(m.now, startOf(route)))})`,
        s.sport || 'actividad',
        `${r1(s.totalDistance || 0)} km`,
        `${Math.round(minutesOf(route))} min`,
    ];
    if (s.totalAscent) parts.push(`${Math.round(s.totalAscent)} m desnivel`);
    if (s.avgSpeed) parts.push(`${r1(s.avgSpeed)} km/h`);
    // % of max only when max HR is trustworthy; otherwise it overstates intensity
    if (s.avgHeartRate) {
        parts.push(hrMax && m.hrMaxReliable
            ? `FC media ${s.avgHeartRate} lpm (${Math.round((s.avgHeartRate / hrMax) * 100)}% máx)`
            : `FC media ${s.avgHeartRate} lpm`);
    }
    if (s.avgPower) parts.push(ftp ? `${Math.round(s.avgPower)} W (${Math.round((s.avgPower / ftp) * 100)}% FTP)` : `${Math.round(s.avgPower)} W`);
    if (s.aerobicTrainingEffect) parts.push(`TE aeróbico ${r1(s.aerobicTrainingEffect)}`);
    parts.push(`carga ${Math.round(sessionLoad(route, m.opts))}`);
    return parts.join(', ');
}

/** The data block sent as the user message. */
export function buildFacts(m, { compact = false } = {}) {
    const lines = [];
    const add = (s = '') => lines.push(s);

    // Written in full, here and next to today's session: small models guess the weekday otherwise
    const todayName = fmtLongDay(m.now);
    const tomorrowName = fmtLongDay(addDays(m.now, 1));
    add(`HOY es ${todayName} de ${m.now.getFullYear()}. MAÑANA es ${tomorrowName}.`);
    if (m.shortHistory) {
        add(`AVISO: solo hay ${plural(m.sessionCount, 'sesión registrada', 'sesiones registradas')} en ${plural(m.historyDays, 'día', 'días')}. No hables de tendencias.`);
    }

    add('\nPERFIL:');
    if (m.goal) {
        let g = `Objetivo: ${m.goal.text}`;
        if (m.goal.daysLeft != null) {
            g += m.goal.daysLeft >= 0 ? ` (en ${plural(m.goal.daysLeft, 'día', 'días')}, ${plural(m.goal.weeksLeft, 'semana', 'semanas')})` : ' (fecha ya pasada)';
        }
        add(g);
    }
    else add('Objetivo: no definido (da consejos para mejorar la forma general)');
    if (m.profile.weeklyHours) add(`Disponibilidad: ${m.profile.weeklyHours} h/semana`);
    if (m.profile.trainingDays) add(`Días disponibles: ${m.profile.trainingDays}`);
    if (!m.opts.hrMax) add('FC máxima: desconocida');
    else if (m.hrMaxReliable) add(`FC máxima: ${m.opts.hrMax} lpm (${m.hrMaxSource})`);
    else add(`FC máxima: ${m.opts.hrMax} lpm (máxima registrada en solo ${plural(m.hrRideCount, 'salida', 'salidas')}: probablemente tu máxima real es más alta, así que los porcentajes de FC pueden verse más altos de lo real)`);
    if (m.ftp) add(`FTP: ${m.ftp} W (${m.ftpSource})`);
    else if (m.ftpEstimate) {
        const e = m.ftpEstimate;
        const how = e.measured ? 'de pocas salidas con potenciómetro' : 'sin potenciómetro, calculado con velocidad, pendiente y peso';
        add(`FTP estimado: ~${e.value} W (${e.wkg} W/kg), ${how}: es orientativo, no lo uses para dar objetivos en vatios`);
    }

    add('\nÚLTIMA SESIÓN:');
    add(sessionLine(m.last.route, m));
    let ctx = `Terminó ${m.today.done ? 'HOY, ' : ''}hace ${m.last.hoursSince} h.`;
    if (m.last.durationVsTypical) ctx += ` Duró ${m.last.durationVsTypical}× tu duración habitual (${m.last.typicalMin} min).`;
    ctx += ` Exigente: ${m.last.hard ? 'sí' : 'no'}. Larga: ${m.last.long ? 'sí' : 'no'}.`;
    if (m.last.decoupling) {
        const d = m.last.decoupling;
        ctx += ` Deriva cardíaca: ${d.pct}% (medida con ${d.source})`;
        // Only steady aerobic rides say something about base fitness
        ctx += m.last.steady
            ? ` → ${d.reading}.`
            : '; salida larga o exigente: no concluyente sobre tu base aeróbica, la deriva también sube por fatiga, calor o hidratación.';
    }
    add(ctx);
    add(`Días seguidos entrenando: ${m.streakDays}. Días con actividad en los últimos 14: ${m.activeDays14}.`);
    // "última sesión… hace menos de 24 h" reads as yesterday's
    const reason = m.today.done ? m.recovery.reason.replace(/última sesión (.+) hace menos de \d+ h/, 'la sesión de HOY fue $1') : m.recovery.reason;
    add(`Decisión de recuperación${m.today.done ? ' para el resto de hoy' : ''}: ${m.recovery.decision} (${m.recovery.detail}), porque ${reason}.`);
    const noIntervals = m.today.kind === 'suave' || m.today.kind === 'larga' ? ' Es a ritmo continuo, sin series ni intervalos.' : '';
    add(m.today.done
        ? `Sesión de hoy (${todayName}): ninguna, YA ENTRENÓ HOY (no digas que puede entrenar hoy). Sesión de mañana (${tomorrowName}; decidida, no la cambies): ${m.today.next}.${noIntervals}`
        : `Sesión de hoy (${todayName}; decidida, no la cambies): ${m.today.text}.${noIntervals}`);

    add('\nCARGA:');
    add(m.loadMode === 'duración'
        ? 'Cálculo: basado solo en la duración (menos del 80% de tus salidas recientes tienen FC o potencia fiables).'
        : 'Cálculo: duración × intensidad medida (FC o potencia).');
    add(m.load.ratio !== null
        ? `Carga 7 días: ${m.load.acute} vs base semanal (promedio 4 semanas): ${m.load.chronicWeekly}. Ratio ${m.load.ratio} → ${m.load.status}: ${m.load.reading}.`
        : `Carga 7 días: ${m.load.acute}. Sin base de comparación (${plural(m.historyDays, 'día', 'días')} de historial).`);
    const cw = m.currentWeek;
    add(`Semana en curso (incompleta, ${cw.daysElapsed} de 7 días): ${describeTotals(cw.current)}. Mismos días de la semana anterior: ${describeTotals(cw.previousSameDays)}.`);

    add('\nTENDENCIAS:');
    const vt = m.volumeTrend;
    add(vt
        ? `Volumen: ${vt.recentHoursPerWeek} h/semana (últimas 4 semanas) vs ${vt.previousHoursPerWeek} h/semana (4 anteriores), ${signed(vt.changePct)}%, ${vt.direction}.`
        : 'Volumen: historial insuficiente.');
    if (m.efficiencyChangePct !== null) add(`Eficiencia (km/h por lpm, depende del terreno): ${signed(m.efficiencyChangePct)}% vs las 4 semanas anteriores.`);
    if (m.zones?.reliable) {
        const z = m.zones;
        add(`Zonas de FC (28 días, ${z.coverage.withHr} de ${z.coverage.total} salidas con FC): Z1 ${z.pct[0]}%, Z2 ${z.pct[1]}%, Z3 ${z.pct[2]}%, Z4 ${z.pct[3]}%, Z5 ${z.pct[4]}% → bajo el primer umbral (Z1–Z3) ${z.low}%, umbral (Z4) ${z.mid}%, alta (Z5) ${z.high}%: ${z.reading}.`);
    }
    else if (m.zones) {
        add(`Zonas de FC: no concluyentes (${m.zones.unreliableReason}). No saques conclusiones sobre tu distribución de intensidad.`);
    }
    const d = m.decouplingStats;
    if (d.steadyCount) {
        let line = `Deriva cardíaca media en salidas suaves y constantes de 1–4 h (28 días): ${d.steadyAvg}% en ${plural(d.steadyCount, 'salida', 'salidas')} → ${decouplingReading(d.steadyAvg)}`;
        if (d.steadyCount < MIN_STEADY_DECOUPLING_RIDES) line += ' (una sola salida: indicativo, falta confirmarlo)';
        add(`${line}.`);
    }
    else if (d.demandingCount) {
        add(`Deriva cardíaca: no concluyente (solo medida en ${plural(d.demandingCount, 'salida larga o exigente', 'salidas largas o exigentes')}, donde sube por fatiga aunque la base sea buena). No saques conclusiones sobre tu base aeróbica.`);
    }

    const pending = dataRequirements(m).filter(r => r.status !== 'ok');
    if (pending.length) {
        add('\nDATOS PENDIENTES (sin ellos estas observaciones no son concluyentes):');
        pending.forEach(r => add(`- ${r.label} (${r.have}): sin esto no se puede concluir sobre ${r.unlocks}.${compact ? '' : ` Cómo obtenerlo: ${r.action}`}`));
    }

    const p = m.plan;
    add('\nPAUTAS DEL PLAN (calculadas, respétalas):');
    add(`Volumen: semana 1 = ${p.week1Hours} h, semana 2 = ${p.week2Hours} h (${p.rationale}).`);
    add(`Sesiones intensas (Z4–Z5) por semana: máximo ${p.hardSessionsPerWeek}. Salida más larga: hasta ${p.longestRideHours} h. Intensidad: ${p.intensityNote}.`);
    add('Plan (ya suma el total; copia estas dos líneas y agrega a cada sesión qué hacer):');
    add(`Semana 1 (${p.week1Hours} h): ${describeSplit(p.week1Split)}.`);
    add(`Semana 2 (${p.week2Hours} h): ${describeSplit(p.week2Split)}.`);
    if (m.weekPlan) {
        add(`\nAVANCE DE LA SEMANA 1 (ya está en curso, ${m.weekPlan.label}; en el plan copia igual la línea "Semana 1" completa, con las sesiones cumplidas incluidas):`);
        m.weekPlan.lines.forEach(l => add(`- ${l}`));
        if (m.weekPlan.extraHours) add(`- Salidas fuera del plan: ${m.weekPlan.extraHours} h`);
        if (m.weekPlan.lastReview) add(`\nEVALUACIÓN DE LA ÚLTIMA SESIÓN DEL PLAN (ya decidida, no la contradigas): ${m.weekPlan.lastReview}`);
    }

    if (!m.shortHistory) {
        add('\nSEMANAS COMPLETAS (más reciente primero):');
        m.weeks.slice(0, compact ? 4 : 8).forEach(w => add(`${fmtWeek(w.start)}: ${describeTotals(w)}`));
    }

    const recent = m.last28.slice(1, compact ? 5 : 12);
    if (recent.length) {
        add('\nOTRAS SESIONES (28 días):');
        recent.forEach(r => add(`- ${sessionLine(r, m)}`));
    }

    return lines.join('\n');
}

function systemPrompt({ json }) {
    const format = json
        ? `Responde en JSON con estas claves, 1 o 2 frases cada una:\n${SECTIONS.map(s => `- "${s.key}": ${s.hint}`).join('\n')}`
        : `Responde con exactamente estas 5 secciones, 1 o 2 frases cada una, separadas por una línea en blanco:\n${SECTIONS.map(s => `**${s.label}**: <${s.hint}>`).join('\n\n')}`;

    return `Eres un entrenador de ciclismo experto. Analizas datos de entrenamiento ya calculados y das consejos directos, en español, usando números.

REGLAS:
- Usa solo los números de los datos; no hagas cálculos nuevos ni inventes datos.
- Las decisiones ya tomadas (clasificación de la carga, decisión de recuperación) son correctas: explícalas, no las cambies.
- La semana en curso está incompleta: no la uses para juzgar la carga ni el volumen.
- Si hay un AVISO de historial corto, no hables de tendencias y dilo.
- Si hay objetivo, orienta el plan hacia él y respeta la disponibilidad indicada. Si no hay disponibilidad, no supongas una.
- Si el objetivo es "no definido", no menciones subidas, carreras ni eventos concretos: orienta los consejos a la forma general.
- El plan debe ser coherente con el Enfoque y con la decisión de recuperación.
- Zonas de FC (% de la FC máxima): Z1 <60%, Z2 60–70%, Z3 70–80%, Z4 80–90%, Z5 >90%. Para la distribución de intensidad (modelo de 3 zonas de Seiler), Z1–Z3 están bajo el primer umbral y cuentan como suaves; Z4 es la zona de umbral y Z5 la alta.
- La carga se mide en TRIMP: minutos multiplicados por el peso de la zona de FC (1 en Z1 a 5 en Z5).
- Si un dato dice "no concluyente" o falta, no lo menciones como hallazgo ni lo uses en el Enfoque. No recomiendes mejorar algo que no se pudo medir.
- Si hay DATOS PENDIENTES, en Tendencia di en una frase qué no se puede concluir todavía. Si lo más importante que falta saber depende de un dato pendiente, el Enfoque es conseguir ese dato (usa su "Cómo obtenerlo").
- Si recibes un EJEMPLO, es de otro deportista y solo muestra el formato: no copies su objetivo, sus números ni sus sesiones.

${format}`;
}

// One worked example (Ollama only: it costs ~600 tokens). Its numbers don't match
// any real scenario on purpose; it shows the expected tone and grounding.
const EXAMPLE_FACTS = `EJEMPLO (otro deportista, solo formato)
HOY es jueves 6 de marzo de 2025. MAÑANA es viernes 7 de marzo.

PERFIL:
Objetivo: Subir el Alto de Las Palmas sin parar (en 31 días, 4 semanas)
FC máxima: 186 lpm (perfil)

ÚLTIMA SESIÓN:
mié 5 mar (ayer), cycling, 42 km, 95 min, 610 m desnivel, 26.5 km/h, FC media 141 lpm (76% máx), carga 285
Terminó hace 20 h. Duró 1.1× tu duración habitual (86 min). Exigente: no. Larga: no.
Días seguidos entrenando: 1. Días con actividad en los últimos 14: 5.
Decisión de recuperación: entrenar (puedes subir volumen o intensidad), porque carga reciente por debajo de tu base.
Sesión de hoy (jueves 6 de marzo; decidida, no la cambies): sesión de 1 h con intensidad en Z4–Z5 (4 × 4 min).

CARGA:
Carga 7 días: 520 vs base semanal (promedio 4 semanas): 760. Ratio 0.7 → baja: estás entrenando menos que tu base habitual.

TENDENCIAS:
Volumen: 3.9 h/semana (últimas 4 semanas) vs 5.2 h/semana (4 anteriores), -25%, bajando.
Zonas de FC (28 días): Z1 8%, Z2 21%, Z3 30%, Z4 36%, Z5 5% → bajo el primer umbral (Z1–Z3) 59%, umbral (Z4) 36%, alta (Z5) 5%: mucho tiempo en zona de umbral (Z4, 80–90 % de la FC máx): entrenas a menudo a ritmo "duro" sin llegar a ser intervalos.
Deriva cardíaca media en salidas suaves y constantes de 1–4 h (28 días): 7.8% en 3 salidas → base aeróbica mejorable.

PAUTAS DEL PLAN (calculadas, respétalas):
Volumen: semana 1 = 4.5 h, semana 2 = 5 h (subir de forma gradual (máximo ~15–20% por semana) hacia tu base).
Sesiones intensas (Z4–Z5) por semana: máximo 1. Salida más larga: hasta 2 h. Intensidad: cambia el tiempo en zona de umbral (Z4) por Z2 en las salidas suaves, y deja la intensidad para las sesiones intensas.
Plan (ya suma el total; copia estas dos líneas y agrega a cada sesión qué hacer):
Semana 1 (4.5 h): salida larga de 2 h en Z2, sesión de 1 h con intensidad en Z4–Z5 (4 × 4 min), sesión de 1.5 h suave en Z1–Z2.
Semana 2 (5 h): salida larga de 2 h en Z2, sesión de 1.5 h con intensidad en Z4–Z5 (5 × 6 min), sesión de 1.5 h suave en Z1–Z2.`;

const EXAMPLE_ANSWER = {
    carga: 'Tu carga de 7 días (520) está por debajo de tu base de 760, ratio 0.7: estás entrenando menos de lo habitual.',
    recuperacion: 'Puedes entrenar hoy: la última salida fue moderada (76% de tu FC máxima) y han pasado 20 h. Hoy toca la sesión de 1 h con intensidad: calienta 15 min en Z1–Z2, haz 4 series de 4 min en Z4–Z5 con 4 min suaves entre ellas y termina suave.',
    tendencia: 'El volumen bajó un 25% (de 5.2 a 3.9 h/semana) y el 36% de tu tiempo está en zona de umbral (Z4); la deriva de 7.8% indica que la base aeróbica aún es débil.',
    plan: 'Semana 1 (4.5 h): salida larga de 2 h en Z2 en terreno similar al de la subida, sesión de 1 h con intensidad en Z4–Z5 (4 × 4 min) y sesión de 1.5 h suave en Z1–Z2. Semana 2 (5 h): salida larga de 2 h en Z2, sesión de 1.5 h con intensidad en Z4–Z5 (5 × 6 min) y sesión de 1.5 h suave en Z1–Z2.',
    enfoque: 'Saca tiempo de la zona de umbral: haz las salidas largas realmente suaves (Z2) para bajar la deriva por debajo de 5% antes de la subida.',
};

/**
 * Build the chat request for the coach.
 * compact: shorter facts for small-context models (WebLLM); also drops the worked example by default.
 * example: include the worked example (few-shot).
 * json: ask for JSON output (pair with RESPONSE_SCHEMA); otherwise "**Label**: text" lines.
 * weights: { riderWeight, bikeWeight } in kg, to estimate power and FTP.
 * weekPlan: the athlete's running 7-day plan, which takes the place of the computed week 1.
 * @returns {{ messages, facts, metrics, ruleMetrics, requirements }} or null when there's no data
 *   (ruleMetrics: the metrics without the plan applied)
 */
export function buildCoachRequest(routes, { profile = {}, now = new Date(), weights = {}, weekPlan = null, compact = false, json = !compact, example = !compact } = {}) {
    const ruleMetrics = computeTrainingMetrics(routes, profile, now, weights);
    if (!ruleMetrics) return null;
    const metrics = withWeekPlan(ruleMetrics, weekPlan);

    const facts = buildFacts(metrics, { compact });
    const messages = [{ role: 'system', content: systemPrompt({ json }) }];
    if (example) {
        messages.push(
            { role: 'user', content: EXAMPLE_FACTS },
            { role: 'assistant', content: json ? JSON.stringify(EXAMPLE_ANSWER) : sectionsToMarkdown(EXAMPLE_ANSWER) },
        );
    }
    messages.push({ role: 'user', content: `DATOS REALES DEL DEPORTISTA\n${facts}` });
    return { messages, facts, metrics, ruleMetrics, requirements: dataRequirements(metrics) };
}

// ---------------------------------------------------------------------------
// Output handling
// ---------------------------------------------------------------------------

export function sectionsToMarkdown(sections) {
    return SECTIONS
        .filter(s => sections[s.key])
        .map(s => `**${s.label}**: ${sections[s.key].trim()}`)
        .join('\n\n');
}

/** Parse "**Label**: text" markdown back into { key: text }. */
export function parseSections(text) {
    const out = {};
    const re = /\*\*([^*]+)\*\*\s*:?\s*([\s\S]*?)(?=\n\s*\*\*[^*]+\*\*|$)/g;
    for (const [, label, body] of text.matchAll(re)) {
        const clean = label.trim().replace(/:$/, '').toLowerCase();
        const def = SECTIONS.find(s => s.label.toLowerCase() === clean);
        if (def) out[def.key] = body.trim();
    }
    return out;
}

// Distinctive bits of the worked example; seeing them in an answer means the model copied it.
const EXAMPLE_MARKERS = ['Las Palmas', '7.8%', '5.2 a 3.9'];
// A specific event or goal, which an athlete without a goal can't have: usually the
// example's goal ("antes de la subida") carried over. "en las subidas" (terrain) is fine.
const GOAL_PHRASES_RE = /\b(?:la subida|el puerto|la carrera|tu carrera|el evento|tu evento|la competencia|tu competencia|el gran fondo|tu objetivo)\b/gi;
const NO_GOAL = 'Objetivo: no definido';

/**
 * Example phrases that leaked into the answer and aren't in the real facts, and
 * mentions of a goal when the athlete has none. Returns the phrases as written.
 */
export function findExampleLeaks(sections, facts) {
    const text = Object.values(sections).filter(v => typeof v === 'string').join(' ');
    const out = EXAMPLE_MARKERS.filter(m => text.includes(m) && !facts.includes(m));
    if (facts.includes(NO_GOAL)) {
        for (const m of text.matchAll(GOAL_PHRASES_RE)) if (!out.includes(m[0])) out.push(m[0]);
    }
    return out;
}

/** Ask the model to rewrite the sections that copied the example or invented a goal. */
function leakCorrectionMessage(leaks, facts) {
    const why = facts.includes(NO_GOAL)
        ? 'Este deportista no tiene objetivo definido: no menciones subidas, carreras ni eventos concretos, y orienta los consejos a la forma general.'
        : 'Eso viene del EJEMPLO de otro deportista, no de estos datos.';
    return `Tu respuesta menciona ${leaks.map(l => `"${l}"`).join(', ')}. ${why} Responde de nuevo el mismo JSON, igual que antes pero sin eso.`;
}

/** Drop the sentences of a text that contain any of the phrases; null if nothing would be left. */
function dropSentences(text, phrases) {
    const kept = text.split(/(?<=[.!?])\s+/).filter(sentence => !phrases.some(p => sentence.toLowerCase().includes(p.toLowerCase())));
    return kept.length ? kept.join(' ') : null;
}

const NUM_RE = /(?<![A-Za-z\d])-?\d+(?:[.,]\d+)?/g;
const numbersIn = (text) => [...text.matchAll(NUM_RE)].map(m => parseFloat(m[0].replace(',', '.')));

/**
 * Numbers the model wrote in diagnostic sections that don't appear in the facts.
 * Plan sections are skipped: proposing new numbers there is expected.
 * Integers under 10 are skipped too (zones, day counts, "2 semanas").
 */
export function findUnverifiedNumbers(sections, facts) {
    const known = numbersIn(facts).map(Math.abs);
    const matches = (n) => known.some(k => Math.abs(k - n) < 0.05 || Math.round(k) === n);
    const unverified = [];
    for (const s of SECTIONS.filter(s => s.diagnostic)) {
        for (const n of numbersIn(sections[s.key] || '')) {
            const abs = Math.abs(n);
            if (Number.isInteger(abs) && abs < 10) continue;
            if (!matches(abs)) unverified.push({ section: s.label, value: n });
        }
    }
    return unverified;
}

// ---------------------------------------------------------------------------
// Plan check: the model often writes a weekly total and sessions that don't add up
// ---------------------------------------------------------------------------

const PLAN_TOLERANCE_H = 0.25; // sessions come in half hours: the sum must match
const HARD_RE = /\bZ[45]\b|interval|series|intens/i;
// "[2 salidas (largas) de] 1.5 h", "90 min"
const SESSION_RE = /(?:(\d+)\s*(?:x|×)?\s*(?:salidas?|sesi[oó]n(?:es)?|rodajes?|entrenamientos?)\s+(?:[^\s\d]+\s+){0,2}?de\s+)?(\d+(?:[.,]\d+)?)\s*(h|horas?|min(?:utos)?)\b/i;

/** Sessions of one week's text: [{ hours, hard }], one entry per session. */
function parseWeekSessions(text) {
    // Parentheticals repeat totals or limits ("(7.5 h)", "(máximo 2 sesiones intensas)")
    const body = text.replace(/\([^)]*\)/g, ' ');
    const sessions = [];
    for (const item of body.split(/[,;+]|\s(?:y|más)\s(?=\d)|\.\s/)) {
        const m = item.match(SESSION_RE);
        if (!m) continue;
        const count = m[1] ? parseInt(m[1], 10) : 1;
        const value = parseFloat(m[2].replace(',', '.'));
        const hours = m[3].toLowerCase().startsWith('min') ? value / 60 : value;
        for (let i = 0; i < count; i++) sessions.push({ hours, hard: HARD_RE.test(item) });
    }
    return sessions;
}

/**
 * Check the plan text against the computed targets (metrics.plan).
 * @returns {{ weeks: [{ week, target, sum, hard }], issues: string[] }}
 */
export function checkPlan(planText, plan) {
    const targets = [plan.week1Hours, plan.week2Hours];
    const parts = (planText || '').split(/semana\s*(\d)\b/i);
    const weeks = [];
    for (let i = 1; i < parts.length; i += 2) {
        const week = parseInt(parts[i], 10);
        if (week < 1 || week > 2 || weeks.some(w => w.week === week)) continue;
        const sessions = parseWeekSessions(parts[i + 1]);
        weeks.push({
            week,
            target: targets[week - 1],
            sum: r1(sessions.reduce((s, x) => s + x.hours, 0)),
            hard: sessions.filter(x => x.hard).length,
            count: sessions.length,
        });
    }
    const issues = [];
    if (weeks.length < 2) issues.push('el plan debe detallar la semana 1 y la semana 2 por separado');
    for (const w of weeks) {
        if (!w.count) issues.push(`la semana ${w.week} no indica la duración de cada sesión`);
        else if (Math.abs(w.sum - w.target) > PLAN_TOLERANCE_H) issues.push(`las sesiones de la semana ${w.week} suman ${w.sum} h, pero deben sumar ${w.target} h`);
        if (w.hard > plan.hardSessionsPerWeek) issues.push(`la semana ${w.week} tiene ${w.hard} sesiones intensas y el máximo es ${plan.hardSessionsPerWeek}`);
    }
    return { weeks, issues };
}

/** Follow-up message asking the model to fix only the plan. */
export function planCorrectionMessage(issues, plan, { json }) {
    return `El plan no cumple las pautas: ${issues.join('; ')}. `
        + `Reescribe solo el plan con exactamente estas sesiones. Semana 1 (${plan.week1Hours} h): ${describeSplit(plan.week1Split)}. Semana 2 (${plan.week2Hours} h): ${describeSplit(plan.week2Split)}. `
        + 'Escribe la duración de cada sesión en horas. '
        + (json ? 'Devuelve el mismo JSON con todas las claves; cambia solo "plan".' : 'Devuelve las 5 secciones; cambia solo la del plan.');
}

/** The rule-based plan as text: used when the model's plan still doesn't add up. */
export function rulePlanText(plan) {
    return `Semana 1 (${plan.week1Hours} h): ${describeSplit(plan.week1Split)}. Semana 2 (${plan.week2Hours} h): ${describeSplit(plan.week2Split)}.`;
}

/**
 * Ask Ollama for the analysis and, if the plan doesn't add up, ask once to fix it;
 * if it still doesn't, use the rule-based plan.
 * chat(messages) → raw text (JSON, as requested with RESPONSE_SCHEMA).
 * @returns {{ sections, raw, planIssues, planRetried, planFallback }}
 */
export async function analyzeWithPlanCheck(request, chat, { onRetry, onLeakRetry } = {}) {
    const parse = (raw) => { try { return JSON.parse(raw); } catch { return {}; } };
    const plan = request.metrics.plan;
    let raw = await chat(request.messages);
    let sections = parse(raw);
    let { issues } = checkPlan(sections.plan, plan);
    let planRetried = false;
    if (issues.length && sections.plan) {
        planRetried = true;
        onRetry?.(issues);
        const fixedRaw = await chat([
            ...request.messages,
            { role: 'assistant', content: raw },
            { role: 'user', content: planCorrectionMessage(issues, plan, { json: true }) },
        ]);
        const fixed = parse(fixedRaw);
        // Keep the diagnosis from the first answer; take the corrected plan only if it's better
        const fixedIssues = fixed.plan ? checkPlan(fixed.plan, plan).issues : issues;
        if (fixedIssues.length < issues.length || !fixedIssues.length) {
            sections = { ...sections, plan: fixed.plan };
            raw = JSON.stringify(sections);
            issues = fixedIssues;
        }
    }
    let planFallback = false;
    if (issues.length && sections.plan) {
        planFallback = true;
        sections = { ...sections, plan: rulePlanText(plan) };
        raw = JSON.stringify(sections);
        issues = [];
    }

    // Copied from the example or an invented goal: ask once more, then drop what still carries it
    const leaks = findExampleLeaks(sections, request.facts);
    const leakRetried = leaks.length > 0;
    if (leakRetried) {
        onLeakRetry?.(leaks);
        const has = (key, found) => found.some(l => sections[key]?.toLowerCase().includes(l.toLowerCase()));
        const keys = SECTIONS.map(s => s.key).filter(k => has(k, leaks));
        const fixed = parse(await chat([
            ...request.messages,
            { role: 'assistant', content: JSON.stringify(sections) },
            { role: 'user', content: leakCorrectionMessage(leaks, request.facts) },
        ]));
        sections = { ...sections };
        for (const k of keys) {
            const text = fixed[k];
            const ok = typeof text === 'string' && text.trim() && !findExampleLeaks({ [k]: text }, request.facts).length &&
                (k !== 'plan' || !checkPlan(text, plan).issues.length);
            if (ok) sections[k] = text;
            else {
                const left = findExampleLeaks({ [k]: sections[k] }, request.facts);
                sections[k] = k === 'plan' ? rulePlanText(plan) : dropSentences(sections[k], left) ?? sections[k];
            }
        }
        raw = JSON.stringify(sections);
    }
    return { sections, raw, planIssues: issues, planRetried, planFallback, leaks, leakRetried };
}

// ---------------------------------------------------------------------------
// Chat: follow-up questions about the analysis
// ---------------------------------------------------------------------------

const CHAT_SYSTEM = `Eres un entrenador de ciclismo experto que conversa con un deportista sobre su entrenamiento. Respondes en español neutro, tuteando, de forma directa y breve (máximo 6 frases o una lista corta), salvo que te pidan más detalle.

REGLAS:
- Basa tus respuestas en los DATOS DEL DEPORTISTA y en el ANÁLISIS que ya le diste. Usa sus números; no inventes datos que no estén ahí.
- Las decisiones calculadas (carga, recuperación de hoy, pautas del plan) son correctas: explícalas y no las contradigas. Si te piden cambiar el plan, respeta el volumen semanal y el máximo de sesiones intensas, salvo que el deportista cambie su disponibilidad.
- Si algo depende de un dato "no concluyente" o de DATOS PENDIENTES, dilo y explica qué dato falta y cómo conseguirlo, en vez de adivinar.
- Puedes explicar conceptos de entrenamiento (zonas, carga, deriva cardíaca, recuperación) con base científica, sin exagerar la certeza.
- No das diagnósticos médicos: ante dolor, mareos, molestias en el pecho u otros síntomas, recomienda consultar a un profesional de la salud.
- Si la pregunta no tiene que ver con ciclismo, entrenamiento o salud deportiva, dilo brevemente y vuelve al tema.`;

/** Max previous turns sent to the model, to stay within its context. */
const CHAT_HISTORY_TURNS = 12;

/**
 * Messages for a chat turn: the athlete's facts and the analysis already given,
 * then the conversation so far (history: [{ role: 'user' | 'assistant', content }]).
 */
export function buildChatMessages({ facts, sections, rawText = '', notes = [], planner = null }, history) {
    const reviews = planner?.reviews?.length
        ? `\n\nEVALUACIÓN DE LAS SESIONES HECHAS DEL PLAN (ya decidida por las reglas; si pregunta cómo le fue, explica esto sin contradecirlo):\n${planner.reviews.map(r => `- ${r}`).join('\n')}`
        : '';
    const analysis = Object.keys(sections || {}).length ? sectionsToMarkdown(sections) : rawText;
    // Warnings the app showed under the analysis, so the coach can clarify them if asked
    const warnings = notes.length ? `\n\nAVISOS QUE LA APP MOSTRÓ BAJO EL ANÁLISIS:\n${notes.map(n => `- ${n}`).join('\n')}` : '';
    // The day-by-day week the app's planner shows (possibly moved by the athlete)
    const week = planner
        ? `\n\nPLAN DE 7 DÍAS, DEL ${planner.label.toUpperCase()} (lo que el deportista ve en la pestaña "Plan de 7 días", con el estado de cada sesión entre corchetes; ` +
          `si pregunta qué hacer un día de esa semana, responde con esto y no lo cambies sin que lo pida):\n${planner.text}`
        : '';
    return [
        { role: 'system', content: CHAT_SYSTEM },
        { role: 'user', content: `DATOS DEL DEPORTISTA\n${facts}${week}${reviews}` },
        { role: 'assistant', content: `ANÁLISIS QUE YA TE DI\n${analysis || '(sin análisis)'}${warnings}` },
        ...history.slice(-CHAT_HISTORY_TURNS * 2),
    ];
}

const WEEKDAYS = 'lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo';
// "hoy (sábado)", "mañana, domingo 27 de diciembre", "ayer fue jueves"; not "por la mañana" nor "pasado mañana"
const DAY_REF_RE = new RegExp(
    `(?<!\\b(?:la|cada|pasado)\\s)\\b(hoy|mañana|ayer)(\\s*\\(|,\\s*|\\s+(?:(?:es|fue|será)\\s+)?)(${WEEKDAYS})(?![\\p{L}])(\\s+\\d{1,2}(?:\\s+de\\s+\\p{L}+)?)?`, 'giu');

/** Correct the weekday (and date) the model gives to today, tomorrow or yesterday. */
export function fixWeekdays(text, now) {
    return text.replace(DAY_REF_RE, (match, ref, link, day, date) => {
        const real = addDays(now, { hoy: 0, mañana: 1, ayer: -1 }[ref.toLowerCase()]);
        const name = format(real, 'EEEE', { locale: es });
        const newDate = !date ? '' : format(real, date.includes(' de ') ? " d 'de' MMMM" : ' d', { locale: es });
        return `${ref}${link}${day[0] === day[0].toUpperCase() ? name[0].toUpperCase() + name.slice(1) : name}${newDate}`;
    });
}

const INTERVALS_RE = /\d\s*(?:×|x|series|repeticiones|intervalos)(?![\p{L}])/iu;

/**
 * Last check of the answer against what the rules decided:
 * - the weekday of today, tomorrow and yesterday,
 * - when the athlete already rode today, the model sometimes still writes "hoy
 *   toca…" (copying the example): reword it as the next session,
 * - today's ride called yesterday's, when there was none yesterday,
 * - intervals given for an easy or long session (also copied): use the rules' text.
 */
export function applyTodayGuard(sections, metrics) {
    if (!sections || !metrics?.now) return sections;
    const out = Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, typeof v === 'string' ? fixWeekdays(v, metrics.now) : v]));
    const { today, recovery } = metrics;
    if (!out.recuperacion || !today) return out;
    if (today.kind !== 'intensa' && INTERVALS_RE.test(out.recuperacion)) {
        const text = today.text[0].toUpperCase() + today.text.slice(1);
        out.recuperacion = `${text}. Decisión de recuperación${today.done ? ' para el resto de hoy' : ''}: ${recovery.decision} (${recovery.detail}), porque ${recovery.reason}.`;
    }
    else if (today.done) {
        out.recuperacion = out.recuperacion
            .replace(/\bpuedes entrenar hoy\b/gi, 'Ya entrenaste hoy')
            .replace(/\bhoy toca\b/gi, 'La próxima sesión es')
            .replace(/\bhoy (haz|haces|harás)\b/gi, 'En la próxima sesión $1');
        const rodeYesterday = metrics.sorted?.some(r => differenceInCalendarDays(metrics.now, startOf(r)) === 1);
        if (!rodeYesterday) out.recuperacion = out.recuperacion.replace(/\b(sesión|salida|entrenamiento|ruta)((?:\s+(?:larga|exigente|intensa|dura|y))*) de ayer\b/gi, '$1$2 de hoy');
    }
    return out;
}

/** Starting questions shown before the first message. */
export function suggestedQuestions(metrics, requirements = []) {
    const qs = ['¿Qué hago hoy exactamente?'];
    if (metrics?.weekPlan?.lastReview) qs.push('¿Cómo me fue en mi última sesión del plan?');
    if (requirements.some(r => r.key === 'fcMax' && r.status !== 'ok')) qs.push('¿Cómo mido mi FC máxima de forma segura?');
    if (requirements.some(r => r.key === 'deriva' && r.status !== 'ok')) qs.push('¿Cómo hago la salida de prueba aeróbica?');
    qs.push('Explícame mi carga de entrenamiento');
    if (!metrics?.profile?.trainingDays) qs.push('Adapta el plan a 3 días por semana');
    return qs.slice(0, 4);
}
