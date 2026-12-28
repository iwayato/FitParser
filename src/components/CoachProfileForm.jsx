import { useState } from "react";
import { Box, Button, HStack, Input, SimpleGrid, Text, VStack } from "@chakra-ui/react";

const Field = ({ label, hint, children }) => (
    <VStack align="stretch" gap={1}>
        <Text fontSize="sm" fontWeight="medium">{label}</Text>
        {children}
        {hint && <Text fontSize="xs" color="fg.subtle">{hint}</Text>}
    </VStack>
);

/**
 * Athlete profile used by the AI coach: goal, availability and physiology.
 * estimates: { maxHr, ftp } calculated from the rides, used while the fields are empty
 */
const CoachProfileForm = ({ profile, estimates, onSave, onCancel }) => {
    const [draft, setDraft] = useState({
        ...profile,
        weeklyHours: profile.weeklyHours ?? "",
        maxHeartRate: profile.maxHeartRate ?? "",
        ftp: profile.ftp ?? "",
    });
    const set = (key) => (e) => setDraft(d => ({ ...d, [key]: e.target.value }));

    return (
        <VStack align="stretch" gap={4} py={2}>
            <Text fontSize="sm" color="fg.muted">
                El coach usa estos datos para ajustar su plan. Todo se guarda solo en este navegador.
            </Text>
            <Field label="Objetivo" hint='p. ej. "Gran fondo de 200 km" o "subir sin parar"'>
                <Input size="sm" value={draft.goal} onChange={set("goal")} maxLength={200} />
            </Field>
            <SimpleGrid columns={{ base: 1, sm: 2 }} gap={4}>
                <Field label="Fecha del objetivo">
                    <Input size="sm" type="date" value={draft.goalDate} onChange={set("goalDate")} />
                </Field>
                <Field label="Horas disponibles por semana">
                    <Input size="sm" type="number" min={0.5} max={40} step={0.5} value={draft.weeklyHours} onChange={set("weeklyHours")} />
                </Field>
                <Field label="FC máxima (lpm)" hint={`Solo si la mediste. Si la dejas vacía se usa la de tu dispositivo o la estimada con tus salidas${estimates?.maxHr ? ` (${estimates.maxHr} lpm)` : ""}`}>
                    <Input size="sm" type="number" min={120} max={230} value={draft.maxHeartRate} onChange={set("maxHeartRate")} />
                </Field>
                <Field label="FTP (W)" hint={`Solo si lo mediste. Si lo dejas vacío se estima con tus salidas${estimates?.ftp ? ` (~${estimates.ftp} W)` : ""}`}>
                    <Input size="sm" type="number" min={50} max={600} value={draft.ftp} onChange={set("ftp")} />
                </Field>
            </SimpleGrid>
            <Field label="Días en que puedes entrenar" hint='p. ej. "mar, jue, sáb, dom"'>
                <Input size="sm" value={draft.trainingDays} onChange={set("trainingDays")} maxLength={100} />
            </Field>
            <Box>
                <HStack justify="flex-end" gap={2}>
                    <Button size="sm" variant="ghost" onClick={onCancel}>Cancelar</Button>
                    <Button size="sm" onClick={() => onSave(draft)}>Guardar</Button>
                </HStack>
            </Box>
        </VStack>
    );
};

export default CoachProfileForm;
