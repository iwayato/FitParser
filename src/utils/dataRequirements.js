import {
    MIN_HR_COVERAGE,
    MIN_MEASURED_SHARE,
    MIN_RIDES_FOR_OBSERVED_MAX,
    MIN_STEADY_DECOUPLING_RIDES,
} from './trainingMetrics';

// What data each observation needs to be conclusive, decided by rules from the
// computed metrics. The coach shows this list and the model is told not to draw
// conclusions from anything still missing.
//
// Each requirement: { key, label, status, have, need, action, why, unlocks, missing?, cta? }
//   status: 'ok' | 'parcial' (usable with caveats) | 'falta' (not conclusive)
//   missing: how far a share-based requirement is from its threshold, as a sentence
//   why: the scientific reason the observation depends on this data

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pct = (x) => `${Math.round(x * 100)}%`;

/** "FC en 5 de 10 salidas de las últimas 4 semanas: 50%, necesitas 60%": the total is the rides made, not a target. */
function shareText(data, count, total, period, needed) {
    // Rounded down, so a share just below its threshold never reads as if it had reached it
    const current = Math.floor((count * 100) / total);
    const target = count / total < needed ? `, necesitas ${pct(needed)}` : '';
    return `${data} en ${count} de ${plural(total, 'salida', 'salidas')} de ${period}: ${current}%${target}`;
}

/** Consecutive new rides with data until `count` of `total` reaches `share` (each one also adds to the total). */
function ridesToReach(count, total, share) {
    let n = 0;
    while ((count + n) / (total + n) < share) n++;
    return n;
}
const missingRides = (n, data) => `${n === 1 ? 'Te falta 1 salida' : `Te faltan unas ${n} salidas seguidas`} con ${data}`;

function maxHrRequirement(m) {
    const base = {
        key: 'fcMax',
        label: 'FC máxima',
        need: 'tu FC máxima medida en una prueba, la configurada en tu dispositivo o la más alta de al menos 10 salidas con FC',
        unlocks: 'tus zonas de FC, la intensidad de cada salida ni qué sesiones fueron exigentes',
        why: 'Las zonas se definen como % de la FC máxima. Las fórmulas por edad (como 220 − edad) se equivocan en ±10–12 lpm, y la máxima de pocas salidas suele quedar por debajo de la real, lo que mueve todas las zonas hacia arriba.',
        action: 'Agrégala en tu perfil si la mediste (por ejemplo, la más alta al final de una subida de 3–4 min a fondo tras calentar bien; hazla solo si estás sano y acostumbrado a esfuerzos intensos), o vuelve a subir tus FIT de Garmin para leer la que tiene configurada tu dispositivo.',
        cta: 'hrMax',
    };
    const hrMax = m.opts.hrMax;
    if (!hrMax) return { ...base, status: 'falta', have: 'ninguna salida tiene FC' };
    if (m.hrMaxSource === 'perfil' || m.hrMaxSource === 'dispositivo') return { ...base, status: 'ok', have: `${hrMax} lpm (${m.hrMaxSource})` };
    if (m.hrMaxEstimate?.beatsDevice) {
        return { ...base, status: 'ok', have: `${hrMax} lpm, registrada en una salida; supera los ${m.deviceMaxHr} de tu dispositivo` };
    }
    if (m.hrRideCount >= MIN_RIDES_FOR_OBSERVED_MAX) {
        return { ...base, status: 'ok', have: `${hrMax} lpm, la más alta en ${m.hrRideCount} salidas` };
    }
    return { ...base, status: 'parcial', have: `${hrMax} lpm, registrada en solo ${plural(m.hrRideCount, 'salida', 'salidas')}` };
}

function hrCoverageRequirement(m) {
    const total = m.last28.length;
    const withHr = m.zones?.coverage.withHr ?? m.last28.filter(r => r.summary.avgHeartRate > 0).length;
    const share = total ? withHr / total : 0;
    const ok = total > 0 && share >= MIN_HR_COVERAGE;
    return {
        key: 'fcCobertura',
        label: 'FC en tus salidas',
        need: `FC en al menos el ${pct(MIN_HR_COVERAGE)} de las salidas de las últimas 4 semanas`,
        unlocks: 'cómo repartes la intensidad (suave, media, alta)',
        why: 'La distribución de intensidad (modelos polarizado o piramidal) se mide con el tiempo en cada zona. Si muchas salidas no tienen FC, el reparto solo refleja las que sí la tienen y queda sesgado.',
        action: 'Usa el sensor de FC en todas las salidas. Una banda de pecho es más precisa que el sensor óptico de muñeca, sobre todo en esfuerzos variables.',
        status: ok ? 'ok' : withHr ? 'parcial' : 'falta',
        have: total
            ? shareText('FC', withHr, total, 'las últimas 4 semanas', MIN_HR_COVERAGE)
            : 'sin salidas en las últimas 4 semanas',
        missing: total && !ok ? `${missingRides(ridesToReach(withHr, total, MIN_HR_COVERAGE), 'FC')}.` : null,
    };
}

function loadRequirement(m) {
    const ok = m.loadMode === 'intensidad';
    const total = m.recentCount;
    const withSignal = m.recentWithSignal;
    // Rides with HR or power that can't be read as intensity yet: HR without a
    // reliable max or, when that isn't the problem, power without FTP
    const unread = withSignal - Math.round(m.measuredShare * total);
    const needsFtp = unread > 0 && (m.hrMaxReliable || !m.hrRideCount);
    const reference = needsFtp ? 'tu FTP' : 'una FC máxima confiable';
    let missing = null;
    if (total && !ok) {
        const rides = ridesToReach(withSignal, total, MIN_MEASURED_SHARE);
        if (!rides) missing = `Ya tienes suficientes salidas con datos; te falta ${reference} para interpretarlas.`;
        else missing = `${missingRides(rides, 'FC o potencia')}${unread ? `, además de ${reference}` : ''}.`;
    }
    return {
        key: 'cargaIntensidad',
        label: 'Intensidad para la carga',
        need: `FC (con FC máxima confiable) o potencia en al menos el ${pct(MIN_MEASURED_SHARE)} de las salidas de las últimas 8 semanas`,
        unlocks: 'tu carga según el esfuerzo (hoy solo cuenta la duración)',
        why: 'Los modelos de carga (TRIMP de Edwards, que usa el coach, o TSS de Coggan) multiplican la duración por la intensidad. Sin intensidad en casi todas las salidas, una hora suave y una hora dura cuentan igual.',
        action: needsFtp ? 'Agrega tu FTP en tu perfil y registra FC o potencia en todas las salidas.'
            : m.hrMaxReliable ? 'Registra FC o potencia en todas las salidas.'
            : 'Primero completa tu FC máxima; después registra FC o potencia en todas las salidas.',
        status: ok ? 'ok' : withSignal ? 'parcial' : 'falta',
        have: total
            ? shareText('FC o potencia', withSignal, total, 'las últimas 8 semanas', MIN_MEASURED_SHARE)
            : 'sin salidas en las últimas 8 semanas',
        missing,
    };
}

function historyRequirement(m) {
    const hasLoadBase = m.load.ratio !== null;
    const hasTrend = m.volumeTrend !== null;
    return {
        key: 'historial',
        label: 'Historial',
        need: 'al menos 4 semanas para comparar la carga y 8 semanas para ver tendencias',
        unlocks: 'si tu carga reciente es alta o baja para ti ni hacia dónde va tu volumen',
        why: 'La carga de los últimos 7 días solo se puede juzgar contra tu promedio de 4 semanas (relación aguda:crónica), y una tendencia necesita comparar dos bloques de 4 semanas.',
        action: 'Sigue subiendo todas tus salidas, incluso las cortas o suaves.',
        status: hasLoadBase && hasTrend && !m.shortHistory ? 'ok' : hasLoadBase ? 'parcial' : 'falta',
        have: `${plural(m.sessionCount, 'salida', 'salidas')} en ${plural(m.historyDays, 'día', 'días')}`,
    };
}

function decouplingRequirement(m) {
    const d = m.decouplingStats;
    const base = {
        key: 'deriva',
        label: 'Salida de prueba aeróbica',
        need: `${MIN_STEADY_DECOUPLING_RIDES} salidas de 1–4 h a ritmo suave y constante en las últimas 4 semanas, con FC y altímetro o potenciómetro`,
        unlocks: 'el estado de tu base aeróbica (deriva cardíaca)',
        why: 'La deriva cardíaca (desacople Pw:FC, Friel) mide cuánto cae tu rendimiento por latido entre la primera y la segunda mitad. Solo refleja la base aeróbica si el esfuerzo es suave y estable: en salidas muy largas, intensas o con calor también sube por fatiga, deshidratación o glucógeno bajo.',
        action: 'Haz una salida de 1,5–2 h a ritmo constante y suave (que puedas conversar), en terreno plano o regular, con sensor de FC y un dispositivo con altímetro o potenciómetro. Evita el calor fuerte y no la hagas cansado.',
    };
    if (d.steadyCount >= MIN_STEADY_DECOUPLING_RIDES) {
        return { ...base, status: 'ok', have: `${d.steadyCount} salidas constantes medidas` };
    }
    if (d.steadyCount === 1) {
        return { ...base, status: 'parcial', have: '1 salida constante medida; repítela para confirmar' };
    }
    let have;
    if (d.demandingCount) have = `solo medida en ${plural(d.demandingCount, 'salida larga o exigente', 'salidas largas o exigentes')}`;
    else if (!d.longRides) have = 'ninguna salida de más de 1 h en las últimas 4 semanas';
    else have = `${plural(d.longRides, 'salida', 'salidas')} de más de 1 h, pero sin FC o sin altimetría para medirla`;
    return { ...base, status: 'falta', have };
}

// Power only matters when there is measured power to interpret
function ftpRequirement(m) {
    const withPower = m.last28.filter(r => r.summary.avgPower > 0).length;
    if (!withPower || m.ftp) return null;
    return {
        key: 'ftp',
        label: 'FTP',
        need: 'tu potencia umbral, medida en una prueba',
        unlocks: 'tu intensidad y carga por potencia, más precisas que con FC',
        why: 'La potencia relativa al FTP mide el esfuerzo sin el retraso ni la deriva de la FC (Coggan). Sin FTP, los vatios no se pueden convertir en intensidad.',
        action: 'Haz una prueba de 20 min a fondo tras calentar (FTP ≈ 95% de la potencia media) y agrégala en tu perfil.',
        status: m.ftpEstimate?.measured ? 'parcial' : 'falta',
        have: m.ftpEstimate?.measured
            ? `~${m.ftpEstimate.value} W, estimado con ${plural(m.ftpEstimate.rides, 'salida', 'salidas')} con potencia y sin un esfuerzo a fondo confirmado`
            : `${plural(withPower, 'salida', 'salidas')} con potencia, sin FTP`,
    };
}

/** Data requirements for conclusive observations: pending first, root causes (max HR) before what depends on them. */
export function dataRequirements(m) {
    return [
        maxHrRequirement(m),
        hrCoverageRequirement(m),
        loadRequirement(m),
        historyRequirement(m),
        decouplingRequirement(m),
        ftpRequirement(m),
    ]
        .filter(Boolean)
        .sort((a, b) => (a.status === 'ok') - (b.status === 'ok'));
}
