import { useState } from "react";
import { Box, Button, HStack, IconButton, Spinner, Text, Textarea, VStack } from "@chakra-ui/react";
import { LuBrain, LuSend, LuSquare, LuMessagesSquare } from "react-icons/lu";

// Bold **text** inside a line
const inline = (text) =>
    text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
        part.startsWith("**") && part.endsWith("**")
            ? <Text as="span" key={i} fontWeight="semibold">{part.slice(2, -2)}</Text>
            : part
    );

const LIST_RE = /^\s*(?:[-*•]|\d+[.)])\s+/;

/** Minimal markdown for chat replies: paragraphs, bullet/numbered lists, headings and bold. */
const ChatText = ({ text }) => {
    const blocks = [];
    for (const line of text.split("\n")) {
        const last = blocks.at(-1);
        if (!line.trim()) { blocks.push({ type: "gap" }); continue; }
        if (LIST_RE.test(line)) {
            const item = line.replace(LIST_RE, "");
            if (last?.type === "list") last.items.push(item);
            else blocks.push({ type: "list", ordered: /^\s*\d/.test(line), items: [item] });
            continue;
        }
        blocks.push({ type: "p", text: line.replace(/^#{1,6}\s+/, "**").replace(/^(\*\*[^*]+)$/, "$1**") });
    }
    return (
        <VStack align="stretch" gap={1.5} fontSize="sm" lineHeight="tall">
            {blocks.filter((b, i, all) => b.type !== "gap" || (i > 0 && all[i - 1].type !== "gap")).map((b, i) => {
                if (b.type === "gap") return null;
                if (b.type === "list") {
                    return (
                        <Box as={b.ordered ? "ol" : "ul"} key={i} pl={5} listStyleType={b.ordered ? "decimal" : "disc"}>
                            {b.items.map((it, j) => <Box as="li" key={j} mb={0.5}>{inline(it)}</Box>)}
                        </Box>
                    );
                }
                return <Text key={i}>{inline(b.text)}</Text>;
            })}
        </VStack>
    );
};

const Bubble = ({ role, children }) =>
    role === "user" ? (
        <Box alignSelf="flex-end" maxW="85%" bg="purple.subtle" color="fg" px={3} py={2} rounded="lg" roundedBottomRight="sm">
            <Text fontSize="sm" whiteSpace="pre-wrap">{children}</Text>
        </Box>
    ) : (
        <HStack align="start" gap={2} maxW="100%">
            <Box p={1.5} rounded="md" bg="purple.subtle" color="purple.fg" fontSize="xs" flexShrink={0} mt={0.5}><LuBrain /></Box>
            <Box minW={0} flex="1">{children}</Box>
        </HStack>
    );

/**
 * The conversation (beside the analysis on wide screens, below it on narrow ones). `streaming` is the reply being written
 * (null when idle); suggestions are shown until the first message.
 */
export const CoachChatHeader = () => (
    <HStack gap={2}>
        <Box color="fg.muted"><LuMessagesSquare /></Box>
        <Text fontWeight="semibold">Conversa con el coach</Text>
    </HStack>
);

export const CoachChatMessages = ({ messages, streaming, error, suggestions, onSuggestion, disabled, hideHeader = false }) => (
    <VStack align="stretch" gap={3}>
        {!hideHeader && <CoachChatHeader />}
        {messages.length === 0 && streaming == null && (
            <VStack align="stretch" gap={2}>
                <Text fontSize="sm" color="fg.muted">
                    Pregúntale sobre tu análisis, tu plan o cualquier duda de entrenamiento. Conoce los datos de tus salidas.
                </Text>
                <HStack gap={2} wrap="wrap">
                    {suggestions.map(q => (
                        <Button key={q} size="xs" variant="outline" rounded="full" onClick={() => onSuggestion(q)} disabled={disabled}>
                            {q}
                        </Button>
                    ))}
                </HStack>
            </VStack>
        )}
        {messages.map((m, i) => (
            <Bubble key={i} role={m.role}>
                {m.role === "user" ? m.content : <ChatText text={m.content} />}
                {m.stopped && <Text fontSize="xs" color="fg.subtle" mt={1}>Respuesta detenida.</Text>}
            </Bubble>
        ))}
        {streaming != null && (
            <Bubble role="assistant">
                {streaming
                    ? <ChatText text={streaming} />
                    : <HStack gap={2} fontSize="sm" color="fg.muted" py={1}><Spinner size="xs" /><Text>Pensando…</Text></HStack>}
            </Bubble>
        )}
        {error && <Text fontSize="sm" color="red.fg">{error}</Text>}
    </VStack>
);

/** Message box: Enter sends, Shift+Enter adds a line. */
export const CoachChatComposer = ({ onSend, onStop, busy, disabled, placeholder = "Escribe tu pregunta…" }) => {
    const [text, setText] = useState("");
    const send = () => {
        const t = text.trim();
        if (!t || busy || disabled) return;
        onSend(t);
        setText("");
    };
    return (
        <HStack w="full" align="end" gap={2}>
            <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        send();
                    }
                }}
                placeholder={placeholder}
                aria-label="Mensaje para el coach"
                size="sm"
                rows={1}
                autoresize
                maxH="32"
                resize="none"
                disabled={disabled}
            />
            {busy ? (
                <IconButton size="sm" variant="outline" aria-label="Detener respuesta" onClick={onStop}>
                    <LuSquare />
                </IconButton>
            ) : (
                <IconButton size="sm" colorPalette="purple" aria-label="Enviar" onClick={send} disabled={disabled || !text.trim()}>
                    <LuSend />
                </IconButton>
            )}
        </HStack>
    );
};
