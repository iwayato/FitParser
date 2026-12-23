#!/usr/bin/env node
// Evaluate the AI coach on fixed synthetic scenarios.
//
//   npm run eval:coach              rule-based metrics only (fast, no model)
//   npm run eval:coach -- --llm     also ask Ollama and check the answers
//   npm run eval:coach -- --llm --only=sobrecarga --show-prompt
//   npm run eval:coach -- --llm --no-example   without the worked (few-shot) example
//
// Exits with code 1 if any check fails.

import { createServer } from 'vite';
import { SCENARIOS, NOW, DEFAULT_PROFILE, checkMetrics } from './coachScenarios.js';

const args = process.argv.slice(2);
const useLLM = args.includes('--llm');
const showPrompt = args.includes('--show-prompt');
const noExample = args.includes('--no-example');
const only = args.find(a => a.startsWith('--only='))?.split('=')[1];

// Load app modules through Vite so import.meta.env and bare imports resolve
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
let failed = 0;

try {
    const { buildCoachRequest, RESPONSE_SCHEMA, findUnverifiedNumbers, findExampleLeaks, sectionsToMarkdown, SECTIONS, analyzeWithPlanCheck } =
        await server.ssrLoadModule('/src/utils/trainingAnalyzer.js');
    const { detectOllama, streamOllamaChat } = await server.ssrLoadModule('/src/utils/ollamaClient.js');

    if (useLLM) {
        const ollama = await detectOllama();
        if (!ollama.available) throw new Error(`Ollama ${ollama.reason}`);
        console.log(`Modelo: ${ollama.model}\n`);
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
                { onRetry: (issues) => console.log(`   primer plan: ${issues.join('; ')}`) });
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
