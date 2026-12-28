import {
    Dialog,
    CloseButton,
    Button,
    VStack,
    Box,
    Text,
    Progress,
    HStack,
    Spinner,
    Badge,
    SimpleGrid,
    Skeleton,
    SkeletonText,
    Stat,
    Flex,
    IconButton,
    Code,
    useBreakpointValue,
    Tabs,
} from "@chakra-ui/react";
import { useState, useEffect, useRef } from "react";
import { isSameDay } from "date-fns";
import {
    LuBrain, LuUserCog, LuTriangleAlert, LuGauge, LuBatteryCharging, LuTrendingUp,
    LuCalendarDays, LuTarget, LuInfo, LuRefreshCw, LuHeartPulse, LuCpu,
    LuCircleCheck, LuCircleAlert, LuCircleX, LuClipboardList, LuServer, LuSparkles, LuPanelRightClose, LuPanelRightOpen, LuMessagesSquare, LuLayoutDashboard,
} from "react-icons/lu";
import {
    buildCoachRequest,
    RESPONSE_SCHEMA,
    SECTIONS,
    parseSections,
    findUnverifiedNumbers,
    analyzeWithPlanCheck,
    checkPlan,
    buildChatMessages,
    suggestedQuestions,
    applyTodayGuard,
    fixWeekdays,
} from "../utils/trainingAnalyzer";
import { dataRequirements } from "../utils/dataRequirements";
import { loadPowerSettings } from "../utils/powerSettings";
import { dayName, describeSession, weekPlanText, weekLabel } from "../utils/weekPlanner";
import { createWeekPlan, loadWeekPlan, sameWeek, saveWeekPlan, weekProgress, statusTexts, withWeekPlan, lastReviewed, reviewLines } from "../utils/weekProgress";
import WeekPlanner from "./WeekPlanner";
import SessionReview from "./SessionReview";
import { buildSessionRequest, commentSession } from "../utils/sessionCoach";
import { reviewText } from "../utils/sessionReview";
import { routeKey } from "../utils/routeStorage";
import { detectOllama, streamOllamaChat, loadOllamaSettings, saveOllamaSettings, unloadOllamaModel } from "../utils/ollamaClient";
import { loadProfile, saveProfile, isProfileEmpty } from "../utils/coachProfile";
import CoachProfileForm from "./CoachProfileForm";
import OllamaSettingsForm from "./OllamaSettingsForm";
import { CoachChatMessages, CoachChatComposer, CoachChatHeader } from "./CoachChat";

const MODEL_ID = "Phi-3.5-mini-instruct-q4f16_1-MLC";

// Persist engine across open/close cycles so we don't re-download
let globalEngine = null;

const SECTION_ICONS = {
    carga: LuGauge,
    recuperacion: LuBatteryCharging,
    tendencia: LuTrendingUp,
    plan: LuCalendarDays,
    enfoque: LuTarget,
};

const RECOVERY_PALETTE = {
    "descanso": "red",
    "descanso o muy suave": "red",
    "suave": "orange",
    "entrenar": "green",
};

const LOAD_PALETTE = {
    "baja": "blue",
    "óptima": "green",
    "elevada": "orange",
    "muy alta": "red",
    "retorno": "blue",
    "sin base": "gray",
};

const signed = (n) => `${n >= 0 ? "+" : ""}${n}`;
const formatSince = (hours) => (hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} d`);

// Bold **text** inside a section
const renderInline = (text) =>
    text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
        part.startsWith("**") && part.endsWith("**")
            ? <Text as="span" key={i} fontWeight="semibold">{part.slice(2, -2)}</Text>
            : part
    );

// The plan usually reads "Semana 1 (…): … Semana 2 (…): …": one line per week
const renderSectionText = (key, text) => {
    const lines = key === "plan" ? text.split(/\s+(?=Semana \d)/) : [text];
    return lines.map((line, i) => (
        <Text key={i} fontSize="sm" lineHeight="tall" mt={i ? 2 : 0}>{renderInline(line)}</Text>
    ));
};

const Card = ({ children, ...props }) => (
    <Box borderWidth="1px" rounded="lg" p={4} bg="bg.panel" {...props}>{children}</Box>
);

const RecoveryCard = ({ recovery, today, last }) => {
    const restByPlan = Boolean(today?.fromPlan && !today.done && today.kind === "descanso");
    const palette = restByPlan ? "blue" : RECOVERY_PALETTE[recovery.decision] || "gray";
    return (
        <Card borderColor={`${palette}.muted`} bg={`${palette}.subtle`}>
            <HStack justify="space-between" align="start" gap={3}>
                <VStack align="start" gap={1}>
                    <Text fontSize="xs" fontWeight="medium" color={`${palette}.fg`} textTransform="uppercase" letterSpacing="wide">
                        Hoy
                    </Text>
                    <Text fontSize="2xl" fontWeight="bold" lineHeight="short" _firstLetter={{ textTransform: "uppercase" }}>
                        {today?.done ? "Listo por hoy" : restByPlan ? "descanso" : recovery.decision}
                    </Text>
                    <Text fontSize="sm" fontWeight="medium">
                        {today && (today.kind !== "descanso" || today.done || restByPlan) ? today.text.charAt(0).toUpperCase() + today.text.slice(1) : recovery.detail}
                    </Text>
                    {!restByPlan && <Text fontSize="sm" color="fg.muted">Motivo: {recovery.reason}.</Text>}
                </VStack>
                <Box color={`${palette}.fg`} fontSize="2xl" mt={1}><LuBatteryCharging /></Box>
            </HStack>
            <Text fontSize="xs" color="fg.muted" mt={3}>
                Última salida hace {formatSince(last.hoursSince)}
                {last.hard && " · exigente"}
                {last.long && " · larga"}
            </Text>
        </Card>
    );
};

/** Review of the last session done of the 7-day plan. */
const LastSessionCard = ({ plan, m, commentFor, onOpenPlan }) => {
    const progress = weekProgress(plan, m);
    const last = lastReviewed(progress);
    if (!last) return null;
    return (
        <Card>
            <HStack justify="space-between" gap={3} mb={3} wrap="wrap">
                <VStack align="start" gap={0}>
                    <Text fontSize="sm" fontWeight="semibold">Tu última sesión del plan</Text>
                    <Text fontSize="xs" color="fg.muted">{dayName(progress.start, last.day)} · {describeSession(last.entry.session).title}</Text>
                </VStack>
                <Button size="xs" variant="ghost" onClick={onOpenPlan}><LuCalendarDays /> Ver el plan</Button>
            </HStack>
            <SessionReview review={last.entry.review} comment={commentFor(progress, last.day)} />
        </Card>
    );
};

const MetricStat = ({ label, value, unit, help, badge }) => (
    <Stat.Root borderWidth="1px" rounded="md" px={3} py={2} size="sm">
        <Stat.Label fontSize="xs">{label}</Stat.Label>
        <HStack gap={2} align="baseline" wrap="wrap">
            <Stat.ValueText fontSize="lg" alignItems="baseline">
                {value} {unit && <Stat.ValueUnit>{unit}</Stat.ValueUnit>}
            </Stat.ValueText>
            {badge}
        </HStack>
        {help && <Text fontSize="xs" color="fg.muted">{help}</Text>}
    </Stat.Root>
);

const MetricsGrid = ({ m }) => {
    const vt = m.volumeTrend;
    return (
        <SimpleGrid columns={{ base: 2, md: 4 }} gap={2}>
            <MetricStat
                label="Carga 7 días"
                value={m.load.ratio ?? "–"}
                unit={m.load.ratio != null ? "× base" : undefined}
                badge={<Badge size="sm" colorPalette={LOAD_PALETTE[m.load.status] || "gray"}>{m.load.status}</Badge>}
            />
            {vt ? (
                <MetricStat
                    label="Volumen"
                    value={vt.recentHoursPerWeek}
                    unit="h/sem"
                    help={`${signed(vt.changePct)}% vs 4 semanas previas`}
                />
            ) : (
                <MetricStat label="Última semana" value={m.weeks[0].hours} unit="h" />
            )}
            <MetricStat
                label="Plan semana 1"
                value={m.plan.week1Hours}
                unit="h"
                help={`máx. ${m.plan.hardSessionsPerWeek} ${m.plan.hardSessionsPerWeek === 1 ? "sesión intensa" : "sesiones intensas"}`}
            />
            <MetricStat
                label="Salida más larga"
                value={m.plan.longestRideHours}
                unit="h"
                help="sugerida para estas semanas"
            />
        </SimpleGrid>
    );
};

const formatDay = (date) => date.toLocaleDateString("es", { day: "numeric", month: "short" });

/** Where the max HR comes from, and what could make it better. */
function maxHrHelp(m) {
    const est = m.hrMaxEstimate;
    if (m.hrMaxSource === "perfil") {
        return est?.value > m.opts.hrMax
            ? `De tu perfil, pero el ${formatDay(est.date)} llegaste a ${est.value} lpm: conviene actualizarla.`
            : "De tu perfil.";
    }
    if (m.hrMaxSource === "dispositivo") {
        return `Configurada en tu dispositivo.${est ? ` La más alta en tus salidas es ${est.value} lpm.` : ""}`;
    }
    if (!est) return "Sube salidas con sensor de FC para estimarla.";
    const seen = `La más alta en tus salidas, del ${formatDay(est.date)}.`;
    if (est.beatsDevice) return `${seen} Supera los ${m.deviceMaxHr} lpm de tu dispositivo.`;
    return m.hrMaxReliable ? seen : `${seen} Con pocas salidas suele quedar por debajo de la real.`;
}

function ftpHelp(m) {
    if (m.ftpSource === "perfil") return "De tu perfil.";
    if (m.ftpSource === "dispositivo") return "Configurado en tu dispositivo.";
    const e = m.ftpEstimate;
    if (!e) return "Sube una salida de más de 20 min con altimetría o potenciómetro para estimarlo.";
    const effort = `De tus mejores ${e.minutes} min en 90 días (${formatDay(e.date)}).`;
    const how = e.measured ? "" : ` Sin potenciómetro: calculado con velocidad, pendiente y ${e.weightKnown ? "tu peso" : "un peso supuesto"} (${e.riderWeight} kg); el viento o ir a rueda lo alteran.`;
    const limit = e.nearMax === false ? " No fue un esfuerzo a fondo: tu FTP real puede ser más alto." : "";
    return effort + limit + how;
}

const EstimateBadge = () => <Badge size="sm" colorPalette="purple" variant="subtle">estimado</Badge>;

/** Max HR and FTP in use, recalculated with every ride uploaded. */
const FitnessGrid = ({ m }) => {
    const hrEstimated = m.opts.hrMax && m.hrMaxSource !== "perfil" && m.hrMaxSource !== "dispositivo";
    const ftpEstimated = m.ftpEstimate && m.ftpSource !== "perfil" && m.ftpSource !== "dispositivo";
    const ftp = m.ftp ?? m.ftpEstimate?.value;
    return (
        <SimpleGrid columns={{ base: 1, sm: 2 }} gap={2}>
            <MetricStat
                label="FC máxima"
                value={m.opts.hrMax ?? "–"}
                unit={m.opts.hrMax ? "lpm" : undefined}
                badge={hrEstimated && <EstimateBadge />}
                help={maxHrHelp(m)}
            />
            <MetricStat
                label="FTP"
                value={ftp ? `${ftpEstimated ? "~" : ""}${ftp}` : "–"}
                unit={ftp ? `W${ftpEstimated ? ` · ${m.ftpEstimate.wkg} W/kg` : ""}` : undefined}
                badge={ftpEstimated && <EstimateBadge />}
                help={ftpHelp(m)}
            />
        </SimpleGrid>
    );
};

const REQUIREMENT_STATUS = {
    falta: { palette: "red", label: "Falta", Icon: LuCircleX },
    parcial: { palette: "orange", label: "Incompleto", Icon: LuCircleAlert },
    ok: { palette: "green", label: "Listo", Icon: LuCircleCheck },
};

const RequirementItem = ({ req, onEditProfile, showHrCta }) => {
    const { palette, label, Icon } = REQUIREMENT_STATUS[req.status];
    return (
        <Box as="li" listStyleType="none" borderTopWidth="1px" pt={3}>
            <HStack align="start" gap={3}>
                <Box color={`${palette}.fg`} mt="3px" flexShrink={0}><Icon /></Box>
                <VStack align="stretch" gap={1} flex="1" minW={0}>
                    <HStack gap={2} wrap="wrap">
                        <Text fontSize="sm" fontWeight="semibold">{req.label}</Text>
                        <Badge size="sm" colorPalette={palette} variant="subtle">{label}</Badge>
                    </HStack>
                    <Text fontSize="xs" color="fg.muted">Tienes: {req.have}.</Text>
                    {req.missing && <Text fontSize="sm" fontWeight="medium">{req.missing}</Text>}
                    <Text fontSize="sm">Sin esto no puedo concluir sobre {req.unlocks}.</Text>
                    <Text fontSize="sm"><Text as="span" fontWeight="medium">Cómo conseguirlo:</Text> {req.action}</Text>
                    <Box as="details" fontSize="xs" color="fg.muted">
                        <Box as="summary" cursor="pointer" w="fit-content" _hover={{ color: "fg" }}>Por qué importa</Box>
                        <Text mt={1} lineHeight="tall">Necesito {req.need}. {req.why}</Text>
                    </Box>
                    {req.cta === "hrMax" && showHrCta && (
                        <Button size="xs" variant="outline" alignSelf="start" mt={1} onClick={onEditProfile}>
                            <LuHeartPulse /> Agregar mi FC máxima
                        </Button>
                    )}
                </VStack>
            </HStack>
        </Box>
    );
};

/** What the coach still needs to make conclusive observations, and why. */
const RequirementsCard = ({ requirements, showHrCta, onEditProfile }) => {
    const pending = requirements.filter(r => r.status !== "ok");
    const ready = requirements.filter(r => r.status === "ok");
    if (!pending.length) {
        return (
            <HStack gap={2} fontSize="sm" color="green.fg">
                <LuCircleCheck />
                <Text>Tengo todos los datos necesarios para observaciones concluyentes.</Text>
            </HStack>
        );
    }
    return (
        <Card bg="bg.subtle">
            <HStack gap={2} mb={1}>
                <Box color="purple.fg"><LuClipboardList /></Box>
                <Text fontSize="sm" fontWeight="semibold">Datos que necesito para un análisis concluyente</Text>
            </HStack>
            <Text fontSize="xs" color="fg.muted" mb={3}>
                {ready.length} de {requirements.length} listos. Mientras falten, no saco conclusiones sobre lo que dependa de ellos.
            </Text>
            <VStack as="ul" align="stretch" gap={3}>
                {pending.map(r => <RequirementItem key={r.key} req={r} showHrCta={showHrCta} onEditProfile={onEditProfile} />)}
            </VStack>
            {ready.length > 0 && (
                <HStack gap={2} mt={3} pt={3} borderTopWidth="1px" fontSize="xs" color="fg.muted" wrap="wrap">
                    <Box color="green.fg"><LuCircleCheck /></Box>
                    <Text>Listo: {ready.map(r => `${r.label} (${r.have})`).join(" · ")}</Text>
                </HStack>
            )}
        </Card>
    );
};

const SectionCard = ({ section, text }) => {
    const Icon = SECTION_ICONS[section.key] || LuInfo;
    return (
        <Card>
            <HStack gap={2} mb={2}>
                <Box color="fg.muted"><Icon /></Box>
                <Text fontWeight="semibold" fontSize="sm">{section.label}</Text>
            </HStack>
            {text
                ? renderSectionText(section.key, text)
                : <SkeletonText noOfLines={2} gap={2} />}
        </Card>
    );
};

const CHAT_OPEN_KEY = "coachChatOpen";

/** Analyze button, with a reminder to open Ollama before falling back to the (2.3 GB) browser model. */
const OllamaNotice = ({ settings, status, onAnalyze, onBrowser, onRecheck, onSettings }) => {
    if (!settings.enabled) {
        return (
            <HStack gap={3} wrap="wrap">
                <Button size="sm" colorPalette="purple" onClick={onBrowser}><LuSparkles /> Analizar con IA</Button>
                <Text fontSize="xs" color="fg.subtle">
                    Con el modelo del navegador (~2.3 GB la primera vez). Ollama está desactivado en la{" "}
                    <Button variant="plain" size="xs" h="auto" p={0} colorPalette="purple" onClick={onSettings}>configuración</Button>.
                </Text>
            </HStack>
        );
    }
    if (!status) {
        return (
            <HStack gap={2} fontSize="xs" color="fg.muted">
                <Spinner size="xs" /> <Text>Buscando Ollama…</Text>
            </HStack>
        );
    }
    if (status.available) {
        return (
            <HStack gap={3} wrap="wrap">
                <Button size="sm" colorPalette="purple" onClick={onAnalyze}><LuSparkles /> Analizar con IA</Button>
                <HStack gap={1} fontSize="xs" color="fg.subtle">
                    <Box color="green.fg"><LuCircleCheck /></Box>
                    <Text>Ollama conectado ({status.model})</Text>
                </HStack>
            </HStack>
        );
    }
    return (
        <VStack align="stretch" gap={3}>
            <HStack align="start" gap={2} p={3} rounded="md" bg="orange.subtle" color="orange.fg" fontSize="sm">
                <Box mt="3px"><LuTriangleAlert /></Box>
                <VStack align="start" gap={1}>
                    <Text fontWeight="medium">Abre Ollama antes de analizar</Text>
                    <Text fontSize="xs">
                        Ollama {status.reason}. Abre la app Ollama (o ejecuta <Code size="sm">ollama serve</Code>) y comprueba de nuevo.
                        Sin Ollama se usa el modelo del navegador: descarga ~2.3 GB la primera vez y es más lento y menos preciso.
                    </Text>
                </VStack>
            </HStack>
            <HStack gap={2} wrap="wrap">
                <Button size="sm" colorPalette="purple" onClick={onRecheck}><LuRefreshCw /> Comprobar de nuevo</Button>
                <Button size="sm" variant="outline" onClick={onBrowser}>Usar el modelo del navegador</Button>
                <Button size="sm" variant="ghost" onClick={onSettings}><LuServer /> Configurar</Button>
            </HStack>
        </VStack>
    );
};

/** "Semana 2 (6 h): …" from the analysis' plan section, without the label. */
function coachWeekText(planText, n) {
    const part = (planText || "").split(/\s+(?=Semana \d)/).find(t => t.startsWith(`Semana ${n}`));
    return part ? part.replace(/^Semana \d+\s*(\([^)]*\))?\s*:?\s*/, "").trim() || null : null;
}

const AICoachDialog = ({ routes, open, onOpenChange }) => {
    const [phase, setPhase] = useState("idle"); // idle | ready (metrics only) | loading | analyzing | done | error
    const [progress, setProgress] = useState(0);
    const [progressText, setProgressText] = useState("");
    const [isCached, setIsCached] = useState(false);
    const [ruleMetrics, setRuleMetrics] = useState(null);
    // The 7-day plan is saved: it only changes when the athlete asks, not with each ride
    const [weekPlan, setWeekPlan] = useState(loadWeekPlan);
    const [analyzedPlan, setAnalyzedPlan] = useState(null); // plan the AI analysis talked about
    const metrics = ruleMetrics && withWeekPlan(ruleMetrics, weekPlan);
    const [sections, setSections] = useState({});
    const [rawText, setRawText] = useState("");
    const [errorMsg, setErrorMsg] = useState("");
    const [provider, setProvider] = useState(null); // { name, model, note? }
    const [profile, setProfile] = useState(loadProfile);
    const [view, setView] = useState("analysis"); // analysis | profile | ollama
    const [tab, setTab] = useState("summary"); // summary (rule-based metrics) | coach (AI analysis) | planner (next week)
    const [ollamaSettings, setOllamaSettings] = useState(loadOllamaSettings);
    // Chat about the analysis: [{ role, content, stopped? }]; streaming = reply being written
    const [chat, setChat] = useState([]);
    const [chatStreaming, setChatStreaming] = useState(null);
    const [chatError, setChatError] = useState("");
    const requestRef = useRef(null); // facts the analysis was based on
    const chatAbortRef = useRef(null);
    const bodyRef = useRef(null);
    const chatRef = useRef(null);
    // Wide screens: chat in its own column to the right of the analysis
    const split = useBreakpointValue({ base: false, lg: true }, { ssr: false });
    const [chatOpen, setChatOpen] = useState(() => localStorage.getItem(CHAT_OPEN_KEY) !== "false");
    const preparedRoutesRef = useRef(null); // routes the metrics on screen were computed from
    const [unverified, setUnverified] = useState([]);
    const [planIssues, setPlanIssues] = useState([]);
    const [fixingPlan, setFixingPlan] = useState(false); // false | text shown while the model is asked to fix its answer
    const [planFallback, setPlanFallback] = useState(false);
    // Ollama reachability, checked when the coach opens: null while checking, else detectOllama's result
    const [ollamaStatus, setOllamaStatus] = useState(null);
    // The model's comments on sessions of the plan, by session as evaluated: { status, comment?, message? }
    const [comments, setComments] = useState({});
    const commenting = Object.values(comments).some(c => c.status === "loading");
    const usedOllamaRef = useRef(null); // settings of the Ollama model this dialog loaded, to free it

    const chatBusy = chatStreaming != null;
    const busy = phase === "loading" || phase === "analyzing" || chatBusy;

    const stopChat = () => {
        chatAbortRef.current?.abort();
        if (globalEngine && provider?.name === "WebLLM") globalEngine.interruptGenerate();
    };

    const resetChat = () => {
        stopChat();
        setChat([]);
        setChatStreaming(null);
        setChatError("");
    };

    const toggleChat = () => {
        setChatOpen(o => {
            localStorage.setItem(CHAT_OPEN_KEY, String(!o));
            return !o;
        });
    };

    const checkOllama = async (settings = ollamaSettings) => {
        setOllamaStatus(null);
        const status = await detectOllama(settings);
        setOllamaStatus(status);
        return status;
    };

    const changeWeekPlan = (next) => {
        saveWeekPlan(next);
        setWeekPlan(next);
    };

    /** Rule-based metrics only (instant, no model): the AI analysis runs when asked for. */
    const prepare = (currentProfile = profile) => {
        stopChat();
        setSections({});
        setRawText("");
        setErrorMsg("");
        setUnverified([]);
        setPlanIssues([]);
        setFixingPlan(false);
        setPlanFallback(false);
        resetChat();
        setProvider(null);
        requestRef.current = null;
        preparedRoutesRef.current = routes;
        setTab("summary");
        const request = buildCoachRequest(routes, { weights: loadPowerSettings(), profile: currentProfile });
        setRuleMetrics(request?.ruleMetrics ?? null);
        if (!request) {
            setErrorMsg("No hay datos de entrenamiento. Sube algunos archivos FIT primero.");
            setPhase("error");
            return;
        }
        // The first plan is made on its own; the next ones, when the athlete asks
        if (!weekPlan) changeWeekPlan(createWeekPlan(request.ruleMetrics, currentProfile));
        setPhase("ready");
        checkOllama();
    };

    /**
     * browser: use the in-browser model even though Ollama is enabled. Without it, an
     * unreachable Ollama stops here and asks the user to open it (WebLLM downloads ~2.3 GB).
     */
    const runAnalysis = async (currentProfile = profile, { browser = false } = {}) => {
        preparedRoutesRef.current = routes;
        setSections({});
        setRawText("");
        setErrorMsg("");
        setUnverified([]);
        setPlanIssues([]);
        setFixingPlan(false);
        setPlanFallback(false);
        resetChat();
        setTab("coach");
        let usingWebLLM = false;

        try {
            setPhase("analyzing");

            // Metrics are rule-based: show them right away, before the model answers
            let request = buildCoachRequest(routes, { weights: loadPowerSettings(), profile: currentProfile, weekPlan });
            if (!request) {
                setRuleMetrics(null);
                setErrorMsg("No hay datos de entrenamiento. Sube algunos archivos FIT primero.");
                setPhase("error");
                return;
            }
            setRuleMetrics(request.ruleMetrics);
            setAnalyzedPlan(weekPlan);

            // Prefer local Ollama; fall back to in-browser WebLLM with a compact prompt
            const ollama = await detectOllama(ollamaSettings);
            setOllamaStatus(ollama);
            if (!ollama.available && ollamaSettings.enabled && !browser) {
                // Back to the start: the card asks to open Ollama, or to use the browser model
                setPhase("ready");
                return;
            }
            if (!ollama.available) request = buildCoachRequest(routes, { weights: loadPowerSettings(), profile: currentProfile, weekPlan, compact: true });
            requestRef.current = request;

            const finish = (raw, text, issues = raw.plan ? checkPlan(raw.plan, request.metrics.plan).issues : []) => {
                const parsed = applyTodayGuard(raw, request.metrics);
                setSections(parsed);
                setRawText(Object.keys(parsed).length ? "" : text);
                setUnverified(findUnverifiedNumbers(parsed, request.facts));
                setPlanIssues(issues);
                setFixingPlan(false);
                setPhase("done");
            };

            if (ollama.available) {
                usedOllamaRef.current = ollamaSettings;
                setProvider({ name: "Ollama", model: ollama.model });
                // Structured output: rendered once complete, since partial JSON isn't readable.
                // If the plan's sessions don't add up to the weekly targets, the model is asked once to fix it.
                const { sections: parsed, raw, planIssues: issues, planFallback: fallback } = await analyzeWithPlanCheck(
                    request,
                    (messages) => streamOllamaChat(messages, { format: RESPONSE_SCHEMA }),
                    {
                        onRetry: () => setFixingPlan("Ajustando el plan..."),
                        onLeakRetry: () => setFixingPlan("Revisando la respuesta..."),
                    },
                );
                setPlanFallback(fallback);
                finish(parsed, raw, issues);
                return;
            }

            usingWebLLM = true;
            setProvider({ name: "WebLLM", model: MODEL_ID, note: `Ollama ${ollama.reason}` });

            if (!globalEngine) {
                setPhase("loading");
                setProgress(0);
                setProgressText("Iniciando...");

                const cache = await caches.open("webllm/model");
                const keys = await cache.keys();
                setIsCached(keys.some(req => req.url.includes("Phi-3.5-mini")));

                // WebLLM is ~6 MB of JS: only fetched when Ollama isn't available
                const { CreateMLCEngine } = await import("@mlc-ai/web-llm");
                globalEngine = await CreateMLCEngine(MODEL_ID, {
                    initProgressCallback: (report) => {
                        setProgress(Math.round((report.progress || 0) * 100));
                        setProgressText(report.text || "");
                    },
                });
            }

            setPhase("analyzing");

            const stream = await globalEngine.chat.completions.create({
                messages: request.messages,
                stream: true,
                temperature: 0.3,
                max_tokens: 900,
            });

            // Fill section cards as the text streams in
            let full = "";
            for await (const chunk of stream) {
                full += chunk.choices[0]?.delta?.content || "";
                setSections(parseSections(full));
            }
            finish(parseSections(full), full);
        }
        catch (err) {
            console.error(err);
            if (usingWebLLM) globalEngine = null;
            setErrorMsg(err.message || "Ocurrió un error al cargar el modelo.");
            setPhase("error");
        }
    };

    const handleSaveProfile = (draft) => {
        const saved = saveProfile(draft);
        setProfile(saved);
        setView("analysis");
        prepare(saved);
    };

    const handleSaveOllama = (draft) => {
        const saved = saveOllamaSettings(draft);
        setOllamaSettings(saved);
        setView("analysis");
        // The provider may have changed: the next analysis and chat use the new settings
        if (phase !== "ready") prepare();
        else checkOllama(saved);
    };

    /** Ask Ollama for a comment on one session. Not the in-app model: it's too small to interpret reliably. */
    const askComment = async (key, progress, day) => {
        const set = (state) => setComments(all => ({ ...all, [key]: state }));
        set({ status: "loading" });
        try {
            const ollama = await detectOllama(ollamaSettings);
            setOllamaStatus(ollama);
            if (!ollama.available) {
                set({ status: "error", message: `El comentario necesita Ollama: ${ollama.reason}.` });
                return;
            }
            usedOllamaRef.current = ollamaSettings;
            const { comment } = await commentSession(
                buildSessionRequest(progress, day, ruleMetrics),
                (messages, format) => streamOllamaChat(messages, { format, temperature: 0.2, settings: ollamaSettings }),
            );
            set(comment
                ? { status: "done", comment }
                : { status: "error", message: "La respuesta del modelo no pasó las comprobaciones, así que no la muestro. Vale la evaluación de arriba." });
        }
        catch (err) {
            console.error(err);
            set({ status: "error", message: `No se pudo generar el comentario: ${err.message || "error desconocido"}.` });
        }
    };

    /** Props of the comment on a day's session. A changed evaluation or ride needs a new comment. */
    const commentFor = (progress, day) => {
        const { review, rides } = progress.days[day];
        const key = [progress.start.getTime(), day, reviewText(review), ...rides.map(routeKey)].join("|");
        return { state: comments[key], onAsk: () => askComment(key, progress, day), disabled: busy || commenting };
    };

    const sendChat = async (text) => {
        const history = [...chat, { role: "user", content: text }];
        setChat(history);
        setChatError("");
        setChatStreaming("");
        const notes = [];
        if (planFallback) notes.push("El plan del modelo no sumaba las horas indicadas; se reemplazó por el plan calculado por las reglas.");
        if (planIssues.length) notes.push(`El plan no cuadra con las pautas calculadas: ${planIssues.join("; ")}.`);
        if (unverified.length) notes.push(`Números que no aparecen en los datos (podrían ser inventados): ${unverified.map(u => `${u.value} (${u.section})`).join(", ")}.`);
        const progress = weekPlan && ruleMetrics && weekProgress(weekPlan, ruleMetrics);
        const messages = buildChatMessages({
            facts: requestRef.current.facts, sections, rawText, notes,
            planner: progress && !progress.ended && {
                label: weekLabel(progress.start),
                text: weekPlanText(progress.start, weekPlan.week, { hrMax: metrics.hrMaxReliable ? metrics.opts?.hrMax : null }, statusTexts(progress)),
                reviews: reviewLines(progress),
            },
        }, history);
        let reply = "";
        let stopped = false;
        const onToken = (t) => { reply = t; setChatStreaming(t); };
        try {
            if (provider?.name === "Ollama") {
                usedOllamaRef.current = ollamaSettings;
                const controller = new AbortController();
                chatAbortRef.current = controller;
                reply = await streamOllamaChat(messages, { onToken, signal: controller.signal, temperature: 0.5, maxTokens: 700 });
            }
            else {
                const stream = await globalEngine.chat.completions.create({ messages, stream: true, temperature: 0.5, max_tokens: 600 });
                for await (const chunk of stream) {
                    onToken(reply + (chunk.choices[0]?.delta?.content || ""));
                    if (chunk.choices[0]?.finish_reason === "abort") stopped = true;
                }
            }
        }
        catch (err) {
            if (err.name === "AbortError") stopped = true;
            else {
                console.error(err);
                setChatError(`No pude responder: ${err.message || "error desconocido"}.`);
            }
        }
        finally {
            chatAbortRef.current = null;
            setChatStreaming(null);
        }
        reply = fixWeekdays(reply, new Date());
        if (reply.trim()) setChat(h => [...h, { role: "assistant", content: reply.trim(), ...(stopped && { stopped: true }) }]);
        else if (stopped) setChat(h => [...h, { role: "assistant", content: "…", stopped: true }]);
    };

    // Keep the latest message in view while it's written, unless the user scrolled up to read
    const chatLength = chat.length;
    useEffect(() => {
        const el = split ? (chatOpen ? chatRef.current : null) : bodyRef.current;
        if (!el || (chatLength === 0 && chatStreaming == null)) return;
        const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
        const lastIsUser = chat.at(-1)?.role === "user";
        if (nearBottom || (lastIsUser && chatStreaming === "")) el.scrollTo({ top: el.scrollHeight });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chatLength, chatStreaming]);

    // Stop a reply in progress when the dialog closes
    useEffect(() => {
        if (!open) chatAbortRef.current?.abort();
    }, [open]);

    // Free Ollama's memory when the coach closes, once nothing is running (an analysis
    // keeps going after closing: the model is freed when it ends). Reopening reloads it
    // in a few seconds.
    useEffect(() => {
        if (!open && !busy && !commenting && usedOllamaRef.current) {
            unloadOllamaModel(usedOllamaRef.current);
            usedOllamaRef.current = null;
        }
    }, [open, busy, commenting]);

    // On open, show the rule-based metrics. An analysis (and its chat) is kept while
    // the routes stay the same; they're recomputed when routes were added, edited or deleted,
    // or on another day (today's session and the plan's progress depend on the date).
    useEffect(() => {
        const stale = phase === "idle" || preparedRoutesRef.current !== routes || (ruleMetrics && !isSameDay(ruleMetrics.now, new Date()));
        if (open && stale && !busy) prepare();
        // Ollama may have been opened (or closed) since the last check
        else if (open && phase === "ready") {
            // The weight used to estimate FTP may have changed in a route's detail
            setRuleMetrics(buildCoachRequest(routes, { weights: loadPowerSettings(), profile })?.ruleMetrics ?? null);
            checkOllama();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    // Left open overnight: update today's session and the plan's progress when coming
    // back. An analysis on screen isn't discarded; it's updated when the coach reopens.
    useEffect(() => {
        if (!open || phase !== "ready") return;
        const refresh = () => {
            if (document.visibilityState === "visible" && ruleMetrics && !isSameDay(ruleMetrics.now, new Date())) {
                setRuleMetrics(buildCoachRequest(routes, { weights: loadPowerSettings(), profile })?.ruleMetrics ?? null);
            }
        };
        document.addEventListener("visibilitychange", refresh);
        window.addEventListener("focus", refresh);
        return () => {
            document.removeEventListener("visibilitychange", refresh);
            window.removeEventListener("focus", refresh);
        };
    }, [open, phase, ruleMetrics, routes, profile]);

    // Show the latest message when the chat panel is expanded
    useEffect(() => {
        if (chatOpen) chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight });
    }, [chatOpen]);

    const requirements = metrics ? dataRequirements(metrics) : null;
    const showHrCta = Boolean(metrics && !metrics.hrMaxReliable && !profile.maxHeartRate);
    const showSections = phase === "analyzing" || phase === "done";
    const chatPlaceholder = phase === "error"
        ? "El chat necesita un análisis completo. Reintenta el análisis para conversar con el coach."
        : phase === "ready" || phase === "idle"
            ? "Pide el análisis del coach con “Analizar con IA” y luego conversa con él sobre tus datos."
            : "Podrás conversar con el coach cuando termine el análisis.";
    const errorCard = phase === "error" && (
        <Card borderColor="red.muted" bg="red.subtle">
            <HStack gap={2} color="red.fg" justify="space-between" wrap="wrap">
                <HStack gap={2}>
                    <LuTriangleAlert />
                    <Text fontSize="sm">{errorMsg}</Text>
                </HStack>
                {metrics && (
                    <Button size="xs" variant="outline" onClick={() => runAnalysis()}>
                        <LuRefreshCw /> Reintentar
                    </Button>
                )}
            </HStack>
        </Card>
    );
    const canChat = phase === "done" && Boolean(requestRef.current) && (Object.keys(sections).length > 0 || Boolean(rawText));

    return (
        <Dialog.Root open={open} onOpenChange={onOpenChange} size="full" closeOnInteractOutside={false} closeOnEscape={false}>
            <Dialog.Positioner>
                <Dialog.Content h="100dvh" maxH="100dvh" overflow="hidden" display="flex" flexDir="column">
                    <Dialog.Header borderBottomWidth="1px" py={3} display="flex" justifyContent="space-between" alignItems="center" gap={3}>
                        <HStack gap={3}>
                            <Box p={2} rounded="md" bg="purple.subtle" color="purple.fg"><LuBrain /></Box>
                            <VStack align="start" gap={0}>
                                <Dialog.Title>AI Coach</Dialog.Title>
                                {provider && (
                                    <HStack gap={1} fontSize="xs" color="fg.subtle">
                                        <LuCpu />
                                        <Text truncate maxW={{ base: "40vw", md: "md" }} title={provider.note}>
                                            {provider.name} · {provider.model}{provider.note && ` (${provider.note})`}
                                        </Text>
                                    </HStack>
                                )}
                            </VStack>
                        </HStack>
                        <HStack gap={2}>
                            <Button size="xs" variant={view === "profile" ? "subtle" : "ghost"} onClick={() => setView(v => (v === "profile" ? "analysis" : "profile"))} disabled={busy} aria-label="Perfil del deportista">
                                <LuUserCog /> <Box as="span" display={{ base: "none", sm: "inline" }}>Perfil</Box>
                            </Button>
                            <Button size="xs" variant={view === "ollama" ? "subtle" : "ghost"} onClick={() => setView(v => (v === "ollama" ? "analysis" : "ollama"))} disabled={busy} aria-label="Configurar Ollama">
                                <LuServer /> <Box as="span" display={{ base: "none", sm: "inline" }}>Ollama</Box>
                            </Button>
                            <Dialog.CloseTrigger asChild position="static">
                                {/* Closing doesn't stop an analysis in progress: it's still there when you come back */}
                                <CloseButton size="sm" />
                            </Dialog.CloseTrigger>
                        </HStack>
                    </Dialog.Header>

                    <Dialog.Body p={0} flex="1" minH={0} display="flex" overflow="hidden">
                        <Flex direction="column" flex="1" minW={0}>
                            {view === "analysis" && metrics && (
                                <Box borderBottomWidth="1px" px={6}>
                                    <Tabs.Root
                                        value={tab}
                                        onValueChange={(e) => { setTab(e.value); bodyRef.current?.scrollTo({ top: 0 }); }}
                                        variant="line"
                                        colorPalette="purple"
                                        size="sm"
                                        maxW="3xl"
                                        mx="auto"
                                    >
                                        <Tabs.List borderBottomWidth={0}>
                                            <Tabs.Trigger value="summary"><LuLayoutDashboard /> Resumen</Tabs.Trigger>
                                            <Tabs.Trigger value="coach">
                                                <LuSparkles /> <Box as="span" display={{ base: "none", sm: "inline" }}>Análisis del coach</Box><Box as="span" display={{ base: "inline", sm: "none" }}>Análisis</Box>
                                                {(phase === "loading" || phase === "analyzing") && <Spinner size="xs" />}
                                            </Tabs.Trigger>
                                            {weekPlan && (
                                                <Tabs.Trigger value="planner"><LuCalendarDays /> <Box as="span" display={{ base: "none", sm: "inline" }}>Plan de 7 días</Box><Box as="span" display={{ base: "inline", sm: "none" }}>7 días</Box>
                                                </Tabs.Trigger>
                                            )}
                                        </Tabs.List>
                                    </Tabs.Root>
                                </Box>
                            )}
                            <Box ref={bodyRef} flex="1" overflowY="auto" px={6} py={5}>
                                <Box maxW="3xl" mx="auto">
                                    {view === "profile" ? (
                                        <CoachProfileForm
                                            profile={profile}
                                            estimates={ruleMetrics && { maxHr: ruleMetrics.hrMaxEstimate?.value, ftp: ruleMetrics.ftpEstimate?.value }}
                                            onSave={handleSaveProfile}
                                            onCancel={() => setView("analysis")}
                                        />
                                    ) : view === "ollama" ? (
                                        <OllamaSettingsForm
                                            settings={ollamaSettings}
                                            onSave={handleSaveOllama}
                                            onCancel={() => setView("analysis")}
                                        />
                                    ) : tab === "planner" && weekPlan && ruleMetrics ? (
                                        <WeekPlanner
                                            plan={weekPlan}
                                            metrics={ruleMetrics}
                                            profile={profile}
                                            coachText={phase === "done" && analyzedPlan?.start === weekPlan.start && sameWeek(analyzedPlan.week, weekPlan.week) ? coachWeekText(sections.plan, 1) : null}
                                            commentFor={commentFor}
                                            onChange={changeWeekPlan}
                                            onEditProfile={() => setView("profile")}
                                        />
                                    ) : tab === "summary" || !metrics ? (
                                        // Rule-based metrics: instant, no model
                                        <VStack align="stretch" gap={4}>
                                            {metrics && <RecoveryCard recovery={metrics.recovery} today={metrics.today} last={metrics.last} />}
                                            {weekPlan && ruleMetrics && <LastSessionCard plan={weekPlan} m={ruleMetrics} commentFor={commentFor} onOpenPlan={() => setTab("planner")} />}
                                            {metrics && <MetricsGrid m={metrics} />}
                                            {metrics && <FitnessGrid m={metrics} />}
                                            {metrics && split && phase !== "error" && (
                                                <HStack justify="space-between" gap={3} p={3} rounded="md" borderWidth="1px" borderColor="purple.muted" bg="purple.subtle" wrap="wrap">
                                                    <Text fontSize="sm">
                                                        {phase === "ready"
                                                            ? "La IA puede explicarte estas métricas y proponerte un plan para las próximas 2 semanas."
                                                            : phase === "done" ? "El análisis del coach está listo." : "El coach está analizando tus datos…"}
                                                    </Text>
                                                    <Button size="xs" colorPalette="purple" variant={phase === "ready" ? "solid" : "outline"} onClick={() => setTab("coach")}>
                                                        <LuSparkles /> {phase === "ready" ? "Ir al análisis" : "Ver análisis"}
                                                    </Button>
                                                </HStack>
                                            )}
                                            {requirements && (
                                                <RequirementsCard requirements={requirements} showHrCta={showHrCta} onEditProfile={() => setView("profile")} />
                                            )}

                                            {!metrics && errorCard}
                                            {phase === "idle" && (
                                                <VStack gap={3}>
                                                    <Skeleton h="120px" w="full" rounded="lg" />
                                                    <Skeleton h="70px" w="full" rounded="lg" />
                                                </VStack>
                                            )}
                                        </VStack>
                                    ) : (
                                        // AI analysis and everything about it
                                        <VStack align="stretch" gap={4}>
                                            {phase === "ready" && (
                                                <Card borderColor="purple.muted">
                                                    <Text fontSize="sm" color="fg.muted" mb={3}>
                                                        La IA revisa estas métricas y te explica tu carga, tu recuperación y tu tendencia, con un plan para las
                                                        próximas 2 semanas. Después puedes conversar con el coach sobre el análisis.
                                                    </Text>
                                                    <OllamaNotice
                                                        settings={ollamaSettings}
                                                        status={ollamaStatus}
                                                        onAnalyze={() => runAnalysis()}
                                                        onBrowser={() => runAnalysis(profile, { browser: true })}
                                                        onRecheck={() => checkOllama()}
                                                        onSettings={() => setView("ollama")}
                                                    />
                                                </Card>
                                            )}

                                            {phase === "loading" && (
                                                <Card>
                                                    <HStack gap={2} mb={3} color="fg.muted">
                                                        <Spinner size="sm" />
                                                        <Text fontSize="sm" fontWeight="medium">
                                                            {isCached ? "Cargando el modelo" : "Descargando el modelo (solo la primera vez)"}
                                                        </Text>
                                                    </HStack>
                                                    <Progress.Root value={progress} size="sm">
                                                        <Progress.Track borderRadius="full">
                                                            <Progress.Range />
                                                        </Progress.Track>
                                                    </Progress.Root>
                                                    <Text fontSize="xs" color="fg.muted" mt={2}>{progressText}</Text>
                                                    <Text fontSize="xs" color="fg.subtle" mt={1}>
                                                        ~2.3 GB, quedan guardados en tu navegador
                                                    </Text>
                                                </Card>
                                            )}

                                            {showSections && (
                                                <VStack align="stretch" gap={3}>
                                                    {/* The tab already names the section: only the status or the re-run button */}
                                                    <HStack justify="flex-end" minH="6">
                                                        {phase === "analyzing" && (
                                                            <HStack gap={2} fontSize="xs" color="fg.muted">
                                                                <Spinner size="xs" />
                                                                <Text>{fixingPlan || "Analizando..."}</Text>
                                                            </HStack>
                                                        )}
                                                        {phase === "done" && (
                                                            <Button size="xs" variant="ghost" onClick={() => runAnalysis()} disabled={chatBusy} title="Generar un análisis nuevo (reinicia el chat)">
                                                                <LuRefreshCw /> Volver a analizar
                                                            </Button>
                                                        )}
                                                    </HStack>
                                                    {rawText ? (
                                                        <Card>
                                                            <Text fontSize="sm" lineHeight="tall" whiteSpace="pre-wrap">{rawText}</Text>
                                                        </Card>
                                                    ) : (
                                                        SECTIONS
                                                            // When done, hide sections the model left empty
                                                            .filter(s => phase !== "done" || sections[s.key]?.trim())
                                                            .map(s => <SectionCard key={s.key} section={s} text={sections[s.key]?.trim()} />)
                                                    )}
                                                </VStack>
                                            )}

                                            {phase === "done" && planFallback && (
                                                <HStack gap={2} fontSize="xs" color="fg.muted">
                                                    <LuInfo />
                                                    <Text>El plan del modelo no sumaba las horas indicadas, así que se muestra el plan calculado por las reglas.</Text>
                                                </HStack>
                                            )}

                                            {phase === "done" && planIssues.length > 0 && (
                                                <HStack align="start" gap={2} p={3} rounded="md" bg="orange.subtle" color="orange.fg" fontSize="xs">
                                                    <Box mt="2px"><LuTriangleAlert /></Box>
                                                    <Text>
                                                        El plan no cuadra con las pautas calculadas ({planIssues.join("; ")}). Usa como referencia
                                                        semana 1 = {metrics.plan.week1Hours} h, semana 2 = {metrics.plan.week2Hours} h y máximo{" "}
                                                        {metrics.plan.hardSessionsPerWeek} {metrics.plan.hardSessionsPerWeek === 1 ? "sesión intensa" : "sesiones intensas"} por semana.
                                                    </Text>
                                                </HStack>
                                            )}

                                            {phase === "done" && unverified.length > 0 && (
                                                <HStack align="start" gap={2} p={3} rounded="md" bg="orange.subtle" color="orange.fg" fontSize="xs">
                                                    <Box mt="2px"><LuTriangleAlert /></Box>
                                                    <Text>
                                                        Estos números no aparecen en tus datos y el modelo podría haberlos inventado:{" "}
                                                        {unverified.map(u => `${u.value} (${u.section})`).join(", ")}
                                                    </Text>
                                                </HStack>
                                            )}

                                            {phase === "done" && isProfileEmpty(profile) && (
                                                <HStack gap={2} fontSize="sm" color="fg.muted" wrap="wrap">
                                                    <Text>Para un plan a tu medida, agrega tu objetivo y disponibilidad.</Text>
                                                    <Button size="xs" variant="plain" colorPalette="purple" px={0} onClick={() => setView("profile")}>
                                                        Completar perfil
                                                    </Button>
                                                </HStack>
                                            )}

                                            {canChat && !split && (
                                                <Box borderTopWidth="1px" pt={5} mt={2}>
                                                    <CoachChatMessages
                                                        messages={chat}
                                                        streaming={chatStreaming}
                                                        error={chatError}
                                                        suggestions={suggestedQuestions(metrics, requirements)}
                                                        onSuggestion={sendChat}
                                                        disabled={chatBusy}
                                                    />
                                                </Box>
                                            )}

                                            {errorCard}
                                        </VStack>
                                    )}
                                </Box>
                            </Box>

                            {/* Narrow screens: chat box, or the analyze button, always at hand */}
                            {view === "analysis" && !split && ((canChat && tab === "coach") || phase === "ready") && (
                                <Box borderTopWidth="1px" px={6} py={3}>
                                    <HStack w="full" maxW="3xl" mx="auto" gap={2} align="end">
                                        {phase === "ready" ? (
                                            <Button size="sm" colorPalette="purple" ml="auto" onClick={() => runAnalysis()}>
                                                <LuSparkles /> Analizar con IA
                                            </Button>
                                        ) : (
                                            <Box flex="1">
                                                <CoachChatComposer onSend={sendChat} onStop={stopChat} busy={chatBusy} />
                                            </Box>
                                        )}
                                    </HStack>
                                </Box>
                            )}
                        </Flex>

                        {split && view === "analysis" && (chatOpen ? (
                            <Flex as="aside" aria-label="Chat con el coach" direction="column" w={{ lg: "400px", xl: "460px" }} flexShrink={0} borderLeftWidth="1px" bg="bg.subtle" minH={0}>
                                <HStack justify="space-between" px={5} pt={4} pb={2}>
                                    <CoachChatHeader />
                                    <IconButton size="xs" variant="ghost" aria-label="Retraer chat" title="Retraer chat" onClick={toggleChat}>
                                        <LuPanelRightClose />
                                    </IconButton>
                                </HStack>
                                <Box ref={chatRef} flex="1" overflowY="auto" px={5} pb={5} pt={2}>
                                    {canChat ? (
                                        <CoachChatMessages
                                            hideHeader
                                            messages={chat}
                                            streaming={chatStreaming}
                                            error={chatError}
                                            suggestions={suggestedQuestions(metrics, requirements)}
                                            onSuggestion={sendChat}
                                            disabled={chatBusy}
                                        />
                                    ) : (
                                        <Text fontSize="sm" color="fg.muted">{chatPlaceholder}</Text>
                                    )}
                                </Box>
                                <Box borderTopWidth="1px" px={4} py={3}>
                                    <CoachChatComposer
                                        onSend={sendChat}
                                        onStop={stopChat}
                                        busy={chatBusy}
                                        disabled={!canChat}
                                        placeholder={canChat ? undefined : "Primero pide el análisis…"}
                                    />
                                </Box>
                            </Flex>
                        ) : (
                            <VStack as="aside" aria-label="Chat con el coach (retraído)" w="14" flexShrink={0} borderLeftWidth="1px" bg="bg.subtle" py={3} gap={3}>
                                <IconButton size="sm" variant="ghost" aria-label="Expandir chat" title="Expandir chat" onClick={toggleChat}>
                                    <LuPanelRightOpen />
                                </IconButton>
                                <Box position="relative" color="fg.muted" cursor="pointer" onClick={toggleChat} title="Expandir chat">
                                    <LuMessagesSquare />
                                    {chatBusy ? (
                                        <Spinner size="xs" position="absolute" top="-2" right="-3" color="purple.fg" />
                                    ) : chat.length > 0 && (
                                        <Badge size="xs" colorPalette="purple" variant="solid" rounded="full" position="absolute" top="-2" right="-3">
                                            {chat.filter(m => m.role === "assistant").length}
                                        </Badge>
                                    )}
                                </Box>
                                <Text fontSize="xs" color="fg.muted" style={{ writingMode: "vertical-rl" }} cursor="pointer" onClick={toggleChat}>
                                    Conversa con el coach
                                </Text>
                            </VStack>
                        ))}
                    </Dialog.Body>
                </Dialog.Content>
            </Dialog.Positioner>
        </Dialog.Root>
    );
};

export default AICoachDialog;
