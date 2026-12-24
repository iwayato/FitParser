import { useState } from "react";
import { Box, Button, HStack, VStack, Stack, Text, Badge, NativeSelect } from "@chakra-ui/react";
import { addDays, format, isBefore, startOfDay } from "date-fns";
import { es } from "date-fns/locale";
import { LuCalendarDays, LuCalendarPlus, LuRotateCcw, LuTriangleAlert, LuCircleCheck, LuInfo, LuSparkles } from "react-icons/lu";
import {
    dayName, assignDays, describeSession, weekWarnings, riddenByDay, weekLabel, weekToIcs,
    loadWeekEdits, saveWeekEdits, clearWeekEdits, parseTrainingDays,
} from "../utils/weekPlanner";

const KIND = {
    larga: { label: "Larga", palette: "blue" },
    intensa: { label: "Intensa", palette: "orange" },
    suave: { label: "Suave", palette: "green" },
};

const fmtMinutes = (m) => {
    const h = Math.floor(m / 60);
    const min = Math.round(m % 60);
    return h ? `${h} h${min ? ` ${min} min` : ""}` : `${min} min`;
};

function downloadIcs(start, week, opts) {
    const blob = new Blob([weekToIcs(start, week, opts)], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `plan-7-dias-${format(start, "yyyy-MM-dd")}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Day-by-day plan for the 7 days after the analysis.
 * @param {Object} props.plan - { start, split, hours, taken, before } from the dialog
 * @param {Object} props.metrics - computeTrainingMetrics output (hrMax, today)
 * @param {Array} props.routes - to show what was already ridden that week
 * @param {Object} props.profile - coach profile (training days)
 * @param {string} [props.coachText] - what the AI analysis said about this week
 * @param {Function} props.onWeekChange - (week) => void, the plan the chat should know
 * @param {Function} props.onEditProfile
 */
export default function WeekPlanner({ plan, metrics, routes, profile, coachText, onWeekChange, onEditProfile }) {
    const { start, split, hours, taken, before } = plan;
    const preferredDays = parseTrainingDays(profile.trainingDays);
    const auto = () => assignDays(split, preferredDays, { start, before });
    const [week, setWeek] = useState(() => loadWeekEdits(start, split) ?? auto());
    const [edited, setEdited] = useState(() => loadWeekEdits(start, split) !== null);

    const hrOpts = { hrMax: metrics.hrMaxReliable ? metrics.opts?.hrMax : null };
    const warnings = weekWarnings(week, start);
    const ridden = riddenByDay(routes, start);
    const today = startOfDay(new Date());
    const hardCount = split.filter(s => s.kind === "intensa").length;

    const update = (next) => {
        setWeek(next);
        setEdited(true);
        saveWeekEdits(start, split, next);
        onWeekChange?.(next);
    };

    // Move a day's session to another day; whatever was there takes its place
    const move = (from, to) => {
        if (from === to) return;
        const next = [...week];
        [next[from], next[to]] = [next[to], next[from]];
        update(next);
    };

    const reset = () => {
        const next = auto();
        clearWeekEdits();
        setWeek(next);
        setEdited(false);
        onWeekChange?.(next);
    };

    return (
        <VStack align="stretch" gap={4}>
            <Box borderWidth="1px" rounded="lg" p={4} bg="bg.panel">
                <HStack justify="space-between" align="start" gap={3} wrap="wrap">
                    <VStack align="start" gap={1}>
                        <HStack gap={2}>
                            <Box color="purple.fg"><LuCalendarDays /></Box>
                            <Text fontWeight="semibold">Del {weekLabel(start)}</Text>
                        </HStack>
                        <Text fontSize="sm" color="fg.muted">
                            {hours} h en {split.length} {split.length === 1 ? "sesión" : "sesiones"}
                            {hardCount ? `, ${hardCount} ${hardCount === 1 ? "intensa" : "intensas"}` : ", sin intensidad"}, según la semana 1 del plan del coach
                            {taken ? ` (sin la sesión de hoy: ${describeSession(taken, hrOpts).title.toLowerCase()})` : ""}.
                        </Text>
                    </VStack>
                    <HStack gap={2}>
                        {edited && (
                            <Button size="xs" variant="ghost" onClick={reset} title="Volver a la distribución sugerida">
                                <LuRotateCcw /> Restablecer
                            </Button>
                        )}
                        <Button size="xs" variant="outline" onClick={() => downloadIcs(start, week, hrOpts)} title="Descarga un archivo .ics para tu calendario">
                            <LuCalendarPlus /> Agregar al calendario
                        </Button>
                    </HStack>
                </HStack>

                {!preferredDays.length && (
                    <HStack gap={2} mt={3} fontSize="xs" color="fg.muted" wrap="wrap">
                        <LuInfo />
                        <Text>
                            {profile.trainingDays
                                ? `No pude leer tus días de entrenamiento ("${profile.trainingDays}"); usa algo como "mar, jue, sáb".`
                                : "Ubiqué las sesiones en días típicos."}
                        </Text>
                        <Button size="xs" variant="plain" colorPalette="purple" px={0} h="auto" onClick={onEditProfile}>
                            {profile.trainingDays ? "Corregir en el perfil" : "Elige tus días en el perfil"}
                        </Button>
                    </HStack>
                )}

                {coachText && (
                    <HStack align="start" gap={2} mt={3} p={3} rounded="md" bg="purple.subtle" fontSize="sm">
                        <Box mt="3px" color="purple.fg"><LuSparkles /></Box>
                        <Text><Text as="span" fontWeight="semibold">El coach dijo para su semana 1 (desde hoy): </Text>{coachText}</Text>
                    </HStack>
                )}
            </Box>

            {warnings.map(w => (
                <HStack key={w} align="start" gap={2} p={3} rounded="md" bg="orange.subtle" color="orange.fg" fontSize="xs">
                    <Box mt="2px"><LuTriangleAlert /></Box>
                    <Text>{w}</Text>
                </HStack>
            ))}

            <VStack align="stretch" gap={2} as="ol" listStyleType="none" aria-label="Plan día por día">
                {week.map((s, d) => {
                    const date = addDays(start, d);
                    const past = isBefore(date, today) || +date === +today;
                    const info = s && describeSession(s, hrOpts);
                    return (
                        <HStack
                            as="li"
                            key={d}
                            align="start"
                            gap={4}
                            p={3}
                            rounded="lg"
                            borderWidth="1px"
                            bg={s ? "bg.panel" : "bg.subtle"}
                            borderStyle={s ? "solid" : "dashed"}
                        >
                            <VStack gap={0} w="12" flexShrink={0} align="center">
                                <Text fontSize="xs" color="fg.muted" textTransform="uppercase">{dayName(start, d).slice(0, 3)}</Text>
                                <Text fontSize="lg" fontWeight="semibold" lineHeight="short">{format(date, "d", { locale: es })}</Text>
                            </VStack>
                            {/* Narrow screens: the day picker goes under the session */}
                            <Stack direction={{ base: "column", sm: "row" }} align={{ base: "stretch", sm: "start" }} gap={{ base: 2, sm: 4 }} flex="1" minW={0}>
                                <VStack align="stretch" gap={1} flex="1" minW={0}>
                                    {s ? (
                                        <>
                                            <HStack gap={2} wrap="wrap">
                                                <Badge colorPalette={KIND[s.kind].palette} size="sm">{KIND[s.kind].label}</Badge>
                                                <Text fontWeight="medium">{info.title}</Text>
                                            </HStack>
                                            <Text fontSize="sm" color="fg.muted">{info.detail}</Text>
                                        </>
                                    ) : (
                                        <Text fontSize="sm" color="fg.muted" py={1}>Descanso</Text>
                                    )}
                                    {past && ridden[d] > 0 && (
                                        <HStack gap={1} fontSize="xs" color="green.fg">
                                            <LuCircleCheck />
                                            <Text>Registraste {fmtMinutes(ridden[d])}</Text>
                                        </HStack>
                                    )}
                                </VStack>
                                {s && (
                                    <NativeSelect.Root size="xs" w={{ base: "full", sm: "32" }} flexShrink={0}>
                                        <NativeSelect.Field
                                            aria-label={`Mover la sesión del ${dayName(start, d).toLowerCase()} a otro día`}
                                            title="Mover a otro día"
                                            value={d}
                                            onChange={(e) => move(d, Number(e.target.value))}
                                        >
                                            {week.map((other, i) => (
                                                // ⇄: that day has a session, they swap
                                                <option key={i} value={i}>{dayName(start, i)} {format(addDays(start, i), "d")}{i !== d && other ? " ⇄" : ""}</option>
                                            ))}
                                        </NativeSelect.Field>
                                        <NativeSelect.Indicator />
                                    </NativeSelect.Root>
                                )}
                            </Stack>
                        </HStack>
                    );
                })}
            </VStack>

            <Text fontSize="xs" color="fg.subtle">
                Las horas y el tipo de cada sesión salen de las reglas del coach (carga, recuperación y tu perfil).
                Puedes mover las sesiones; los cambios se guardan en este navegador.
            </Text>
        </VStack>
    );
}
