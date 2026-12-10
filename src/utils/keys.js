import { readFileSync } from 'fs';
import { resolveKeysPath } from './paths.js';

let keys = {};
let runtimeKeys = {};

export function reloadKeys() {
    keys = {};
    const keysPath = resolveKeysPath();
    try {
        const data = readFileSync(keysPath, 'utf8');
        keys = JSON.parse(data);
    } catch (err) {
        // BT-bundle(c): prior message was always 'keys.json not found' regardless
        // of error class — a parse error (malformed JSON) looked identical to a
        // missing file. Branch on ENOENT so the two cases are distinguishable.
        if (err.code === 'ENOENT') {
            console.warn('keys.json not found. Defaulting to environment variables.'); // still works with local models
        } else {
            console.warn(`[Keys] keys.json read/parse failed: ${err.message}. Defaulting to environment variables.`);
        }
    }
    return keys;
}

reloadKeys();

/**
 * Inject an in-memory API key (used by desktop OS keychain / safeStorage
 * without writing secrets in plaintext to keys.json).
 */
export function setRuntimeKey(name, value) {
    if (!name) return;
    if (value == null || value === '') {
        delete runtimeKeys[name];
    } else {
        runtimeKeys[name] = String(value);
    }
}

export function clearRuntimeKeys() {
    runtimeKeys = {};
}

export function getKey(name) {
    let key = runtimeKeys[name] || keys[name] || process.env[name];
    if (!key) {
        throw new Error(`API key "${name}" not found in keys.json or environment variables!`);
    }
    return key;
}

export function hasKey(name) {
    return runtimeKeys[name] || keys[name] || process.env[name];
}
