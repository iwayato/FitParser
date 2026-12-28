// Checks of the 7-day plan as a checklist: a week simulated day by day, with
// rides uploaded along the way. Run by coach-eval.mjs, without a model.
import { ride, NOW } from './coachScenarios.js';

const DAY = 86400000;
const PROFILE = { maxHeartRate: 185, trainingDays: 'mar, jue, sáb, dom', weeklyHours: 6 };
const INTERVALS = { reps: 4, minutes: 4, hrPct: 0.92 };

// 8 steady weeks up to the Monday before NOW (a Thursday, 19:00)
const history = () => Array.from({ length: 8 }, (_, w) => [
    ride(w * 7 + 5, 120, 0.68), ride(w * 7 + 7, 60, 0.66), ride(w * 7 + 9, 75, 0.67),
]).flat();

/**
 * @param {Object} mod - src/utils/weekProgress.js
 * @param {Function} buildCoachRequest
 * @returns {Array<{ name, fails: string[] }>}
 */
export function checkWeekPlan(mod, buildCoachRequest) {
    const { createWeekPlan, weekProgress, weekSuggestions, adjustWeek, pinRides, withWeekPlan, sameWeek, EXTRA } = mod;
    const request = (routes, day = 0, extra = {}) => buildCoachRequest(routes, { profile: PROFILE, now: new Date(+NOW + day * DAY), ...extra });
    const rules = (routes, day) => request(routes, day).ruleMetrics;
    // A ride `hours` before 19:00 of the plan's day `day`
    const on = (day, minutes, hr, o) => ride(-day + 0.2, minutes, hr, o);
    const minutesFor = (s) => s.hours * 60;
    const doneAs = (day, s) => on(day, minutesFor(s), 0.66, s.kind === 'intensa' ? { intervals: INTERVALS } : {});

    const base = history();
    const plan = createWeekPlan(rules(base, 0), PROFILE);
    const dayOf = (kind) => plan.week.findIndex(s => s?.kind === kind);
    const first = plan.week.findIndex(Boolean);
    const restDay = plan.week.findIndex((s, d) => !s && d > first);
    const out = [];
    const check = (name, fn) => {
        const fails = [];
        fn((ok, msg) => { if (!ok) fails.push(msg); });
        out.push({ name, fails });
    };

    check('el plan empieza hoy con la sesión de hoy y usa los días del perfil', (expect) => {
        const m = rules(base, 0);
        expect(plan.start === '2026-03-12', `empieza el ${plan.start}`);
        expect(plan.week[0]?.kind === m.today.kind, `hoy es ${plan.week[0]?.kind} y las reglas dicen ${m.today.kind}`);
        expect(plan.week.every((s, d) => !s || [1, 3, 5, 6].includes((3 + d) % 7)), 'hay sesiones fuera de los días del perfil');
        expect(plan.week.filter(Boolean).length === m.plan.week1Split.length, 'se perdieron sesiones');
    });

    check('sin días en el perfil, no junta sesiones exigentes', (expect) => {
        for (let d = 0; d < 7; d++) {
            const free = { maxHeartRate: 185 };
            const { week } = createWeekPlan(request(base, d, { profile: free }).ruleMetrics, free);
            const hard = (s) => s && s.kind !== 'suave';
            expect(!week.some((s, i) => hard(s) && hard(week[i + 1])), `creado el día ${d}: ${week.map(s => s?.kind ?? '-').join(' ')}`);
        }
    });

    check('subir la ruta de hoy marca la sesión y no cambia el plan', (expect) => {
        const routes = [...base, doneAs(0, plan.week[0])];
        const p = weekProgress(plan, rules(routes, 0));
        expect(p.days[0].status === 'cumplida', `estado ${p.days[0].status} (${p.days[0].notes})`);
        expect(p.done === 1 && !p.extras.length, `${p.done} hechas, ${p.extras.length} extras`);
        // The analysis talks about the same week
        const m = request(routes, 0, { weekPlan: plan });
        expect(m.metrics.plan.week1Split.length === plan.week.filter(Boolean).length, 'la semana 1 del análisis no es la del plan');
        expect(m.facts.includes('AVANCE DE LA SEMANA 1') && m.facts.includes('cumplida'), 'el análisis no conoce el avance');
        expect(m.metrics.today.done && m.metrics.today.fromPlan, 'la tarjeta de hoy no sigue el plan');
    });

    check('la semana completa queda cumplida, sin avisos por seguir el plan', (expect) => {
        const routes = [...base];
        for (let d = 0; d < 7; d++) {
            const before = rules(routes, d);
            const s = plan.week[d];
            const pre = weekSuggestions(plan, weekProgress(plan, before), before, PROFILE);
            expect(!pre.length, `día ${d}: ${pre.map(x => x.text).join(' ')}`);
            const today = withWeekPlan(before, plan).today;
            expect(today.kind === (s?.kind ?? 'descanso'), `día ${d}: la tarjeta dice ${today.kind} y el plan ${s?.kind ?? 'descanso'}`);
            if (s) routes.push(doneAs(d, s));
        }
        const p = weekProgress(plan, rules(routes, 7));
        expect(p.ended && p.done === p.total, `terminado: ${p.ended}, ${p.done} de ${p.total}`);
        expect(p.days.every(d => !d || d.status === 'cumplida'), p.days.map(d => d?.status).join());
    });

    check('una sesión hecha en un día de descanso se asocia a la más parecida', (expect) => {
        const s = plan.week[first];
        const p = weekProgress(plan, rules([...base, doneAs(restDay, s)], restDay));
        expect(p.days[first].status === 'cumplida', `estado ${p.days[first].status}`);
        const short = weekProgress(plan, rules([...base, on(restDay, 20, 0.6)], restDay));
        expect(short.extras.length === 1 && short.done === 0, 'una salida de 20 min no debería contar como sesión');
    });

    check('parcial, distinta y corrección manual', (expect) => {
        const easy = plan.week.findIndex(s => s?.kind === 'suave');
        const half = on(easy, minutesFor(plan.week[easy]) * 0.5, 0.64);
        const hard = on(easy, minutesFor(plan.week[easy]), 0.66, { intervals: INTERVALS });
        const st = (r, p = plan) => weekProgress(p, rules([...base, r], easy));
        expect(st(half).days[easy].status === 'parcial', `mitad: ${st(half).days[easy].status}`);
        expect(st(hard).days[easy].status === 'distinta' && st(hard).days[easy].harder, `intervalos en día suave: ${st(hard).days[easy].status}`);
        const key = Object.keys(st(half).assigned)[0];
        const extra = st(half, { ...plan, links: { [key]: EXTRA } });
        expect(extra.done === 0 && extra.extras.length === 1, 'el cambio manual a "fuera del plan" no se respetó');
        const other = plan.week[dayOf('larga')];
        expect(st(half, { ...plan, links: { [key]: other.id } }).days[dayOf('larga')].rides.length === 1, 'el cambio manual a otra sesión no se respetó');
    });

    // Plans written by hand, from Monday 2026-03-09 (NOW is its day 3), for the edge cases
    const S = (id, kind, hours) => ({ id, kind, hours });
    const custom = (week) => ({
        start: '2026-03-09', week, suggested: week, links: {}, dismissed: [], profile: plan.profile,
        hours: week.reduce((sum, s) => sum + (s?.hours ?? 0), 0),
    });
    const adjusted = (p, m) => adjustWeek(p, weekProgress(p, m), m, PROFILE);
    // A ride of day `d` of those plans
    const onDay = (d, minutes, hr, o) => ride(3 - d + 0.2, minutes, hr, o);

    check('la evaluación dice si se cumplió la meta, qué salió bien y qué mejorar', (expect) => {
        const p = custom([S('s', 'suave', 1), S('i', 'intensa', 1), null, S('l', 'larga', 2), null, null, null]);
        const review = (r, d) => weekProgress(p, rules([...base, r], 0)).days[d].review;
        const is = (name, r, verdict, levels) => {
            expect(r.verdict === verdict, `${name}: "${r.headline}"`);
            expect(r.goals.map(g => g.level).join() === levels, `${name}: metas ${r.goals.map(g => g.level).join()}`);
            expect(r.good.length > 0, `${name}: sin nada bueno`);
            expect((verdict === 'si') === !r.improve.length, `${name}: mejoras ${r.improve.join(' ')}`);
        };
        is('suave bien', review(onDay(0, 60, 0.64), 0), 'si', 'ok,ok');
        is('suave en Z3', review(onDay(0, 60, 0.75), 0), 'parcial', 'ok,falta');
        is('suave corta', review(onDay(0, 35, 0.64), 0), 'parcial', 'parcial,ok');
        is('suave con intervalos', review(onDay(0, 60, 0.66, { intervals: INTERVALS }), 0), 'no', 'ok,falta');
        is('suave sin FC', review(onDay(0, 60, 0.64, { noSensors: true }), 0), 'parcial', 'ok,sin datos');
        is('intervalos bien', review(onDay(1, 60, 0.66, { intervals: INTERVALS }), 1), 'si', 'ok,ok');
        // Low Z4 is what the plan prescribes: it isn't "easy"
        is('intervalos al 83 %', review(onDay(1, 60, 0.66, { intervals: { ...INTERVALS, hrPct: 0.83 } }), 1), 'si', 'ok,ok');
        is('intervalos hechos suaves', review(onDay(1, 60, 0.66), 1), 'no', 'ok,falta');
        is('larga bien', review(onDay(3, 120, 0.65), 3), 'si', 'ok,ok');
        const { facts, metrics } = request([...base, onDay(0, 60, 0.75)], 0, { weekPlan: p });
        expect(facts.includes('EVALUACIÓN DE LA ÚLTIMA SESIÓN') && metrics.weekPlan.lastReview.includes('no la intensidad'), 'el análisis no conoce la evaluación');
    });

    check('sin salida: avisa, y el ajuste recupera la sesión sin acumular', (expect) => {
        const long = dayOf('larga');
        const routes = base.concat(plan.week.flatMap((s, d) => (s && d < long ? [doneAs(d, s)] : [])));
        const m = rules(routes, long + 1);
        const p = weekProgress(plan, m);
        expect(p.days[long].status === 'perdida', `estado ${p.days[long].status}`);
        const sug = weekSuggestions(plan, p, m, PROFILE);
        expect(sug.some(s => s.key.startsWith('missed')), 'no avisa de la sesión perdida');
        const next = adjustWeek(plan, p, m, PROFILE);
        const day = next.week.findIndex(s => s?.kind === 'larga');
        expect(day > long, `la salida larga quedó en el día ${day}`);
        expect(next.week.slice(long + 1).filter(Boolean).length <= plan.week.slice(long + 1).filter(Boolean).length, 'acumuló sesiones');
        expect(next.week.slice(0, long).every((s, d) => sameWeek(s, plan.week[d])), 'cambió los días ya hechos');
        const answered = { ...next, dismissed: sug.map(s => s.key) };
        expect(!weekSuggestions(answered, weekProgress(answered, m), m, PROFILE).length, 'vuelve a avisar después de ajustar');
    });

    check('una salida mucho más dura propone aliviar lo que queda', (expect) => {
        const routes = [...base, on(0, 200, 0.86)];
        const m = rules(routes, 0);
        const p = weekProgress(plan, m);
        expect(weekSuggestions(plan, p, m, PROFILE).some(s => s.key.startsWith('harder')), 'no avisa');
        const next = adjustWeek(plan, p, m, PROFILE);
        const load = (w) => w.slice(1).filter(Boolean).reduce((sum, s) => sum + s.hours, 0);
        expect(load(next.week) < load(plan.week), `quedan ${load(next.week)} h de ${load(plan.week)} h`);
        expect(sameWeek(next.week[0], plan.week[0]), 'cambió el día ya hecho');
    });

    check('ajustar sin sesiones pendientes y con horas de más no falla', (expect) => {
        const p = custom([S('a', 'larga', 1.5), S('b', 'suave', 1), null, null, null, null, null]);
        const m = rules([...base, onDay(0, 400, 0.66)], 0);
        expect(weekSuggestions(p, weekProgress(p, m), m, PROFILE).length, 'no avisa');
        expect(sameWeek(adjusted(p, m).week, p.week), 'cambió el plan sin nada que ajustar');
    });

    check('una sesión perdida que ya no cabe sigue en el plan como no realizada', (expect) => {
        // Sunday: the only day left already has a ride
        const p = custom([null, null, null, null, null, S('a', 'larga', 2), S('b', 'suave', 1)]);
        const m = rules([...base, onDay(6, 60, 0.64)], 3);
        expect(sameWeek(adjusted(p, m).week, p.week), JSON.stringify(adjusted(p, m).week));
    });

    check('recuperar unos intervalos perdidos no los deja junto a otro día exigente', (expect) => {
        const p = custom([null, S('i', 'intensa', 1), null, null, null, S('l', 'larga', 2), S('s', 'suave', 1)]);
        const m = rules(base, 2); // Saturday
        const { week } = adjusted(p, m);
        const hard = (s) => s && s.kind !== 'suave';
        expect(!week.some((s, d) => d >= 5 && hard(s) && hard(week[d + 1])), week.map(s => s?.kind ?? '-').join(' '));
    });

    check('mover una sesión no le asigna una ruta que ya contaba para otra', (expect) => {
        const p = custom([null, S('e', 'suave', 1), null, null, null, S('l', 'larga', 2), null]);
        const m = rules([...base, onDay(3, 120, 0.66)], 0); // the long ride, done on Thursday
        const before = weekProgress(p, m);
        expect(before.days[5].status === 'cumplida', `antes: ${before.days[5].status}`);
        const moved = pinRides({ ...p, week: [null, null, null, S('e', 'suave', 1), null, S('l', 'larga', 2), null] }, before, m);
        expect(weekProgress(moved, m).days[5].status === 'cumplida', 'la salida larga dejó de contar');
    });

    check('el rodaje suave del día siguiente a uno exigente no contradice al plan', (expect) => {
        const p = custom([null, null, null, S('i', 'intensa', 1), S('e', 'suave', 1.5), null, null]);
        // Hard ride Thursday evening, seen on Friday 14:00
        const now = new Date(+NOW + 19 * 3600000);
        const { ruleMetrics: m, metrics } = buildCoachRequest([...base, onDay(3, 60, 0.66, { intervals: INTERVALS })], { profile: PROFILE, now, weekPlan: p });
        expect(m.recovery.decision === 'descanso', `las reglas dicen ${m.recovery.decision}`);
        expect(metrics.today.kind === 'suave' && metrics.recovery.decision === 'suave', `la tarjeta dice ${metrics.recovery.decision} y ${metrics.today.kind}`);
        const sug = weekSuggestions(p, weekProgress(p, m), m, PROFILE);
        expect(!sug.length, sug.map(s => s.text).join(' '));
    });

    return out;
}
