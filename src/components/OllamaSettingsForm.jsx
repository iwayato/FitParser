import { useEffect, useState } from "react";
import { Box, Button, Code, HStack, Input, NativeSelect, Spinner, Switch, Text, VStack } from "@chakra-ui/react";
import { LuCircleCheck, LuCircleX, LuPlugZap } from "react-icons/lu";
import { isTauri } from "@tauri-apps/api/core";
import { DEFAULT_OLLAMA_SETTINGS, listOllamaModels } from "../utils/ollamaClient";

const Field = ({ label, hint, children }) => (
    <VStack align="stretch" gap={1}>
        <Text fontSize="sm" fontWeight="medium">{label}</Text>
        {children}
        {hint && <Text fontSize="xs" color="fg.subtle">{hint}</Text>}
    </VStack>
);

const fmtSize = (bytes) => (bytes ? `${(bytes / 1e9).toFixed(1)} GB` : "");

// Ollama accepts localhost and the desktop app by default; any other origin must be allowed explicitly
const isAllowedOrigin = () => isTauri() || /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/.test(window.location.origin);

/** Ollama connection settings: server URL, model and whether to use it at all. */
const OllamaSettingsForm = ({ settings, onSave, onCancel }) => {
    const [draft, setDraft] = useState(settings);
    const [test, setTest] = useState({ state: "idle" }); // idle | testing | ok | error

    const runTest = async (url = draft.url) => {
        setTest({ state: "testing" });
        const res = await listOllamaModels(url.trim().replace(/\/+$/, ""));
        setTest(res.ok ? { state: "ok", models: res.models } : { state: "error", reason: res.reason });
    };

    // Check the saved server when the form opens
    useEffect(() => {
        runTest(settings.url);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const models = test.state === "ok" ? test.models : [];
    const modelInstalled = models.some(m => m.name === draft.model || m.name === `${draft.model}:latest`);

    return (
        <VStack align="stretch" gap={5} py={2}>
            <Text fontSize="sm" color="fg.muted">
                El coach usa un modelo de Ollama que corre en tu computador: tus datos no salen de tu equipo.
                Si Ollama está desactivado o no responde, se usa un modelo más pequeño dentro del navegador (WebLLM).
            </Text>

            <Switch.Root
                checked={draft.enabled}
                onCheckedChange={(e) => setDraft(d => ({ ...d, enabled: e.checked }))}
                colorPalette="purple"
            >
                <Switch.HiddenInput />
                <Switch.Control><Switch.Thumb /></Switch.Control>
                <Switch.Label fontSize="sm">Usar Ollama</Switch.Label>
            </Switch.Root>

            <Field label="Servidor" hint={`Por defecto ${DEFAULT_OLLAMA_SETTINGS.url}`}>
                <HStack>
                    <Input
                        size="sm"
                        value={draft.url}
                        onChange={(e) => setDraft(d => ({ ...d, url: e.target.value }))}
                        placeholder={DEFAULT_OLLAMA_SETTINGS.url}
                        disabled={!draft.enabled}
                    />
                    <Button size="sm" variant="outline" onClick={() => runTest()} disabled={!draft.enabled} loading={test.state === "testing"} flexShrink={0}>
                        <LuPlugZap /> Probar
                    </Button>
                </HStack>
            </Field>

            {draft.enabled && test.state === "ok" && (
                <HStack gap={2} fontSize="sm" color="green.fg">
                    <LuCircleCheck />
                    <Text>Conectado: {models.length} {models.length === 1 ? "modelo instalado" : "modelos instalados"}.</Text>
                </HStack>
            )}
            {draft.enabled && test.state === "testing" && (
                <HStack gap={2} fontSize="sm" color="fg.muted"><Spinner size="xs" /><Text>Conectando…</Text></HStack>
            )}
            {draft.enabled && test.state === "error" && (
                <Box p={3} rounded="md" bg="red.subtle" fontSize="sm">
                    <HStack gap={2} color="red.fg" mb={2}>
                        <LuCircleX />
                        <Text fontWeight="medium">Sin conexión con Ollama: {test.reason}.</Text>
                    </HStack>
                    <VStack align="stretch" gap={2} color="fg.muted" fontSize="xs">
                        <Text>Revisa que Ollama esté abierto, o inícialo con <Code size="sm">ollama serve</Code>.</Text>
                        {!isAllowedOrigin() && (
                            <Text>
                                Esta página no está en localhost, así que Ollama debe permitir su origen. En macOS:{" "}
                                <Code size="sm" wordBreak="break-all">launchctl setenv OLLAMA_ORIGINS "{window.location.origin}"</Code>{" "}
                                y luego reinicia Ollama.
                            </Text>
                        )}
                    </VStack>
                </Box>
            )}

            <Field
                label="Modelo"
                hint="Recomendado: qwen3:8b. Los modelos más grandes razonan mejor pero responden más lento."
            >
                {models.length > 0 ? (
                    <NativeSelect.Root size="sm" disabled={!draft.enabled}>
                        <NativeSelect.Field value={draft.model} onChange={(e) => setDraft(d => ({ ...d, model: e.target.value }))}>
                            {!modelInstalled && <option value={draft.model}>{draft.model} (no instalado)</option>}
                            {models.map(m => (
                                <option key={m.name} value={m.name}>
                                    {m.name}{m.parameterSize ? ` · ${m.parameterSize}` : ""}{m.size ? ` · ${fmtSize(m.size)}` : ""}
                                </option>
                            ))}
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                    </NativeSelect.Root>
                ) : (
                    <Input
                        size="sm"
                        value={draft.model}
                        onChange={(e) => setDraft(d => ({ ...d, model: e.target.value }))}
                        placeholder={DEFAULT_OLLAMA_SETTINGS.model}
                        disabled={!draft.enabled}
                    />
                )}
            </Field>
            {draft.enabled && test.state === "ok" && !modelInstalled && (
                <Text fontSize="xs" color="orange.fg">
                    Ese modelo no está instalado. Instálalo con <Code size="sm">ollama pull {draft.model}</Code> o elige otro.
                </Text>
            )}

            <HStack justify="space-between" gap={2}>
                <Button size="sm" variant="plain" px={0} color="fg.muted" onClick={() => setDraft(DEFAULT_OLLAMA_SETTINGS)}>
                    Restablecer
                </Button>
                <HStack gap={2}>
                    <Button size="sm" variant="ghost" onClick={onCancel}>Cancelar</Button>
                    <Button size="sm" onClick={() => onSave(draft)}>Guardar</Button>
                </HStack>
            </HStack>
        </VStack>
    );
};

export default OllamaSettingsForm;
