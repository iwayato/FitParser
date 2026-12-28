import { Box, Button, HStack, SimpleGrid, Spinner, Text, VStack } from "@chakra-ui/react";
import { LuCircleAlert, LuCircleCheck, LuCircleHelp, LuCircleX, LuSparkles, LuThumbsUp, LuTrendingUp } from "react-icons/lu";

const LEVEL = {
    ok: { Icon: LuCircleCheck, palette: "green", label: "Cumplida" },
    parcial: { Icon: LuCircleAlert, palette: "orange", label: "A medias" },
    falta: { Icon: LuCircleX, palette: "red", label: "No cumplida" },
    "sin datos": { Icon: LuCircleHelp, palette: "gray", label: "Sin datos" },
};

const VERDICT_PALETTE = { si: "green", parcial: "orange", no: "red" };

const Points = ({ title, items, icon, palette }) => (
    <Box>
        <HStack gap={1.5} color={`${palette}.fg`} fontSize="xs" fontWeight="semibold" mb={1}>
            {icon} <Text>{title}</Text>
        </HStack>
        <Box as="ul" pl={4} listStyleType="disc" fontSize="sm">
            {items.map(t => <Box as="li" key={t} mb={1}>{t}</Box>)}
        </Box>
    </Box>
);

const Point = ({ point, label }) => (
    <Box fontSize="sm">
        <Text>{label && <Text as="span" fontWeight="medium">{label} </Text>}{point.texto}</Text>
        <Box as="details" fontSize="xs" color="fg.muted">
            <Box as="summary" cursor="pointer" w="fit-content" _hover={{ color: "fg" }}>En qué se basa</Box>
            <Box as="ul" pl={4} listStyleType="disc">
                {point.hechos.map(h => <Box as="li" key={h}>{h}</Box>)}
            </Box>
        </Box>
    </Box>
);

/** The model's comment on the session (sessionCoach.js), on request. */
const AiComment = ({ state, onAsk, disabled }) => {
    if (state?.status === "loading") {
        return <HStack gap={2} fontSize="sm" color="fg.muted"><Spinner size="xs" /> <Text>El coach está revisando la sesión…</Text></HStack>;
    }
    if (state?.status === "done") {
        const { comentario, bien, mejorar } = state.comment;
        return (
            <VStack align="stretch" gap={2} p={3} rounded="md" bg="purple.subtle">
                <HStack gap={1.5} color="purple.fg" fontSize="xs" fontWeight="semibold"><LuSparkles /> <Text>Comentario del coach (IA)</Text></HStack>
                <Point point={comentario} />
                {bien.map(p => <Point key={p.texto} point={p} label="Bien:" />)}
                {mejorar.map(p => <Point key={p.texto} point={p} label="Para mejorar:" />)}
                <Text fontSize="xs" color="fg.muted">La IA puede equivocarse al interpretar. Si algo no coincide, vale la evaluación de arriba.</Text>
            </VStack>
        );
    }
    return (
        <VStack align="start" gap={1}>
            {state?.status === "error" && <Text fontSize="xs" color="orange.fg">{state.message}</Text>}
            <Button size="xs" variant="outline" onClick={onAsk} disabled={disabled}>
                <LuSparkles /> {state?.status === "error" ? "Reintentar" : "Pedir comentario al coach"}
            </Button>
        </VStack>
    );
};

/**
 * The coach's review of a session of the plan (sessionReview.js): goal met or not, what went well, what to improve.
 * comment: { state, onAsk, disabled } of the model's comment, or null to not offer it
 */
export default function SessionReview({ review, comment = null }) {
    const { verdict, headline, goals, good, improve } = review;
    return (
        <VStack align="stretch" gap={3} p={3} rounded="md" borderWidth="1px" borderColor={`${VERDICT_PALETTE[verdict]}.muted`}>
            <Text fontSize="sm" fontWeight="semibold" color={`${VERDICT_PALETTE[verdict]}.fg`}>{headline}</Text>
            <VStack align="stretch" gap={1}>
                {goals.map(g => {
                    const { Icon, palette, label } = LEVEL[g.level];
                    return (
                        <HStack key={g.label} align="start" gap={2} fontSize="xs">
                            <Box color={`${palette}.fg`} mt="2px" flexShrink={0} role="img" aria-label={label}><Icon /></Box>
                            <Text>
                                <Text as="span" fontWeight="medium">{g.label}:</Text> {g.actual ?? "sin datos"}
                                <Text as="span" color="fg.muted"> · meta: {g.target}</Text>
                            </Text>
                        </HStack>
                    );
                })}
            </VStack>
            <SimpleGrid columns={{ base: 1, md: improve.length ? 2 : 1 }} gap={3}>
                <Points title="Qué hiciste bien" items={good} icon={<LuThumbsUp />} palette="green" />
                {improve.length > 0 && <Points title="Qué puedes mejorar" items={improve} icon={<LuTrendingUp />} palette="orange" />}
            </SimpleGrid>
            {comment && <AiComment {...comment} />}
        </VStack>
    );
}
