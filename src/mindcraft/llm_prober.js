/**
 * Engine-agnostic local LLM auto-prober & connection tester (Phase D1).
 *
 * Probes standard local OpenAI-compatible inference endpoints concurrently
 * (Ollama, LM Studio, llama-server, vLLM, plus optional custom base URL)
 * and tests chat + `json_schema` structured-output capability without ever
 * logging API keys.
 */

export const LOCAL_ENGINE_PRESETS = [
    {
        id: 'ollama',
        name: 'Ollama',
        api: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:11434/v1',
        modelsPath: '/models',
    },
    {
        id: 'lmstudio',
        name: 'LM Studio',
        api: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:1234/v1',
        modelsPath: '/models',
    },
    {
        id: 'llama-server',
        name: 'llama.cpp (llama-server)',
        api: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:8080/v1',
        modelsPath: '/models',
    },
    {
        id: 'vllm',
        name: 'vLLM / SGLang',
        api: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:8000/v1',
        modelsPath: '/models',
    },
];

function normalizeBaseUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
}

const BLOCKED_PROBE_HOSTS = new Set([
    '0.0.0.0',
    '::',
    '[::]',
    'metadata.google.internal',
    'metadata.goog',
    'instance-data',
]);

/**
 * Validate a user-supplied LLM endpoint URL to prevent SSRF against
 * non-HTTP(S) schemes and cloud/link-local metadata services (169.254.0.0/16, fe80::/10).
 */
export function validateProbeUrl(rawUrl) {
    const normalized = normalizeBaseUrl(rawUrl);
    if (!normalized) {
        return { ok: false, error: 'URL is required' };
    }
    let parsed;
    try {
        parsed = new URL(normalized);
    } catch {
        return { ok: false, error: 'Invalid URL format' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: `Unsupported URL protocol: ${parsed.protocol}` };
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
        !host ||
        BLOCKED_PROBE_HOSTS.has(host) ||
        host.startsWith('169.254.') ||
        /^fe[89ab][0-9a-f]:/.test(host) ||
        host.startsWith('::ffff:169.254.') ||
        host.startsWith('::ffff:a9fe:')
    ) {
        return { ok: false, error: `Blocked probe host: ${parsed.hostname}` };
    }
    return { ok: true, url: normalized };
}

async function fetchWithTimeout(url, options, timeoutMs, fetchImpl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    try {
        return await fetchImpl(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Probe a single OpenAI-compatible endpoint's `/models` route.
 */
export async function probeEndpoint(preset, { timeoutMs = 1500, fetchImpl = globalThis.fetch, apiKey = null } = {}) {
    const check = validateProbeUrl(preset.baseUrl);
    if (!check.ok) {
        return {
            id: preset.id,
            name: preset.name,
            api: preset.api || 'openai-compatible',
            baseUrl: normalizeBaseUrl(preset.baseUrl),
            status: 'offline',
            models: [],
            latencyMs: 0,
            error: check.error,
        };
    }
    const baseUrl = check.url;
    const modelsUrl = `${baseUrl}${preset.modelsPath || '/models'}`;
    const headers = { Accept: 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const t0 = Date.now();
    try {
        const res = await fetchWithTimeout(modelsUrl, { method: 'GET', headers }, timeoutMs, fetchImpl);
        const latencyMs = Date.now() - t0;
        if (!res.ok) {
            return {
                id: preset.id,
                name: preset.name,
                api: preset.api || 'openai-compatible',
                baseUrl,
                status: 'offline',
                models: [],
                latencyMs,
                error: `HTTP ${res.status}`,
            };
        }
        const json = await res.json().catch(() => ({}));
        const rawList = Array.isArray(json?.data)
            ? json.data
            : (Array.isArray(json?.models) ? json.models : []);
        const models = rawList
            .map((m) => (typeof m === 'string' ? m : (m?.id || m?.name || null)))
            .filter(Boolean);

        return {
            id: preset.id,
            name: preset.name,
            api: preset.api || 'openai-compatible',
            baseUrl,
            status: 'online',
            models,
            latencyMs,
            error: null,
        };
    } catch (err) {
        return {
            id: preset.id,
            name: preset.name,
            api: preset.api || 'openai-compatible',
            baseUrl,
            status: 'offline',
            models: [],
            latencyMs: Date.now() - t0,
            error: err?.name === 'AbortError' ? 'timeout' : (err?.message || 'unreachable'),
        };
    }
}

/**
 * Concurrently probe all standard local LLM engines (plus an optional custom URL).
 */
export async function probeLocalEngines({ customUrl = null, timeoutMs = 1500, fetchImpl = globalThis.fetch } = {}) {
    const targets = [...LOCAL_ENGINE_PRESETS];
    if (customUrl && typeof customUrl === 'string' && customUrl.trim()) {
        const normalized = normalizeBaseUrl(customUrl);
        if (!targets.some((t) => normalizeBaseUrl(t.baseUrl) === normalized)) {
            targets.push({
                id: 'custom',
                name: 'Custom OpenAI-Compatible',
                api: 'openai-compatible',
                baseUrl: normalized,
                modelsPath: '/models',
            });
        }
    }
    return Promise.all(targets.map((preset) => probeEndpoint(preset, { timeoutMs, fetchImpl })));
}

/**
 * Test live chat completion and optional `json_schema` structured-output support
 * against any OpenAI-compatible server URL.
 */
export async function testOpenAICompatibleConnection({
    baseUrl,
    model,
    apiKey = null,
    testJsonSchema = true,
    timeoutMs = 8000,
    fetchImpl = globalThis.fetch,
} = {}) {
    const check = validateProbeUrl(baseUrl);
    if (!check.ok) {
        return { ok: false, chatOk: false, jsonSchemaOk: false, error: check.error };
    }
    const normalized = check.url;
    if (!model || typeof model !== 'string') {
        return { ok: false, chatOk: false, jsonSchemaOk: false, error: 'model is required' };
    }

    const endpoint = `${normalized}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const t0 = Date.now();
    let chatReply = '';
    try {
        const res = await fetchWithTimeout(
            endpoint,
            {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    model,
                    messages: [{ role: 'user', content: 'Reply with OK.' }],
                    max_tokens: 16,
                    temperature: 0,
                }),
            },
            timeoutMs,
            fetchImpl
        );
        if (!res.ok) {
            const text = await res.text().catch(() => '');
            return {
                ok: false,
                chatOk: false,
                jsonSchemaOk: false,
                latencyMs: Date.now() - t0,
                error: `HTTP ${res.status}: ${text.slice(0, 160)}`.trim(),
            };
        }
        const data = await res.json();
        chatReply = data?.choices?.[0]?.message?.content ?? '';
    } catch (err) {
        return {
            ok: false,
            chatOk: false,
            jsonSchemaOk: false,
            latencyMs: Date.now() - t0,
            error: err?.name === 'AbortError' ? 'Request timed out' : (err?.message || String(err)),
        };
    }

    const latencyMs = Date.now() - t0;
    let jsonSchemaOk = false;
    let jsonSchemaNote = null;

    if (testJsonSchema) {
        try {
            const schemaRes = await fetchWithTimeout(
                endpoint,
                {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        model,
                        messages: [{ role: 'user', content: 'Return {"ok": true}' }],
                        max_tokens: 24,
                        temperature: 0,
                        response_format: {
                            type: 'json_schema',
                            json_schema: {
                                name: 'probe_schema',
                                strict: true,
                                schema: {
                                    type: 'object',
                                    properties: { ok: { type: 'boolean' } },
                                    required: ['ok'],
                                    additionalProperties: false,
                                },
                            },
                        },
                    }),
                },
                timeoutMs,
                fetchImpl
            );
            if (schemaRes.ok) {
                const schemaData = await schemaRes.json().catch(() => ({}));
                const content = schemaData?.choices?.[0]?.message?.content ?? '';
                const parsed = JSON.parse(content);
                jsonSchemaOk = typeof parsed?.ok === 'boolean';
                if (!jsonSchemaOk) jsonSchemaNote = 'Returned JSON did not match probe schema';
            } else {
                jsonSchemaNote = `HTTP ${schemaRes.status} (will auto-fallback to unconstrained mode)`;
            }
        } catch (err) {
            jsonSchemaNote = `${err?.message || 'unsupported'} (will auto-fallback to unconstrained mode)`;
        }
    }

    return {
        ok: true,
        chatOk: true,
        jsonSchemaOk,
        jsonSchemaNote,
        latencyMs,
        sampleReply: String(chatReply).slice(0, 80),
        error: null,
    };
}
