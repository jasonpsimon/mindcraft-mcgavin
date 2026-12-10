/**
 * Engine-Agnostic Constrained Self-Prompting & Truncated-JSON Recovery Parser
 * (Phase 5 / #41, MemorySmith pattern).
 *
 * Works across ANY OpenAI-compatible engine (`llama.cpp`, `mlx_lm.server`,
 * Ollama `/v1`, vLLM, SGLang, OpenAI, LM Studio, Jan, LocalAI) via standard
 * `response_format: { type: 'json_schema', ... }`, with automatic fallback
 * when a backend does not support structured output.
 *
 * Eliminates command-name hallucinations and slashes self-prompt generation
 * latency (e.g. `max_tokens: 96`, zero prose wasted during unattended ticks).
 */

/**
 * Build a standard OpenAI-compatible JSON Schema `response_format` constraining
 * self-prompt output to `{ cmd: "<valid !command>", args: [...] }`.
 *
 * @param {string[]} commandNames - Valid command names (e.g. ['!collectBlocks', '!craftRecipe', ...])
 */
export function buildCommandJsonSchema(commandNames = []) {
    const validCmds = (commandNames || []).filter(c => typeof c === 'string' && c.startsWith('!'));
    const cmdProp = validCmds.length > 0
        ? { type: 'string', enum: validCmds }
        : { type: 'string' };

    return {
        type: 'json_schema',
        json_schema: {
            name: 'minecraft_command',
            strict: true,
            schema: {
                type: 'object',
                properties: {
                    cmd: cmdProp,
                    args: {
                        type: 'array',
                        items: {
                            anyOf: [
                                { type: 'string' },
                                { type: 'number' },
                                { type: 'boolean' },
                            ],
                        },
                    },
                },
                required: ['cmd', 'args'],
                additionalProperties: false,
            },
        },
    };
}

/**
 * Serialize `{ cmd, args }` into canonical mindcraft command syntax:
 *   `{ cmd: '!collectBlocks', args: ['oak_log', 4] }` -> `!collectBlocks("oak_log", 4)`
 *   `{ cmd: '!inventory', args: [] }` -> `!inventory`
 */
export function formatCommandCall(cmd, args = []) {
    if (!cmd || typeof cmd !== 'string') return null;
    const cleanCmd = cmd.trim().startsWith('!') ? cmd.trim() : `!${cmd.trim()}`;
    if (!Array.isArray(args) || args.length === 0) {
        return cleanCmd;
    }
    const serialized = args.map((a) => {
        if (typeof a === 'number' || typeof a === 'boolean') return String(a);
        return JSON.stringify(String(a));
    });
    return `${cleanCmd}(${serialized.join(', ')})`;
}

/**
 * Attempt to recover a truncated JSON object (MemorySmith pattern) by stripping
 * markdown fences and closing unbalanced quotes/brackets.
 */
function tryParseJsonWithRecovery(raw) {
    let text = String(raw || '').trim();
    if (!text) return null;

    // Strip ```json ... ``` fences if present
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

    // Extract from first `{` onward if prose preceded the JSON object
    const firstBrace = text.indexOf('{');
    if (firstBrace === -1) return null;
    text = text.slice(firstBrace);

    // 1. Direct parse
    try {
        return JSON.parse(text);
    } catch { /* try recovery */ }

    // 2. Progressive truncation recovery: close dangling string, strip trailing comma, close [] and {}
    let candidate = text.replace(/,\s*$/, '');
    let inString = false;
    let escaped = false;
    const stack = [];
    for (let i = 0; i < candidate.length; i++) {
        const ch = candidate[i];
        if (escaped) {
            escaped = false;
            continue;
        }
        if (ch === '\\' && inString) {
            escaped = true;
            continue;
        }
        if (ch === '"') {
            inString = !inString;
            continue;
        }
        if (!inString) {
            if (ch === '{') stack.push('}');
            else if (ch === '[') stack.push(']');
            else if (ch === '}' || ch === ']') stack.pop();
        }
    }
    if (inString) candidate += '"';
    candidate = candidate.replace(/,\s*$/, '');
    while (stack.length > 0) {
        candidate += stack.pop();
    }

    try {
        return JSON.parse(candidate);
    } catch { /* fall through to regex recovery */ }

    // 3. Regex salvage for `"cmd": "!foo"` when args were truncated mid-token
    const cmdMatch = text.match(/"cmd"\s*:\s*"(!?[a-zA-Z0-9_]+)"/);
    if (cmdMatch) {
        return { cmd: cmdMatch[1], args: [] };
    }
    return null;
}

/**
 * Parse a structured JSON self-prompt response (or truncated JSON) into canonical
 * `!cmd(...)` syntax. If `rawText` is already plain `!command` prose (e.g. from an
 * engine that fell back to unconstrained generation), returns `rawText` unchanged.
 */
export function parseStructuredCommand(rawText) {
    if (typeof rawText !== 'string') return '';
    const trimmed = rawText.trim();
    if (!trimmed) return '';

    // Already a plain command string (not JSON)
    if (trimmed.startsWith('!')) {
        return trimmed;
    }

    const parsed = tryParseJsonWithRecovery(trimmed);
    if (parsed && typeof parsed.cmd === 'string' && parsed.cmd.trim().length > 0) {
        const formatted = formatCommandCall(parsed.cmd, Array.isArray(parsed.args) ? parsed.args : []);
        if (formatted) return formatted;
    }

    return trimmed;
}

/**
 * Detect whether an API error indicates the inference engine does not support
 * `response_format` / `json_schema` (so the adapter can gracefully disable it
 * and retry unconstrained on that backend).
 */
export function isStructuredOutputUnsupportedError(err) {
    const msg = String(err?.message || '').toLowerCase();
    const status = err?.status ?? err?.statusCode;
    if (status === 400 || status === 422 || status === 501) {
        if (
            msg.includes('response_format') ||
            msg.includes('json_schema') ||
            msg.includes('structured') ||
            msg.includes('grammar') ||
            msg.includes('unsupported')
        ) {
            return true;
        }
    }
    return false;
}
