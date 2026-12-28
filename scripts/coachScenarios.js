// Synthetic training histories for evaluating the AI coach.
// Each scenario builds routes relative to a fixed "now" and states what the
// rule-based metrics must conclude. Routes include points so HR zones and
// decoupling are exercised too.

export const NOW = new Date('2026-03-12T19:00:00'); // a Thursday evening
const DAY = 86400000;
const HR_MAX = 185;

/**
 * Build one ride.
 * @param {number} daysAgo - start, in days before NOW (fractional ok)
 * @param {number} minutes - moving time
 * @param {number} hrPct - average HR as fraction of HR_MAX
 * @param {Object} o - {
 *   drift: HR rise over the ride as fraction (0.06 = +6%), speed, te,
 *   climb: meters climbed in the second half, which also slows it down (hilly ride),
 *   noSensors: like a bike computer without HR or altimetry (no HR, constant altitude, ascent 0),
 *   intervals: { reps, minutes, hrPct } work reps after a 15-min warm-up, with equal easy recoveries at `hrPct`
 * }
 */
export function ride(daysAgo, minutes, hrPct, o = {}) {
    const { drift = 0.02, speed = 26, te, climb = 0, noSensors = false, intervals } = o;
    const start = new Date(NOW.getTime() - daysAgo * DAY);
    const step = 15; // seconds between points
    const n = Math.floor((minutes * 60) / step);
    const avgHr = hrPct * HR_MAX;
    // HR target of the point at `sec`: the work reps' HR during intervals, else the ride's
    const repHr = (sec) => {
        if (!intervals) return null;
        const t = sec - 15 * 60;
        const cycle = intervals.minutes * 120;
        return t >= 0 && t < intervals.reps * cycle && t % cycle < intervals.minutes * 60 ? intervals.hrPct * HR_MAX : null;
    };
    const points = [];
    let distance = 0;
    for (let i = 0; i < n; i++) {
        const f = i / n;
        const secondHalf = f >= 0.5;
        // Climbing in the second half: altitude rises linearly and speed drops
        const v = (speed + Math.sin(i / 11) * 2) * (secondHalf && climb ? 0.85 : 1);
        distance += (v * step) / 3600;
        const point = {
            lat: 40 + i * 1e-4,
            lng: -3 - i * 1e-4,
            timestamp: new Date(start.getTime() + i * step * 1000).toISOString(),
            speed: v,
            distance,
            // Flat (±2 m) unless climbing; constant without altimetry
            altitude: noSensors ? 0.05 : 600 + Math.sin(i / 50) * 2 + (secondHalf ? climb * (f - 0.5) * 2 : 0),
        };
        // HR centred on avgHr, rising linearly by `drift` across the ride
        if (!noSensors) point.heartRate = Math.round((repHr(i * step) ?? avgHr * (1 - drift / 2 + drift * f)) + Math.sin(i / 7) * 3);
        points.push(point);
    }
    const km = Math.round(distance * 10) / 10;
    return {
        summary: {
            sport: 'cycling',
            startTime: start.toISOString(),
            totalDistance: km,
            totalMovingTime: minutes * 60,
            totalTime: minutes * 60 + 300,
            avgSpeed: Math.round((km / minutes) * 60 * 10) / 10,
            totalAscent: noSensors ? 0 : Math.round(km * 2 + climb),
            ...(!noSensors && {
                avgHeartRate: Math.round(points.reduce((sum, p) => sum + p.heartRate, 0) / points.length),
                maxHeartRate: Math.round(Math.min(HR_MAX, Math.max(...points.map(p => p.heartRate)))),
            }),
            ...(te && { aerobicTrainingEffect: te }),
        },
        points,
    };
}

/** Regular rides: `perWeek` rides of `minutes`, from `fromDay` to `toDay` days ago. */
function regular(fromDay, toDay, perWeek, minutes, hrPct, o) {
    const out = [];
    const gap = 7 / perWeek;
    for (let d = toDay + 0.5; d <= fromDay; d += gap) out.push(ride(d, minutes, hrPct, o));
    return out;
}

export const SCENARIOS = [
    {
        id: 'sobrecarga',
        description: 'Base estable de ~5 h/semana y última semana con el doble; salida dura ayer',
        routes: [
            ...regular(56, 8, 3, 100, 0.72),
            ride(6, 180, 0.8), ride(4.2, 150, 0.82), ride(3, 200, 0.78), ride(1, 210, 0.84, { te: 4.5 }),
        ],
        expect: { loadStatus: 'muy alta', recovery: 'descanso o muy suave' },
    },
    {
        id: 'desentrenamiento',
        description: 'Base de ~6 h/semana y últimas 2 semanas casi sin entrenar; salida suave hace 3 días',
        routes: [
            ...regular(56, 15, 3, 120, 0.72),
            ride(9, 60, 0.7), ride(3, 60, 0.68),
        ],
        expect: { loadStatus: 'baja', recovery: 'entrenar' },
    },
    {
        id: 'retorno',
        description: '6 semanas regulares, 3 semanas de pausa y una salida suave hace 2 días',
        routes: [
            ...regular(63, 23, 3, 100, 0.72),
            ride(2, 75, 0.68),
        ],
        expect: { loadStatus: 'retorno', recovery: 'entrenar' },
    },
    {
        id: 'una-salida',
        description: 'Una sola salida larga y dura registrada (como tu archivo real)',
        routes: [ride(1.5, 420, 0.84, { te: 5, speed: 24.5 })],
        expect: { shortHistory: true, recovery: 'suave', pending: ['historial', 'deriva'] },
        profile: {}, // no max HR: uses the highest recorded, like a fresh install
    },
    {
        id: 'normal-z3',
        description: 'Semana normal y constante, casi todo en Z3 (70–80 %, bajo el primer umbral) y con deriva alta: no es "zona media"',
        routes: [
            ...regular(56, 1.5, 3, 110, 0.76, { drift: 0.14 }),
        ],
        expect: {
            loadStatus: 'óptima', recovery: 'entrenar', zonesMidAtMost: 24, decouplingAbove: 5, notPending: ['fcMax', 'fcCobertura', 'cargaIntensidad', 'historial', 'deriva'],
            factsExclude: ['zona de umbral (Z4, 80–90 %'],
        },
        profile: { goal: 'Gran fondo de 160 km', goalDate: '2026-05-10', weeklyHours: 7, trainingDays: 'mar, jue, sáb, dom', maxHeartRate: HR_MAX },
    },
    {
        id: 'fc-parcial',
        description: 'Historial con una bici sin FC ni altimetría y solo las 3 últimas salidas con sensores; la última, larga, dura y con subidas, hace ~2.8 días (como tus datos reales)',
        routes: [
            ...regular(56, 6, 4, 120, 0.7, { noSensors: true, speed: 25 }),
            ride(5, 45, 0.78, { te: 3.1, speed: 23 }), ride(4.9, 36, 0.85, { te: 3.6, speed: 27 }),
            ride(2.8, 440, 0.81, { te: 5, speed: 26, climb: 700 }),
        ],
        expect: {
            recovery: 'suave', loadMode: 'duración', hrMaxReliable: false, zonesReliable: false, lastDecouplingSource: 'potencia estimada',
            factsExclude: ['0 m desnivel', '% máx', 'Z4 ', 'Deriva cardíaca media'],
            pending: ['fcMax', 'fcCobertura', 'cargaIntensidad', 'deriva'], notPending: ['historial'],
        },
        profile: {}, // no max HR in the profile: uses the highest recorded
    },
    {
        id: 'montaña',
        description: 'Base regular con FC; última salida larga con la subida concentrada en la segunda mitad: la deriva se mide con potencia estimada, no con velocidad',
        routes: [
            ...regular(56, 6, 3, 100, 0.7),
            ride(3.5, 240, 0.72, { climb: 900 }),
        ],
        expect: { lastDecouplingSource: 'potencia estimada' },
    },
    {
        id: 'montaña-sin-altimetro',
        description: 'Misma salida con subida, pero el dispositivo no registró altitud: la deriva no se puede medir',
        routes: [
            ...regular(56, 6, 3, 100, 0.7),
            (() => {
                const r = ride(3.5, 240, 0.72, { climb: 900 });
                r.points.forEach(p => { p.altitude = 0.05; });
                r.summary.totalAscent = 0;
                return r;
            })(),
        ],
        expect: { lastDecouplingNull: true },
    },
    {
        id: 'fc-dispositivo',
        description: 'Como fc-parcial, pero los archivos traen la FC máxima configurada en el dispositivo',
        routes: [
            ...regular(56, 6, 4, 120, 0.7, { noSensors: true, speed: 25 }),
            ...[ride(5, 45, 0.78, { te: 3.1, speed: 23 }), ride(4.9, 36, 0.85, { te: 3.6, speed: 27 }), ride(2.8, 440, 0.81, { te: 5, speed: 26, climb: 700 })]
                .map(r => ({ ...r, summary: { ...r.summary, deviceMaxHeartRate: 192 } })),
        ],
        expect: { hrMax: 192, hrMaxSource: 'dispositivo', hrMaxReliable: true, zonesReliable: false, notPending: ['fcMax'], pending: ['fcCobertura'] },
        profile: {},
    },
    {
        id: 'fc-supera-dispositivo',
        description: 'El dispositivo tiene configurada una FC máxima menor que la alcanzada en una salida, y un FTP de fábrica sin potenciómetro',
        routes: [...regular(56, 6, 3, 100, 0.7), ride(3, 60, 0.7, { climb: 300, intervals: { reps: 1, minutes: 20, hrPct: 0.96 } })]
            .map(r => ({ ...r, summary: { ...r.summary, deviceMaxHeartRate: 175, deviceFtp: 200 } })),
        expect: { hrMaxAbove: 175, hrMaxSource: 'estimada con tus salidas', hrMaxReliable: true, notPending: ['fcMax'], ftp: null, ftpEstimated: true, factsExclude: ['FTP: 200 W'] },
        profile: {},
    },
    {
        id: 'fc-pico-falso',
        description: 'Una lectura aislada de 220 lpm es ruido del sensor: no cambia la FC máxima',
        routes: (() => {
            const routes = regular(56, 1, 3, 90, 0.7);
            routes[0].points[100].heartRate = 220;
            routes[0].summary.maxHeartRate = 220;
            return routes;
        })(),
        expect: { hrMaxBelow: 150 },
        profile: {},
    },
    {
        id: 'ftp-potenciometro',
        description: 'Salidas con potenciómetro a 150 W y una con 20 min a 250 W cerca del umbral: FTP ≈ 95 % de 250',
        routes: [...regular(56, 6, 3, 90, 0.7), ride(3, 60, 0.7, { intervals: { reps: 1, minutes: 20, hrPct: 0.92 } })].map((r, i, all) => {
            const hard = i === all.length - 1;
            const points = r.points.map((p, k) => ({ ...p, power: hard && k * 15 >= 900 && k * 15 < 2100 ? 250 : 150 }));
            return { points, summary: { ...r.summary, avgPower: hard ? 183 : 150 } };
        }),
        expect: { ftp: 237 },
    },
    {
        id: 'umbral',
        description: 'Semana normal, pero casi todo al 84 % de la FC máx (entre umbrales): sí es "zona de umbral"',
        routes: [
            ...regular(56, 1.5, 3, 90, 0.84, { drift: 0.03 }),
        ],
        expect: { zonesMidAtLeast: 25, intensityNoteIncludes: 'umbral' },
    },
    {
        id: 'intervalos',
        description: 'Base suave regular y, hace 12 h, 1 h de intervalos (4 × 4 min al 92 %) con FC media baja (~74 %) y sin Training Effect',
        routes: [
            ...regular(56, 1, 3, 60, 0.66),
            ride(0.5, 60, 0.66, { intervals: { reps: 4, minutes: 4, hrPct: 0.92 } }),
        ],
        expect: { lastHard: true, recovery: 'descanso', lastLoadVsEasyAtLeast: 1.25, todayKind: 'suave', todayExcludes: 'mañana descansa' },
    },
    {
        id: 'dias-rango',
        description: 'Perfil con días de entrenamiento escritos como rango ("lun a vie"): el plan usa 5 sesiones',
        routes: [
            ...regular(56, 1, 5, 75, 0.68),
        ],
        expect: { sessions: 5 },
        profile: { maxHeartRate: HR_MAX, trainingDays: 'lun a vie' },
    },
    {
        id: 'carga-elevada',
        description: 'Base de 5 h/semana, última semana ~45% más (7.25 h) y una salida exigente (no larga) hace ~2.5 días',
        routes: [
            ...regular(56, 8, 3, 100, 0.72),
            ride(6, 150, 0.76), ride(4.2, 120, 0.75), ride(2.6, 165, 0.82, { te: 4.2 }),
        ],
        expect: { loadStatus: 'elevada', recovery: 'suave', maxHardSessions: 1, noVolumeIncrease: true },
    },
];

/** Default profile: the true max HR (synthetic rides never reach it). */
export const DEFAULT_PROFILE = { maxHeartRate: HR_MAX };

/** Check the rule-based metrics against a scenario's expectations. Returns failures. */
export function checkMetrics(m, expect, facts = '', requirements = []) {
    const fails = [];
    if (expect.loadStatus && m.load.status !== expect.loadStatus) fails.push(`carga: esperaba "${expect.loadStatus}", obtuvo "${m.load.status}" (ratio ${m.load.ratio})`);
    if (expect.recovery && m.recovery.decision !== expect.recovery) fails.push(`recuperación: esperaba "${expect.recovery}", obtuvo "${m.recovery.decision}"`);
    if (expect.shortHistory !== undefined && m.shortHistory !== expect.shortHistory) fails.push(`historial corto: esperaba ${expect.shortHistory}`);
    if (expect.zonesMidAtLeast && !(m.zones?.mid >= expect.zonesMidAtLeast)) fails.push(`zona media: esperaba ≥${expect.zonesMidAtLeast}%, obtuvo ${m.zones?.mid}`);
    if (expect.zonesMidAtMost !== undefined && !(m.zones?.mid <= expect.zonesMidAtMost)) fails.push(`zona de umbral: esperaba ≤${expect.zonesMidAtMost}%, obtuvo ${m.zones?.mid}`);
    if (expect.intensityNoteIncludes && !m.plan.intensityNote.includes(expect.intensityNoteIncludes)) fails.push(`nota de intensidad: esperaba "${expect.intensityNoteIncludes}", obtuvo "${m.plan.intensityNote}"`);
    if (expect.lastHard !== undefined && m.last.hard !== expect.lastHard) fails.push(`última sesión exigente: esperaba ${expect.lastHard}, obtuvo ${m.last.hard}`);
    if (expect.sessions && m.plan.week1Split.length !== expect.sessions) fails.push(`sesiones por semana: esperaba ${expect.sessions}, obtuvo ${m.plan.week1Split.length}`);
    if (expect.lastLoadVsEasyAtLeast) {
        // Load per minute of the last session vs an easy week (week 2 back: only easy rides)
        const perMin = m.last.load / (m.last.route.summary.totalMovingTime / 60);
        const easy = m.weeks[1].load / (m.weeks[1].hours * 60);
        const ratio = Math.round((perMin / easy) * 100) / 100;
        if (!(ratio >= expect.lastLoadVsEasyAtLeast)) fails.push(`carga por minuto de la sesión intensa: esperaba ≥${expect.lastLoadVsEasyAtLeast}× la de una semana suave, obtuvo ${ratio}×`);
    }
    if (expect.todayKind && m.today.kind !== expect.todayKind) fails.push(`sesión de hoy/mañana: esperaba "${expect.todayKind}", obtuvo "${m.today.kind}" (${m.today.text})`);
    if (expect.todayExcludes && m.today.text.includes(expect.todayExcludes)) fails.push(`sesión de hoy/mañana: no debería decir "${expect.todayExcludes}" (${m.today.text})`);
    if (expect.decouplingAbove && !(m.decouplingStats.steadyAvg > expect.decouplingAbove)) fails.push(`deriva: esperaba >${expect.decouplingAbove}%, obtuvo ${m.decouplingStats.steadyAvg}`);
    const reqs = Object.fromEntries(requirements.map(r => [r.key, r.status]));
    for (const key of expect.pending || []) {
        if (reqs[key] === 'ok' || !reqs[key]) fails.push(`datos pendientes: esperaba "${key}" pendiente, obtuvo ${reqs[key] ?? 'ausente'}`);
    }
    for (const key of expect.notPending || []) {
        if (reqs[key] !== 'ok') fails.push(`datos pendientes: esperaba "${key}" completo, obtuvo ${reqs[key]}`);
    }
    if (expect.lastDecouplingSource && m.last.decoupling?.source !== expect.lastDecouplingSource) fails.push(`fuente de la deriva: esperaba "${expect.lastDecouplingSource}", obtuvo "${m.last.decoupling?.source ?? 'sin calcular'}"`);
    if (expect.hrMax && m.opts.hrMax !== expect.hrMax) fails.push(`FC máxima: esperaba ${expect.hrMax}, obtuvo ${m.opts.hrMax}`);
    if (expect.hrMaxAbove && !(m.opts.hrMax > expect.hrMaxAbove)) fails.push(`FC máxima: esperaba >${expect.hrMaxAbove}, obtuvo ${m.opts.hrMax}`);
    if (expect.hrMaxBelow && !(m.opts.hrMax < expect.hrMaxBelow)) fails.push(`FC máxima: esperaba <${expect.hrMaxBelow}, obtuvo ${m.opts.hrMax}`);
    if (expect.ftp !== undefined && (expect.ftp === null ? m.ftp !== null : Math.abs(m.ftp - expect.ftp) > 3)) fails.push(`FTP: esperaba ${expect.ftp}, obtuvo ${m.ftp}`);
    if (expect.ftpEstimated && !(m.ftpEstimate?.value > 0)) fails.push('FTP estimado: esperaba un valor');
    if (expect.hrMaxSource && m.hrMaxSource !== expect.hrMaxSource) fails.push(`origen de la FC máxima: esperaba "${expect.hrMaxSource}", obtuvo "${m.hrMaxSource}"`);
    if (expect.lastDecouplingNull && m.last.decoupling) fails.push(`deriva de la última salida: esperaba sin calcular, obtuvo ${m.last.decoupling.pct}%`);
    if (expect.loadMode && m.loadMode !== expect.loadMode) fails.push(`cálculo de carga: esperaba "${expect.loadMode}", obtuvo "${m.loadMode}"`);
    if (expect.hrMaxReliable !== undefined && m.hrMaxReliable !== expect.hrMaxReliable) fails.push(`FC máxima fiable: esperaba ${expect.hrMaxReliable}`);
    if (expect.zonesReliable !== undefined && Boolean(m.zones?.reliable) !== expect.zonesReliable) fails.push(`zonas concluyentes: esperaba ${expect.zonesReliable}`);
    if (expect.maxHardSessions !== undefined && m.plan.hardSessionsPerWeek > expect.maxHardSessions) fails.push(`plan: esperaba ≤${expect.maxHardSessions} sesiones intensas, obtuvo ${m.plan.hardSessionsPerWeek}`);
    if (expect.noVolumeIncrease && m.plan.week1Hours > m.weeks[0].hours) fails.push(`plan: semana 1 (${m.plan.week1Hours} h) sube sobre la última semana (${m.weeks[0].hours} h) con carga elevada`);
    for (const text of expect.factsExclude || []) {
        if (facts.includes(text)) fails.push(`los datos para el modelo contienen "${text}"`);
    }
    return fails;
}
