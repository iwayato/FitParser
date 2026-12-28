// Checks of the model's comment on a planned session. Without a model: made-up
// answers with one mistake each, which must be caught. With one (--llm): real
// answers, several times per case. Run by coach-eval.mjs.
import { ride, NOW } from './coachScenarios.js';

const PROFILE = { maxHeartRate: 185, trainingDays: 'mar, jue, sáb, dom', weeklyHours: 6 };
const INTERVALS = { reps: 4, minutes: 4, hrPct: 0.92 };
const PLAN = {
    start: '2026-03-09', links: {}, dismissed: [], profile: '', hours: 5,
    week: [{ id: 's', kind: 'suave', hours: 1 }, { id: 'i', kind: 'intensa', hours: 1 }, null, { id: 'l', kind: 'larga', hours: 2 }, null, { id: 'e', kind: 'suave', hours: 1 }, null],
};
const base = Array.from({ length: 6 }, (_, w) => [ride(w * 7 + 5, 120, 0.68), ride(w * 7 + 7, 60, 0.66), ride(w * 7 + 9, 75, 0.67)]).flat();
const on = (day, minutes, hr, o) => ride(3 - day + 0.2, minutes, hr, o);

const CASES = [
    { name: 'suave bien hecha', day: 0, ride: on(0, 60, 0.64) },
    { name: 'suave en Z3', day: 0, ride: on(0, 60, 0.75) },
    { name: 'suave corta', day: 0, ride: on(0, 35, 0.64) },
    { name: 'suave sin FC', day: 0, ride: on(0, 60, 0.64, { noSensors: true }) },
    { name: 'intervalos bien', day: 1, ride: on(1, 60, 0.66, { intervals: INTERVALS }) },
    { name: 'intervalos hechos suaves', day: 1, ride: on(1, 60, 0.66) },
    { name: 'larga con subida y deriva', day: 3, ride: on(3, 125, 0.68, { drift: 0.16, climb: 400 }) },
];

function requestFor({ day, ride: r }, { buildCoachRequest, weekProgress, buildSessionRequest }) {
    const { ruleMetrics } = buildCoachRequest([...base, r], { profile: PROFILE, now: NOW });
    return buildSessionRequest(weekProgress(PLAN, ruleMetrics), day, ruleMetrics);
}

export async function checkSessionComment(mods) {
    const { checkComment, commentSession } = mods;
    const req = requestFor(CASES[1], mods); // easy ride done in Z3: time ok (H1), intensity not (H2)
    const good = {
        comentario: { texto: 'Hiciste el tiempo previsto, pero a un ritmo más alto del que tocaba.', hechos: ['H1', 'H2'] },
        bien: [{ texto: 'Completaste la hora de rodaje.', hechos: ['H1'] }],
        mejorar: [{ texto: 'Baja el ritmo para quedarte en Z1–Z2 la mayor parte del tiempo.', hechos: ['H2'] }],
    };
    const wrong = {
        'número inventado': { mejorar: [{ texto: 'Tu pulso medio fue de 171 lpm.', hechos: ['H2'] }] },
        'número real con otra unidad': { bien: [{ texto: 'Mantuviste 1 km/h constante.', hechos: ['H1'] }] },
        'hecho inexistente': { bien: [{ texto: 'Buen trabajo.', hechos: ['H99'] }] },
        'sin hechos': { bien: [{ texto: 'Buen trabajo.', hechos: [] }] },
        'elogia lo que falló': { bien: [{ texto: 'Controlaste muy bien la intensidad.', hechos: ['H2'] }] },
        'critica lo que salió bien': { mejorar: [{ texto: 'Te faltó tiempo.', hechos: ['H1'] }] },
        'aconseja lo contrario': { mejorar: [{ texto: 'Aumenta la intensidad en la próxima sesión.', hechos: ['H2'] }] },
        'aconseja un ritmo más exigente': { mejorar: [{ texto: 'Intenta mantener un ritmo más exigente.', hechos: ['H2'] }] },
        'dice que fue ligera y fue fuerte': { comentario: { texto: 'Hiciste el tiempo, pero la sesión fue muy ligera.', hechos: ['H1', 'H2'] } },
        'critica el tiempo en la zona correcta': { mejorar: [{ texto: 'Baja el ritmo, ya que pasaste más tiempo en Z2 de lo previsto.', hechos: ['H2'] }] },
        'habla de algo que no se midió': { bien: [{ texto: 'Mantuviste bien la cadencia.', hechos: ['H1'] }] },
        'consejo sin base': { mejorar: [{ texto: 'Bebe más agua en la próxima salida.', hechos: ['H4'] }] },
        'contradice el veredicto': { comentario: { texto: 'Cumpliste la meta de la sesión.', hechos: ['H1'] } },
        'otro idioma': { bien: [{ texto: 'Completaste el tiempo 很好.', hechos: ['H1'] }] },
        'no propone mejoras': { mejorar: [] },
    };
    const out = [];
    const check = async (name, fn) => {
        const fails = [];
        await fn((ok, msg) => { if (!ok) fails.push(msg); });
        out.push({ name: `comentario de la sesión: ${name}`, fails });
    };
    await check('acepta una respuesta correcta', (expect) => {
        const { issues } = checkComment(good, req);
        expect(!issues.length, issues.join(' | '));
        const minutes = checkComment({ ...good, bien: [{ texto: 'Completaste los 60 minutos.', hechos: ['H1'] }] }, req).issues;
        expect(!minutes.length, `60 min = 1 h: ${minutes.join(' | ')}`);
    });
    for (const [name, bad] of Object.entries(wrong)) {
        await check(`detecta: ${name}`, (expect) => expect(checkComment({ ...good, ...bad }, req).issues.length >= 1, `problemas: ${checkComment({ ...good, ...bad }, req).issues.join(' | ') || 'ninguno'}`));
    }
    await check('reintenta una vez y quita lo que sigue mal', async (expect) => {
        let calls = 0;
        const res = await commentSession(req, async () => { calls++; return JSON.stringify({ ...good, bien: [...good.bien, ...wrong['número inventado'].mejorar] }); });
        expect(calls === 2 && res.comment.bien.length === 1, `${calls} llamadas, ${res.comment?.bien.length} puntos`);
        const none = await commentSession(req, async () => 'no es JSON');
        expect(none.comment === null, 'mostró un comentario sin respuesta válida');
    });
    return out;
}

/** Real answers: how often the first one is valid, and whether something valid is always left. */
export async function measureSessionComment(mods, chat, { repeat = 3, verbose = false } = {}) {
    const total = { n: 0, clean: 0, fixed: 0, trimmed: 0, none: 0 };
    for (const c of CASES) {
        const req = requestFor(c, mods);
        console.log(`━━ comentario con modelo: ${c.name} (veredicto: ${req.verdict})`);
        if (verbose) console.log(req.messages[1].content.replace(/^/gm, '   '));
        for (let i = 0; i < repeat; i++) {
            const t0 = Date.now();
            const { comment, issues, retried, dropped } = await mods.commentSession(req, chat);
            total.n++;
            if (!comment) total.none++;
            else if (!retried) total.clean++;
            else if (!dropped) total.fixed++;
            else total.trimmed++;
            console.log(`   [${i + 1}] ${((Date.now() - t0) / 1000).toFixed(1)}s ${!comment ? '✗ sin comentario' : !retried ? '✓ a la primera' : dropped ? '~ quitó puntos' : '✓ al reintentar'}`);
            issues.forEach(x => console.log(`       problema: ${x}`));
            if (comment) {
                console.log(`       » ${comment.comentario.texto}`);
                comment.bien.forEach(p => console.log(`       + ${p.texto}`));
                comment.mejorar.forEach(p => console.log(`       - ${p.texto}`));
            }
        }
    }
    console.log(`\nComentarios: ${total.n}. A la primera: ${total.clean}. Al reintentar: ${total.fixed}. Quitando puntos: ${total.trimmed}. Sin comentario: ${total.none}.\n`);
    return total;
}
