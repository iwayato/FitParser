import { useState } from "react";
import { Box, Button, HStack, VStack, Stack, Text, Badge, NativeSelect, Progress } from "@chakra-ui/react";
import { addDays, format } from "date-fns";
import { es } from "date-fns/locale";
import {
    LuCalendarDays, LuCalendarPlus, LuRotateCcw, LuTriangleAlert, LuCircle, LuCircleCheck, LuCircleAlert, LuCircleX,
    LuInfo, LuSparkles, LuBike, LuPlus,
} from "react-icons/lu";
import { dayName, describeSession, fmtH, weekWarnings, weekLabel, weekToIcs, parseTrainingDays } from "../utils/weekPlanner";
import { adjustWeek, createWeekPlan, EXTRA, pinRides, sameWeek, STATUS_LABEL, weekProgress, weekSuggestions } from "../utils/weekProgress";
import { minutesOf } from "../utils/trainingMetrics";
import { routeKey } from "../utils/routeStorage";
import { saveFile } from "../utils/saveFile";
import { toaster } from "./ui/toaster";
import SessionReview from "./SessionReview";

const KIND = {
    larga: { label: "Larga", palette: "blue" },
    intensa: { label: "Intensa", palette: "orange" },
    suave: { label: "Suave", palette: "green" },
};

const STATUS = {
    cumplida: { Icon: LuCircleCheck, palette: "green" },
    parcial: { Icon: LuCircleCheck, palette: "orange" },
    distinta: { Icon: LuCircleAlert, palette: "orange" },
    pendiente: { Icon: LuCircle, palette: "gray" },
    perdida: { Icon: LuCircleX, palette: "red" },
};

const AUTO = "auto";
const fmtMinutes = (m) => fmtH(m / 60);
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

async function downloadIcs(start, week, opts) {
    const blob = new Blob([weekToIcs(start, week, opts)], { type: "text/calendar;charset=utf-8" });
    try {
        await saveFile(blob, `plan-7-dias-${format(start, "yyyy-MM-dd")}.ics`);
    }
    catch (error) {
        console.error(error);
        toaster.create({ title: "No se pudo guardar el calendario", type: "error", duration: 4000 });
    }
}

/** A ride of the week and the session it counts for, which can be corrected. */
const RideRow = ({ route, assigned, week, start, onLink }) => (
    <Stack direction={{ base: "column", sm: "row" }} align={{ base: "stretch", sm: "center" }} justify="space-between" gap={2} fontSize="xs">
        <HStack gap={2} minW={0}>
            <Box color="fg.muted" flexShrink={0}><LuBike /></Box>
            <Text truncate>
                {route.routeName} · {format(new Date(route.summary.startTime), "EEE d", { locale: es })} · {fmtMinutes(minutesOf(route))}
            </Text>
        </HStack>
        <NativeSelect.Root size="xs" w={{ base: "full", sm: "44" }} flexShrink={0}>
            <NativeSelect.Field
                aria-label={`Sesión a la que corresponde ${route.routeName}`}
                title="Sesión a la que corresponde esta salida"
                value={assigned.id}
                onChange={(e) => onLink(route, e.target.value)}
            >
                {week.map((s, d) => s && (
                    <option key={s.id} value={s.id}>{KIND[s.kind].label} del {dayName(start, d).toLowerCase()}</option>
                ))}
                <option value={EXTRA}>Fuera del plan</option>
                {assigned.manual && <option value={AUTO}>Detectar automáticamente</option>}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
        </NativeSelect.Root>
    </Stack>
);

/** Why the rest of the week may need changes, and what would change. */
const SuggestionCard = ({ suggestions, plan, adjusted, start, onAdjust, onKeep }) => {
    const changes = adjusted.week.flatMap((s, d) => (sameWeek(s, plan.week[d]) ? [] : [{ d, s }]));
    return (
        <Box p={3} rounded="md" bg="orange.subtle" fontSize="sm">
            <HStack align="start" gap={2}>
                <Box mt="3px" color="orange.fg"><LuTriangleAlert /></Box>
                <VStack align="stretch" gap={2} flex="1" minW={0}>
                    {suggestions.map(s => <Text key={s.key}>{s.text}</Text>)}
                    {changes.length ? (
                        <Box>
                            <Text fontWeight="medium">Cambios que propongo:</Text>
                            {changes.map(({ d, s }) => (
                                <Text key={d} fontSize="xs">
                                    {dayName(start, d)} {format(addDays(start, d), "d")}: {plan.week[d] ? describeSession(plan.week[d]).title : "Descanso"} → {s ? describeSession(s).title : "Descanso"}
                                </Text>
                            ))}
                        </Box>
                    ) : <Text>No hace falta cambiar lo que queda del plan.</Text>}
                    <HStack gap={2} wrap="wrap">
                        {changes.length > 0 && <Button size="xs" colorPalette="purple" onClick={onAdjust}>Ajustar los días restantes</Button>}
                        <Button size="xs" variant="outline" onClick={onKeep}>{changes.length ? "Mantener el plan" : "Entendido"}</Button>
                    </HStack>
                </VStack>
            </HStack>
        </Box>
    );
};

/**
 * The saved 7-day plan as a checklist: the rides of the week check off its sessions.
 * @param {Object} props.plan - saved plan (weekProgress.js)
 * @param {Object} props.metrics - computeTrainingMetrics output, without the plan applied
 * @param {Object} props.profile - coach profile (training days)
 * @param {string} [props.coachText] - what the AI analysis said about this week
 * @param {Function} [props.commentFor] - (progress, day) => props of the model's comment on that day's session
 * @param {Function} props.onChange - (plan) => void, saves the plan
 * @param {Function} props.onEditProfile
 */
export default function WeekPlanner({ plan, metrics, profile, coachText, commentFor, onChange, onEditProfile }) {
    const [confirmNew, setConfirmNew] = useState(false);
    const { week } = plan;
    const progress = weekProgress(plan, metrics);
    const { start, today, ended, days } = progress;
    const preferredDays = parseTrainingDays(profile.trainingDays);
    const hrOpts = { hrMax: metrics.hrMaxReliable ? metrics.opts?.hrMax : null };

    const sessions = week.filter(Boolean);
    const hardCount = sessions.filter(s => s.kind === "intensa").length;
    const planned = sessions.reduce((sum, s) => sum + s.hours, 0);
    // Undoing moves can't take sessions back to days already gone
    const canReset = !ended && !sameWeek(week, plan.suggested) && plan.suggested.every((s, d) => d >= today || sameWeek(s, week[d]));
    const changeDays = (next) => onChange(pinRides({ ...plan, week: next }, progress, metrics));
    const suggestions = weekSuggestions(plan, progress, metrics, profile);
    const adjusted = suggestions.length ? adjustWeek(plan, progress, metrics, profile) : null;
    const warnings = ended ? [] : weekWarnings(week.map((s, d) => (d >= today ? s : null)), start);
    const count = (status) => days.filter(d => d?.status === status).length;

    // A session can go to a day still ahead. Swapping would send the other one to
    // this day, so a missed session can only take a rest day.
    const canMove = (from, to) => to === from || (to >= today && !days[to]?.rides.length && !(week[to] && from < today));
    const move = (from, to) => {
        if (from === to) return;
        const next = [...week];
        [next[from], next[to]] = [next[to], next[from]];
        changeDays(next);
    };
    const link = (route, value) => {
        const { [routeKey(route)]: _old, ...links } = plan.links;
        onChange({ ...plan, links: value === AUTO ? links : { ...links, [routeKey(route)]: value } });
    };
    const answered = [...plan.dismissed, ...suggestions.map(s => s.key)];
    const newPlan = () => {
        setConfirmNew(false);
        onChange(createWeekPlan(metrics, profile));
    };
    const rideRow = (route) => (
        <RideRow key={routeKey(route)} route={route} assigned={progress.assigned[routeKey(route)]} week={week} start={start} onLink={link} />
    );

    return (
        <VStack align="stretch" gap={4}>
            <Box borderWidth="1px" rounded="lg" p={4} bg="bg.panel">
                <HStack justify="space-between" align="start" gap={3} wrap="wrap">
                    <VStack align="start" gap={1}>
                        <HStack gap={2} wrap="wrap">
                            <Box color="purple.fg"><LuCalendarDays /></Box>
                            <Text fontWeight="semibold">Del {weekLabel(start)}</Text>
                            {ended && <Badge size="sm">Terminado</Badge>}
                        </HStack>
                        <Text fontSize="sm" color="fg.muted">
                            {fmtH(planned)} en {plural(sessions.length, "sesión", "sesiones")}
                            {hardCount ? `, ${plural(hardCount, "intensa", "intensas")}` : ", sin intensidad"}.
                        </Text>
                    </VStack>
                    {!ended && (
                        <HStack gap={2} wrap="wrap">
                            {canReset && (
                                <Button size="xs" variant="ghost" onClick={() => changeDays(plan.suggested)} title="Volver a la distribución sugerida">
                                    <LuRotateCcw /> Restablecer
                                </Button>
                            )}
                            <Button size="xs" variant="ghost" onClick={() => setConfirmNew(true)} title="Reemplazar este plan por uno nuevo">
                                <LuPlus /> Nuevo plan
                            </Button>
                            <Button size="xs" variant="outline" onClick={() => downloadIcs(start, week, hrOpts)} title="Descarga un archivo .ics para tu calendario">
                                <LuCalendarPlus /> Agregar al calendario
                            </Button>
                        </HStack>
                    )}
                </HStack>

                <Progress.Root value={progress.done} max={Math.max(1, progress.total)} size="sm" colorPalette="green" mt={3} aria-label="Avance del plan">
                    <HStack justify="space-between" fontSize="xs" color="fg.muted" mb={1}>
                        <Text>{progress.done} de {plural(progress.total, "sesión hecha", "sesiones hechas")}</Text>
                        <Text>{fmtMinutes(progress.riddenHours * 60)} pedaleados</Text>
                    </HStack>
                    <Progress.Track borderRadius="full"><Progress.Range /></Progress.Track>
                </Progress.Root>

                {confirmNew && !ended && (
                    <HStack gap={2} mt={3} p={3} rounded="md" bg="bg.subtle" fontSize="sm" wrap="wrap">
                        <Text flex="1" minW="48">Se reemplaza este plan y su avance. Tus rutas no se borran.</Text>
                        <Button size="xs" colorPalette="purple" onClick={newPlan}>Crear plan nuevo</Button>
                        <Button size="xs" variant="ghost" onClick={() => setConfirmNew(false)}>Cancelar</Button>
                    </HStack>
                )}

                {ended && (
                    <HStack gap={3} mt={3} p={3} rounded="md" bg="purple.subtle" fontSize="sm" wrap="wrap">
                        <Text flex="1" minW="48">
                            Terminaste estos 7 días: {["cumplida", "parcial", "distinta", "perdida"].filter(count)
                                .map(s => plural(count(s), STATUS_LABEL[s], { cumplida: "cumplidas", parcial: "parciales", distinta: "distintas", perdida: "no realizadas" }[s]))
                                .join(", ")}{progress.extras.length ? ` y ${plural(progress.extras.length, "salida", "salidas")} fuera del plan` : ""}.
                        </Text>
                        <Button size="sm" colorPalette="purple" onClick={newPlan}><LuPlus /> Crear el siguiente plan</Button>
                    </HStack>
                )}

                {!preferredDays.length && !ended && (
                    <HStack gap={2} mt={3} fontSize="xs" color="fg.muted" wrap="wrap">
                        <LuInfo />
                        <Text>
                            {profile.trainingDays
                                ? `No pude leer tus días de entrenamiento ("${profile.trainingDays}"); usa algo como "mar, jue, sáb".`
                                : "Ubiqué las sesiones en los días que mejor las separan."}
                        </Text>
                        <Button size="xs" variant="plain" colorPalette="purple" px={0} h="auto" onClick={onEditProfile}>
                            {profile.trainingDays ? "Corregir en el perfil" : "Elige tus días en el perfil"}
                        </Button>
                    </HStack>
                )}

                {coachText && !ended && (
                    <HStack align="start" gap={2} mt={3} p={3} rounded="md" bg="purple.subtle" fontSize="sm">
                        <Box mt="3px" color="purple.fg"><LuSparkles /></Box>
                        <Text><Text as="span" fontWeight="semibold">El coach dijo sobre este plan: </Text>{coachText}</Text>
                    </HStack>
                )}
            </Box>

            {suggestions.length > 0 && (
                <SuggestionCard
                    suggestions={suggestions}
                    plan={plan}
                    adjusted={adjusted}
                    start={start}
                    onAdjust={() => onChange({ ...adjusted, dismissed: answered })}
                    onKeep={() => onChange({ ...plan, dismissed: answered })}
                />
            )}

            {warnings.map(w => (
                <HStack key={w} align="start" gap={2} p={3} rounded="md" bg="orange.subtle" color="orange.fg" fontSize="xs">
                    <Box mt="2px"><LuTriangleAlert /></Box>
                    <Text>{w}</Text>
                </HStack>
            ))}

            <VStack align="stretch" gap={2} as="ol" listStyleType="none" aria-label="Plan día por día">
                {days.map((entry, d) => {
                    const date = addDays(start, d);
                    const s = entry?.session;
                    const info = s && describeSession(s, hrOpts);
                    const { Icon, palette } = STATUS[entry?.status] ?? {};
                    const extras = progress.extras.filter(x => x.day === d);
                    const isToday = d === today;
                    return (
                        <HStack
                            as="li"
                            key={d}
                            align="start"
                            gap={{ base: 3, sm: 4 }}
                            p={3}
                            rounded="lg"
                            borderWidth="1px"
                            bg={s ? "bg.panel" : "bg.subtle"}
                            borderStyle={s ? "solid" : "dashed"}
                            borderColor={isToday ? "purple.solid" : undefined}
                            aria-current={isToday ? "date" : undefined}
                        >
                            <VStack gap={0} w="12" flexShrink={0} align="center">
                                <Text fontSize="xs" color={isToday ? "purple.fg" : "fg.muted"} textTransform="uppercase">{isToday ? "Hoy" : dayName(start, d).slice(0, 3)}</Text>
                                <Text fontSize="lg" fontWeight="semibold" lineHeight="short">{format(date, "d", { locale: es })}</Text>
                            </VStack>
                            {s && <Box color={`${palette}.fg`} fontSize="xl" mt="1px" flexShrink={0} role="img" aria-label={`Sesión ${STATUS_LABEL[entry.status]}`}><Icon /></Box>}
                            <VStack align="stretch" gap={2} flex="1" minW={0}>
                                {/* Narrow screens: the day picker goes under the session */}
                                <Stack direction={{ base: "column", sm: "row" }} align={{ base: "stretch", sm: "start" }} gap={{ base: 2, sm: 4 }}>
                                    <VStack align="stretch" gap={1} flex="1" minW={0}>
                                        {s ? (
                                            <>
                                                <HStack gap={2} wrap="wrap">
                                                    <Badge colorPalette={KIND[s.kind].palette} size="sm">{KIND[s.kind].label}</Badge>
                                                    <Text fontWeight="medium">{info.title}</Text>
                                                    {entry.status !== "pendiente" && (
                                                        <Badge colorPalette={palette} size="sm" variant="outline">{capitalize(STATUS_LABEL[entry.status])}</Badge>
                                                    )}
                                                </HStack>
                                                {entry.rides.length ? (
                                                    <Text fontSize="sm" color="fg.muted">
                                                        Hiciste {fmtMinutes(entry.minutes)} de {fmtH(s.hours)}{entry.notes.length ? `: ${entry.notes.join(" y ")}` : ""}.
                                                    </Text>
                                                ) : <Text fontSize="sm" color="fg.muted">{info.detail}</Text>}
                                            </>
                                        ) : (
                                            <Text fontSize="sm" color="fg.muted" py={1}>Descanso</Text>
                                        )}
                                    </VStack>
                                    {s && !entry.rides.length && !ended && (
                                        <NativeSelect.Root size="xs" w={{ base: "full", sm: "32" }} flexShrink={0}>
                                            <NativeSelect.Field
                                                aria-label={`Mover la sesión del ${dayName(start, d).toLowerCase()} a otro día`}
                                                title="Mover a otro día"
                                                value={d}
                                                onChange={(e) => move(d, Number(e.target.value))}
                                            >
                                                {week.map((other, i) => canMove(d, i) && (
                                                    // ⇄: that day has a session, they swap
                                                    <option key={i} value={i}>{dayName(start, i)} {format(addDays(start, i), "d")}{i !== d && other ? " ⇄" : ""}</option>
                                                ))}
                                            </NativeSelect.Field>
                                            <NativeSelect.Indicator />
                                        </NativeSelect.Root>
                                    )}
                                </Stack>
                                {entry?.review && <SessionReview review={entry.review} comment={commentFor?.(progress, d)} />}
                                {entry?.rides.map(rideRow)}
                                {extras.map(x => rideRow(x.route))}
                            </VStack>
                        </HStack>
                    );
                })}
            </VStack>

            <Text fontSize="xs" color="fg.subtle">
                Las rutas que subes marcan la sesión de su día; si ese día era de descanso, la sesión sin hacer más parecida.
                Puedes corregirlo en cada salida. El plan se guarda en este navegador y no cambia si no lo pides.
            </Text>
        </VStack>
    );
}
