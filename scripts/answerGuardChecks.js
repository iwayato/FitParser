// Checks of the last correction of the model's answer (applyTodayGuard), without a model.

const NOW = new Date('2026-12-25T23:00:00'); // a Friday
const DATES = [
    ['Ya entrenaste hoy (sábado); mañana (domingo) toca suave.', 'Ya entrenaste hoy (viernes); mañana (sábado) toca suave.'],
    ['Hoy es sábado 26 de diciembre y ayer fue viernes.', 'Hoy es viernes 25 de diciembre y ayer fue jueves.'],
    ['Mañana, domingo 27, descansa.', 'Mañana, sábado 26, descansa.'],
    ['Hoy (viernes) descansa; el domingo, salida larga.', 'Hoy (viernes) descansa; el domingo, salida larga.'],
    ['Sal por la mañana, domingo incluido; pasado mañana (domingo) toca larga.', 'Sal por la mañana, domingo incluido; pasado mañana (domingo) toca larga.'],
];

/** @returns {Array<{ name, fails: string[] }>} */
export function checkAnswerGuard({ applyTodayGuard, fixWeekdays }) {
    const recovery = { decision: 'suave', detail: 'Z1–Z2, máximo 60 min', reason: '3 días seguidos entrenando' };
    const guard = (kind, recuperacion) => applyTodayGuard({ recuperacion }, {
        now: NOW, recovery, today: { kind, done: true, text: 'ya entrenaste hoy; descansa el resto del día y mañana: sesión de 1 h' },
    }).recuperacion;
    const withSets = 'Mañana toca la sesión de 1 h: haz 4 series de 4 min.';
    const yesterday = 'Descansa por la sesión exigente de ayer.';
    return [
        {
            name: 'respuesta del modelo: la salida de hoy no es "de ayer"',
            fails: guard('intensa', yesterday) === 'Descansa por la sesión exigente de hoy.' ? [] : [guard('intensa', yesterday)],
        },
        {
            name: 'respuesta del modelo: corrige el día de hoy, mañana y ayer',
            fails: DATES.flatMap(([text, expected]) => (fixWeekdays(text, NOW) === expected ? [] : [`"${text}" → "${fixWeekdays(text, NOW)}"`])),
        },
        {
            name: 'respuesta del modelo: sin series en una sesión suave',
            fails: [
                ...(guard('suave', withSets).includes('series') ? ['dejó las series en una sesión suave'] : []),
                ...(guard('intensa', withSets) === withSets ? [] : ['cambió una sesión de intervalos correcta']),
            ],
        },
    ];
}
