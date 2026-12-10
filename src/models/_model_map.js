import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Dynamically discover model classes in this directory.
// Each model class must export a static `prefix` string.
const apiMap = await (async () => {
    const map = {};
    const files = (await fs.readdir(__dirname))
        .filter(f => f.endsWith('.js') && f !== '_model_map.js' && f !== 'prompter.js');
    for (const file of files) {
        try {
            const moduleUrl = pathToFileURL(path.join(__dirname, file)).href;
            const mod = await import(moduleUrl);
            for (const exported of Object.values(mod)) {
                if (typeof exported === 'function' && Object.prototype.hasOwnProperty.call(exported, 'prefix')) {
                    const prefix = exported.prefix;
                    if (typeof prefix === 'string' && prefix.length > 0) {
                        map[prefix] = exported;
                    }
                }
            }
        } catch (e) {
            console.warn('Failed to load model module:', file, e?.message || e);
        }
    }
    // Engine-agnostic aliases for OpenAI-compatible local/self-hosted servers
    // (llama.cpp server, MLX, KoboldCpp, Jan, TabbyAPI, LocalAI, etc.)
    const OPENAI_COMPAT_ALIASES = ['llamacpp', 'llama-server', 'mlx', 'local-openai', 'openai_compatible'];
    if (map['openai-compatible']) {
        for (const alias of OPENAI_COMPAT_ALIASES) {
            if (!map[alias]) map[alias] = map['openai-compatible'];
        }
    }
    return map;
})();

export function selectAPI(profile) {
    if (typeof profile === 'string' || profile instanceof String) {
        profile = {model: profile};
    }
    // backwards compatibility with legacy `local/` prefix → ollama (preserve `local-openai/`!)
    if (profile.api === 'local' || profile.model?.startsWith('local/')) {
        profile.api = 'ollama';
        if (profile.model) {
            profile.model = profile.model.replace(/^local\//, 'ollama/');
        }
    }
    if (!profile.api) {
        // Match longest prefix first so `openai-compatible/` wins over `openai/`
        const api = Object.keys(apiMap)
            .sort((a, b) => b.length - a.length)
            .find(key => profile.model?.startsWith(key + '/') || profile.model === key);
        if (api) {
            profile.api = api;
        }
        else if (profile.url) {
            // Engine-agnostic fallback: if a custom endpoint URL is supplied with an
            // unprefixed model name, route through the OpenAI-compatible adapter.
            profile.api = 'openai-compatible';
        }
        else {
            // check for some common models that do not require prefixes
            if (profile.model.includes('gpt') || profile.model.includes('o1')|| profile.model.includes('o3'))
                profile.api = 'openai';
            else if (profile.model.includes('claude'))
                profile.api = 'anthropic';
            else if (profile.model.includes('gemini'))
                profile.api = "google";
            else if (profile.model.includes('grok'))
                profile.api = 'xai';
            else if (profile.model.includes('mistral'))
                profile.api = 'mistral';
            else if (profile.model.includes('deepseek'))
                profile.api = 'deepseek';
            else if (profile.model.includes('qwen'))
                profile.api = 'qwen';
        }
        if (!profile.api) {
            throw new Error('Unknown model:', profile.model);
        }
    }
    if (!apiMap[profile.api]) {
        throw new Error('Unknown api:', profile.api);
    }
    let model_name = profile.model.replace(profile.api + '/', ''); // remove prefix
    profile.model = model_name === "" ? null : model_name; // if model is empty, set to null
    return profile;
}

export function createModel(profile) {
    if (!!apiMap[profile.model]) {
        // if the model value is an api (instead of a specific model name)
        // then set model to null so it uses the default model for that api
        profile.model = null;
    }
    if (!apiMap[profile.api]) {
        throw new Error('Unknown api:', profile.api);
    }
    const model = new apiMap[profile.api](profile.model, profile.url, profile.params);
    return model;
}