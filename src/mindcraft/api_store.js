import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import defaultSettings from '../../settings.js';
import {
    resolveDataPath,
    resolveBotDir,
    resolveTelemetryPath,
    resolveKeysPath,
    resolveProtectedZonesPath,
} from '../utils/paths.js';
import { hasKey, setRuntimeKey, reloadKeys } from '../utils/keys.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_PROFILES_DIR = path.resolve(__dirname, '../../profiles');

export const KNOWN_API_KEYS = [
    { envKey: 'OPENAI_API_KEY', provider: 'openai', label: 'OpenAI' },
    { envKey: 'ANTHROPIC_API_KEY', provider: 'anthropic', label: 'Anthropic (Claude)' },
    { envKey: 'GEMINI_API_KEY', provider: 'google', label: 'Google Gemini' },
    { envKey: 'GROQCLOUD_API_KEY', provider: 'groq', label: 'Groq', aliases: ['GROQ_API_KEY'] },
    { envKey: 'DEEPSEEK_API_KEY', provider: 'deepseek', label: 'DeepSeek' },
    { envKey: 'MISTRAL_API_KEY', provider: 'mistral', label: 'Mistral' },
    { envKey: 'OPENROUTER_API_KEY', provider: 'openrouter', label: 'OpenRouter' },
    { envKey: 'XAI_API_KEY', provider: 'xai', label: 'xAI (Grok)' },
    { envKey: 'CEREBRAS_API_KEY', provider: 'cerebras', label: 'Cerebras' },
    { envKey: 'REPLICATE_API_KEY', provider: 'replicate', label: 'Replicate' },
    { envKey: 'HUGGINGFACE_API_KEY', provider: 'huggingface', label: 'Hugging Face' },
];

const KEY_ALIAS_TO_CANONICAL = new Map();
for (const entry of KNOWN_API_KEYS) {
    KEY_ALIAS_TO_CANONICAL.set(entry.envKey, entry.envKey);
    for (const alias of entry.aliases || []) {
        KEY_ALIAS_TO_CANONICAL.set(alias, entry.envKey);
    }
}

export const TELEMETRY_STREAMS = {
    skill: 'skill-stream.jsonl',
    path: 'path-stream.jsonl',
    damage: 'damage-stream.jsonl',
    state: 'state-stream.jsonl',
    recall: 'recall-stream.jsonl',
    poi: 'poi-stream.jsonl',
    oracle: 'oracle-stream.jsonl',
    door: 'door-stream.jsonl',
    placement: 'placement-stream.jsonl',
};

const PROFILE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function safeReadJson(fp, fallback = null) {
    try {
        if (!fs.existsSync(fp)) return fallback;
        return JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch {
        return fallback;
    }
}

function writeJsonAtomic(fp, obj, { mode } = {}) {
    const dir = path.dirname(fp);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${fp}.${process.pid}.${Date.now()}.tmp`;
    const writeOpts = mode !== undefined ? { encoding: 'utf8', mode } : 'utf8';
    fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', writeOpts);
    fs.renameSync(tmpPath, fp);
    if (mode !== undefined) {
        try {
            fs.chmodSync(fp, mode);
        } catch {
            // chmod may be a no-op on Windows
        }
    }
}

function validateProfileId(id) {
    const clean = String(id || '').replace(/\.json$/i, '').trim();
    if (!PROFILE_ID_RE.test(clean)) {
        throw new Error('Invalid profile id: use 1-64 letters, numbers, dashes, or underscores');
    }
    return clean;
}

// ---------------------------------------------------------------------------
// API Keys (boolean status only — never exposes secret values)
// ---------------------------------------------------------------------------

export function getApiKeyStatus() {
    return KNOWN_API_KEYS.map((entry) => ({
        envKey: entry.envKey,
        provider: entry.provider,
        label: entry.label,
        configured: Boolean(
            hasKey(entry.envKey) || (entry.aliases || []).some((a) => hasKey(a))
        ),
    }));
}

export function updateApiKey(envKey, value, { persistToFile = false } = {}) {
    const canonicalKey = KEY_ALIAS_TO_CANONICAL.get(envKey);
    if (!canonicalKey) {
        throw new Error(`Unknown API key identifier: ${envKey}`);
    }
    const entry = KNOWN_API_KEYS.find((k) => k.envKey === canonicalKey);
    const aliases = entry?.aliases || [];
    const cleanVal = value == null ? '' : String(value).trim();
    setRuntimeKey(canonicalKey, cleanVal);
    for (const alias of aliases) {
        setRuntimeKey(alias, cleanVal);
    }

    if (persistToFile) {
        const keysPath = resolveKeysPath();
        const current = safeReadJson(keysPath, {}) || {};
        if (cleanVal) {
            current[canonicalKey] = cleanVal;
        } else {
            delete current[canonicalKey];
            for (const alias of aliases) {
                delete current[alias];
            }
        }
        writeJsonAtomic(keysPath, current, { mode: 0o600 });
        reloadKeys();
    }

    return {
        envKey: canonicalKey,
        configured: Boolean(hasKey(canonicalKey) || aliases.some((a) => hasKey(a))),
    };
}

// ---------------------------------------------------------------------------
// Companion Profiles CRUD
// ---------------------------------------------------------------------------

export function getUserProfilesDir() {
    const defaultDir = resolveDataPath('profiles');
    // Never mutate git-tracked ./profiles/ directly when running in CLI/repo-root mode
    if (path.resolve(defaultDir) === path.resolve(REPO_PROFILES_DIR)) {
        return resolveDataPath('data/profiles');
    }
    return defaultDir;
}

function scanProfilesDir(dir, source) {
    const results = [];
    if (!fs.existsSync(dir)) return results;
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return results;
    }
    for (const ent of entries) {
        if (!ent.isFile() || !ent.name.endsWith('.json')) continue;
        const id = ent.name.slice(0, -5);
        if (!PROFILE_ID_RE.test(id)) continue;
        const fullPath = path.join(dir, ent.name);
        const parsed = safeReadJson(fullPath, null);
        if (!parsed || typeof parsed !== 'object') continue;
        results.push({
            id,
            name: parsed.name || id,
            source,
            path: fullPath,
            model: parsed.model ?? null,
            mode_profile: parsed.mode_profile || 'auto',
            assistant_user: parsed.assistant_user || '',
            profile: parsed,
        });
    }
    return results;
}

export function listProfiles() {
    const userDir = getUserProfilesDir();
    const userProfiles = scanProfilesDir(userDir, 'user');
    const seenIds = new Set(userProfiles.map((p) => p.id));

    // Include repo built-in profiles as templates (deduped when repo root === dataDir)
    const builtinProfiles = path.resolve(userDir) === path.resolve(REPO_PROFILES_DIR)
        ? []
        : scanProfilesDir(REPO_PROFILES_DIR, 'builtin').filter((p) => !seenIds.has(p.id));

    return [...userProfiles, ...builtinProfiles].sort((a, b) => a.name.localeCompare(b.name));
}

export function saveProfile(id, profileData) {
    const cleanId = validateProfileId(id);
    if (!profileData || typeof profileData !== 'object' || Array.isArray(profileData)) {
        throw new Error('Profile payload must be a JSON object');
    }
    const name = String(profileData.name || cleanId).trim();
    if (!name) {
        throw new Error('Profile name is required');
    }
    const normalized = {
        ...profileData,
        name,
        mode_profile: profileData.mode_profile || 'auto',
    };
    const fp = path.join(getUserProfilesDir(), `${cleanId}.json`);
    writeJsonAtomic(fp, normalized);
    return {
        id: cleanId,
        name: normalized.name,
        source: 'user',
        path: fp,
        profile: normalized,
    };
}

export function deleteProfile(id) {
    const cleanId = validateProfileId(id);
    const fp = path.join(getUserProfilesDir(), `${cleanId}.json`);
    if (!fs.existsSync(fp)) {
        return false;
    }
    fs.unlinkSync(fp);
    return true;
}

// ---------------------------------------------------------------------------
// App / Desktop Settings
// ---------------------------------------------------------------------------

export function getAppSettingsPath() {
    return resolveDataPath('desktop_settings.json');
}

export function getAppSettings() {
    const overrides = safeReadJson(getAppSettingsPath(), {}) || {};
    return {
        host: defaultSettings.host,
        port: defaultSettings.port,
        minecraft_version: defaultSettings.minecraft_version,
        auth: defaultSettings.auth,
        load_memory: defaultSettings.load_memory,
        allow_vision: defaultSettings.allow_vision,
        render_bot_view: defaultSettings.render_bot_view,
        structured_self_prompting: defaultSettings.structured_self_prompting,
        deterministic_survivor: defaultSettings.deterministic_survivor,
        onboarding_completed: false,
        ...overrides,
    };
}

export function saveAppSettings(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('Settings payload must be a JSON object');
    }
    const current = safeReadJson(getAppSettingsPath(), {}) || {};
    const merged = { ...current, ...patch };
    writeJsonAtomic(getAppSettingsPath(), merged);
    return getAppSettings();
}

// ---------------------------------------------------------------------------
// Protected Zones (player_structures.json)
// ---------------------------------------------------------------------------

export function getProtectedZones() {
    const fp = resolveProtectedZonesPath();
    const parsed = safeReadJson(fp, null);
    const structures = Array.isArray(parsed?.structures) ? parsed.structures : [];
    return {
        path: fp,
        structures,
    };
}

export function saveProtectedZones(structures) {
    if (!Array.isArray(structures)) {
        throw new Error('structures must be an array');
    }
    const cleaned = structures.map((entry, idx) => {
        if (!entry || typeof entry !== 'object') {
            throw new Error(`structures[${idx}] must be an object`);
        }
        const name = String(entry.name || '').trim();
        const x = Number(entry.x);
        const z = Number(entry.z);
        const radius = Number(entry.radius);
        if (!name) throw new Error(`structures[${idx}].name is required`);
        if (!Number.isFinite(x) || !Number.isFinite(z)) {
            throw new Error(`structures[${idx}] requires numeric x and z coordinates`);
        }
        if (!Number.isFinite(radius) || radius <= 0) {
            throw new Error(`structures[${idx}].radius must be a positive number`);
        }
        const out = { name, x, z, radius };
        if (entry.yMin !== undefined && entry.yMin !== null && entry.yMin !== '') {
            const yMin = Number(entry.yMin);
            if (!Number.isFinite(yMin)) throw new Error(`structures[${idx}].yMin must be numeric`);
            out.yMin = yMin;
        }
        if (entry.yMax !== undefined && entry.yMax !== null && entry.yMax !== '') {
            const yMax = Number(entry.yMax);
            if (!Number.isFinite(yMax)) throw new Error(`structures[${idx}].yMax must be numeric`);
            out.yMax = yMax;
        }
        return out;
    });

    const fp = resolveProtectedZonesPath();
    writeJsonAtomic(fp, { structures: cleaned });
    return { path: fp, structures: cleaned };
}

// ---------------------------------------------------------------------------
// Per-Bot State Files (Survivor Queue, Containers, POIs, Memory/Rules)
// ---------------------------------------------------------------------------

export function getBotStateFiles(agentName) {
    const survivorQueue = safeReadJson(resolveBotDir(agentName, 'survivor_queue.json'), {
        headIndex: 0,
        queue: [],
    });
    const containers = safeReadJson(resolveBotDir(agentName, 'containers.json'), {
        dimensions: {},
        enderChest: null,
    });
    const poiData = safeReadJson(resolveBotDir(agentName, 'poi_memory.json'), {
        version: 1,
        entries: [],
    });
    const memory = safeReadJson(resolveBotDir(agentName, 'memory.json'), null);

    const rules = Array.isArray(memory?.self_prompt?.rules)
        ? memory.self_prompt.rules
        : [];

    return {
        agentName,
        survivorQueue,
        containers,
        pois: Array.isArray(poiData) ? poiData : (Array.isArray(poiData?.entries) ? poiData.entries : []),
        rules,
        modeProfile: memory?.mode_profile || null,
    };
}

export function saveBotSurvivorQueue(agentName, payload) {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.queue)) {
        throw new Error('Payload must include a queue array');
    }
    const headIndex = Number.isInteger(payload.headIndex) && payload.headIndex >= 0
        ? Math.min(payload.headIndex, payload.queue.length)
        : 0;
    const fp = resolveBotDir(agentName, 'survivor_queue.json');
    const out = {
        version: 1,
        headIndex,
        queue: payload.queue,
        updatedAt: Date.now(),
    };
    writeJsonAtomic(fp, out);
    return out;
}

// ---------------------------------------------------------------------------
// JSONL Telemetry Tailer
// ---------------------------------------------------------------------------

const MAX_TAIL_BYTES = 128 * 1024;

export function readTelemetryTail(streamName, limit = 100) {
    const filename = TELEMETRY_STREAMS[streamName];
    if (!filename) {
        throw new Error(`Unknown telemetry stream "${streamName}". Valid: ${Object.keys(TELEMETRY_STREAMS).join(', ')}`);
    }
    const clampedLimit = Math.max(1, Math.min(500, Number.parseInt(limit, 10) || 100));
    const fp = resolveTelemetryPath(filename);
    if (!fs.existsSync(fp)) {
        return { stream: streamName, path: fp, entries: [] };
    }

    const stat = fs.statSync(fp);
    const readSize = Math.min(stat.size, MAX_TAIL_BYTES);
    const startOffset = Math.max(0, stat.size - readSize);

    const fd = fs.openSync(fp, 'r');
    let chunk = '';
    try {
        const buf = Buffer.alloc(readSize);
        fs.readSync(fd, buf, 0, readSize, startOffset);
        chunk = buf.toString('utf8');
    } finally {
        fs.closeSync(fd);
    }

    let lines = chunk.split('\n').filter((l) => l.trim().length > 0);
    // If we started mid-file, drop the potentially truncated first line
    if (startOffset > 0 && lines.length > 0) {
        lines = lines.slice(1);
    }

    const parsed = [];
    for (const line of lines.slice(-clampedLimit)) {
        try {
            parsed.push(JSON.parse(line));
        } catch {
            // skip malformed/partial JSONL lines
        }
    }
    return { stream: streamName, path: fp, entries: parsed };
}
