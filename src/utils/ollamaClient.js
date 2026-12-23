// Client for a local Ollama server (http://localhost:11434 by default).
// Browsers treat localhost as a secure origin, so an HTTPS page can call it,
// provided Ollama allows this origin via OLLAMA_ORIGINS.
//
// Settings (server URL, model, on/off) are stored in localStorage and edited
// from the coach; the env vars only set the defaults.

export const OLLAMA_URL = import.meta.env.VITE_OLLAMA_URL || "http://localhost:11434";
export const OLLAMA_MODEL = import.meta.env.VITE_OLLAMA_MODEL || "qwen3:8b";

const SETTINGS_KEY = "ollamaSettings";

export const DEFAULT_OLLAMA_SETTINGS = {
    enabled: true,
    url: OLLAMA_URL,
    model: OLLAMA_MODEL,
};

export function sanitizeOllamaSettings(s = {}) {
    let url = String(s.url || "").trim().replace(/\/+$/, "");
    if (!/^https?:\/\/[^\s]+$/i.test(url)) url = DEFAULT_OLLAMA_SETTINGS.url;
    const model = String(s.model || "").trim().slice(0, 100) || DEFAULT_OLLAMA_SETTINGS.model;
    return { enabled: s.enabled !== false, url, model };
}

export function loadOllamaSettings() {
    // Node (coach-eval) has no localStorage: use the defaults
    if (typeof localStorage === "undefined") return { ...DEFAULT_OLLAMA_SETTINGS };
    try {
        return sanitizeOllamaSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {});
    } catch {
        return { ...DEFAULT_OLLAMA_SETTINGS };
    }
}

export function saveOllamaSettings(settings) {
    const clean = sanitizeOllamaSettings(settings);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(clean));
    return clean;
}

// Ollama names untagged models "name:latest"
const fullName = (model) => (model.includes(":") ? model : `${model}:latest`);

/**
 * Models installed on the server: { ok: true, models: [{ name, size, parameterSize }] }
 * or { ok: false, reason }. Never throws.
 */
export async function listOllamaModels(url = loadOllamaSettings().url, timeoutMs = 3000) {
    try {
        const res = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) return { ok: false, reason: `el servidor respondió HTTP ${res.status}` };
        const { models = [] } = await res.json();
        return {
            ok: true,
            models: models.map(m => ({
                name: m.name || m.model,
                size: m.size,
                parameterSize: m.details?.parameter_size,
            })),
        };
    }
    catch (err) {
        // Not running, blocked by CORS, or local network access denied: the browser can't tell which
        return { ok: false, reason: err?.name === "TimeoutError" ? "no respondió a tiempo" : "no se pudo conectar" };
    }
}

/**
 * Returns { available: true, model, url } if Ollama is enabled, reachable and has
 * the configured model; { available: false, reason } otherwise. Never throws.
 */
export async function detectOllama(settings = loadOllamaSettings(), timeoutMs = 1500) {
    if (!settings.enabled) return { available: false, reason: "desactivado en la configuración" };
    const res = await listOllamaModels(settings.url, timeoutMs);
    if (!res.ok) return { available: false, reason: res.reason };
    const wanted = fullName(settings.model);
    if (!res.models.some(m => m.name === wanted)) {
        return { available: false, reason: `no tiene el modelo "${settings.model}" (instálalo con: ollama pull ${settings.model})` };
    }
    return { available: true, model: settings.model, url: settings.url };
}

/**
 * Frees the model's memory right away instead of after Ollama's default 5 minutes
 * (an 8B model holds several GB of RAM/VRAM while loaded). Never throws.
 */
export async function unloadOllamaModel(settings = loadOllamaSettings()) {
    try {
        await fetch(`${settings.url}/api/generate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: settings.model, keep_alive: 0 }),
            keepalive: true, // still sent if the page is closing
        });
    }
    catch {
        // Not running: nothing to free
    }
}

/**
 * Streams a chat completion from Ollama. Calls onToken(fullTextSoFar) on each chunk.
 * Pass a JSON schema as `format` to get structured output, and an AbortSignal
 * as `signal` to stop it. Returns the full text.
 */
export async function streamOllamaChat(messages, { onToken, format, temperature = 0.3, maxTokens = 900, signal, settings = loadOllamaSettings() } = {}) {
    const res = await fetch(`${settings.url}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
            model: settings.model,
            messages,
            stream: true,
            think: false, // skip reasoning phase on thinking models (Qwen3, etc.)
            ...(format && { format }),
            options: {
                temperature,
                num_predict: maxTokens,
                num_ctx: 16384,
            },
        }),
    });

    if (!res.ok || !res.body) {
        const detail = await res.text().catch(() => "");
        throw new Error(`Ollama error ${res.status}: ${detail}`);
    }

    // Response is NDJSON: one JSON object per line
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";

    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop();
        for (const line of lines) {
            if (!line.trim()) continue;
            const data = JSON.parse(line);
            if (data.error) throw new Error(data.error);
            full += data.message?.content || "";
            onToken?.(stripThinking(full));
        }
    }

    return stripThinking(full);
}

// Defensive: remove <think>...</think> blocks in case the model emits them anyway
export function stripThinking(text) {
    return text.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trimStart();
}
