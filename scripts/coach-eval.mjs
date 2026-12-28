#!/usr/bin/env node
// Evaluate the AI coach on fixed synthetic scenarios.
//
//   npm run eval:coach              rule-based metrics only (fast, no model)
//   npm run eval:coach -- --llm     also ask Ollama and check the answers
//   npm run eval:coach -- --llm --only=sobrecarga --show-prompt
//   npm run eval:coach -- --llm --no-example   without the worked (few-shot) example
//   npm run eval:coach -- --llm --only=sesion --repeat=5   only the comments on planned sessions
//
// Exits with code 1 if any check fails.

import { createServer } from 'vite';
import { SCENARIOS, NOW, DEFAULT_PROFILE, checkMetrics } from './coachScenarios.js';
import { checkWeekPlan } from './weekPlanChecks.js';
import { checkAnswerGuard } from './answerGuardChecks.js';
import { checkSessionComment, measureSessionComment } from './sessionCommentChecks.js';

const args = process.argv.slice(2);
const useLLM = args.includes('--llm');
const showPrompt = args.includes('--show-prompt');
const noExample = args.includes('--no-example');
const repeat = Number(args.find(a => a.startsWith('--repeat='))?.split('=')[1]) || 3;
const only = args.find(a => a.startsWith('--only='))?.split('=')[1];

// Load app modules through Vite so import.meta.env and bare imports resolve
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
let failed = 0;

try {
    const { buildCoachRequest, RESPONSE_SCHEMA, findUnverifiedNumbers, findExampleLeaks, sectionsToMarkdown, SECTIONS, analyzeWithPlanCheck, rulePlanText } =
        await server.ssrLoadModule('/src/utils/trainingAnalyzer.js');
    const rulePlanTextFor = (req) => rulePlanText(req.metrics.plan);
    const { detectOllama, streamOllamaChat } = await server.ssrLoadModule('/src/utils/ollamaClient.js');

    if (useLLM) {
        const ollama = await detectOllama();
        if (!ollama.available) throw new Error(`Ollama ${ollama.reason}`);
        console.log(`Modelo: ${ollama.model}\n`);
    }

    // Leak guard without a model: a fake model that keeps citing the example's goal
    if (!only) {
        const sc = SCENARIOS.find(s => s.id === 'dias-rango');
        const req = buildCoachRequest(sc.routes, { profile: sc.profile, now: NOW });
        const leaky = {
            carga: 'Tu carga está en línea con tu base.', recuperacion: 'Puedes entrenar hoy.', tendencia: 'El volumen sube.',
            plan: rulePlanTextFor(req), enfoque: 'Suma una sesión intensa por semana. Así llegarás mejor a la subida.',
        };
        let calls = 0;
        const fake = async () => { calls++; return JSON.stringify(leaky); };
        const { sections, leakRetried } = await analyzeWithPlanCheck(req, fake);
        const fails = [];
        if (!leakRetried || calls !== 2) fails.push(`esperaba un segundo intento, hubo ${calls} llamadas`);
        if (findExampleLeaks(sections, req.facts).length) fails.push(`la respuesta final aún menciona un objetivo: ${sections.enfoque}`);
        if (sections.enfoque !== 'Suma una sesión intensa por semana.') fails.push(`esperaba quitar solo la frase con "la subida", quedó: ${sections.enfoque}`);
        console.log('━━ filtro de objetivo inventado (sin modelo)');
        if (fails.length) { failed++; fails.forEach(f => console.log(`   ✗ ${f}`)); }
        else console.log('   ✓ ok');
        console.log();
    }

    const sessionMods = {
        buildCoachRequest,
        ...await server.ssrLoadModule('/src/utils/weekProgress.js'),
        ...await server.ssrLoadModule('/src/utils/sessionCoach.js'),
    };
    if (useLLM && (!only || only === 'sesion')) {
        const { none } = await measureSessionComment(sessionMods, (messages, format) => streamOllamaChat(messages, { format, temperature: 0.2 }), { repeat, verbose: showPrompt });
        if (none) failed++;
    }

    if (!only) {
        const analyzer = await server.ssrLoadModule('/src/utils/trainingAnalyzer.js');
        const checks = [
            ...checkWeekPlan(await server.ssrLoadModule('/src/utils/weekProgress.js'), buildCoachRequest).map(c => ({ ...c, name: `plan de 7 días: ${c.name}` })),
            ...checkAnswerGuard(analyzer),
            ...await checkSessionComment(sessionMods),
        ];
        for (const { name, fails } of checks) {
            console.log(`━━ ${name}`);
            if (fails.length) { failed++; fails.forEach(f => console.log(`   ✗ ${f}`)); }
            else console.log('   ✓ ok');
            console.log();
        }
    }

    for (const sc of SCENARIOS.filter(s => !only || s.id === only)) {
        const req = buildCoachRequest(sc.routes, { profile: sc.profile ?? DEFAULT_PROFILE, now: NOW, ...(noExample && { example: false }) });
        const fails = checkMetrics(req.metrics, sc.expect, req.facts, req.requirements);
        const m = req.metrics;

        console.log(`━━ ${sc.id}: ${sc.description}`);
        console.log(`   carga: ${m.load.status} (ratio ${m.load.ratio}) · recuperación: ${m.recovery.decision} → hoy: ${m.today.text} · zonas media ${m.zones?.mid ?? '–'}% · deriva ${m.decouplingStats.steadyAvg ?? '–'}%`);
        if (showPrompt) console.log(`\n${req.facts}\n`);

        if (useLLM) {
            const t0 = Date.now();
            const { sections, planIssues, planRetried, planFallback } = await analyzeWithPlanCheck(
                req, (messages) => streamOllamaChat(messages, { format: RESPONSE_SCHEMA }),
                {
                    onRetry: (issues) => console.log(`   primer plan: ${issues.join('; ')}`),
                    onLeakRetry: (leaks) => console.log(`   primera respuesta copió el ejemplo o inventó un objetivo: ${leaks.join(', ')}`),
                });
            const secs = ((Date.now() - t0) / 1000).toFixed(1);
            if (!Object.keys(sections).length) fails.push('respuesta no es JSON válido');
            if (planRetried) console.log(`   plan corregido en un segundo intento${planFallback ? ' (sin éxito: se usó el plan de las reglas)' : ''}`);
            if (planFallback) fails.push('el modelo no logró cuadrar el plan ni en el segundo intento');
            if (planIssues.length) fails.push(`plan: ${planIssues.join('; ')}`);

            const missing = SECTIONS.filter(s => !sections[s.key]?.trim()).map(s => s.label);
            if (missing.length) fails.push(`secciones vacías: ${missing.join(', ')}`);
            const unverified = findUnverifiedNumbers(sections, req.facts);
            const leaks = findExampleLeaks(sections, req.facts);
            if (leaks.length) fails.push(`copió el ejemplo: ${leaks.join(', ')}`);
            if (unverified.length) fails.push(`números inventados: ${unverified.map(u => `${u.value} (${u.section})`).join(', ')}`);

            console.log(`\n   Respuesta (${secs}s):\n${sectionsToMarkdown(sections).replace(/^/gm, '   ')}\n`);
        }

        if (fails.length) {
            failed++;
            fails.forEach(f => console.log(`   ✗ ${f}`));
        }
        else console.log('   ✓ ok');
        console.log();
    }
}
finally {
    await server.close();
}

console.log(failed ? `${failed} escenario(s) con fallos` : 'Todos los escenarios pasaron');
process.exit(failed ? 1 : 0);
