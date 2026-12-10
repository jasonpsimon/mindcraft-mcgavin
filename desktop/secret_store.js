import fs from 'fs';
import path from 'path';

/**
 * OS Keychain Secret Store for the Electron desktop shell (Phase D3).
 *
 * Uses `electron.safeStorage` (macOS Keychain, Windows DPAPI, Linux Secret
 * Service / KWallet) to encrypt cloud API keys before writing them to
 * `<userData>/secrets.enc.json` (mode 0600).
 *
 * Hydrates decrypted keys into both `process.env` (inherited by spawned
 * AgentProcess workers) and `setRuntimeKey()` so plaintext `keys.json` is
 * never required in desktop mode.
 */

const ENV_KEY_RE = /^[A-Z0-9_]{3,64}$/;

export class DesktopSecretStore {
    constructor({ filePath, safeStorage = null } = {}) {
        if (!filePath) throw new Error('DesktopSecretStore requires filePath');
        this.filePath = filePath;
        this.safeStorage = safeStorage;
    }

    isEncryptionAvailable() {
        try {
            return Boolean(
                this.safeStorage &&
                typeof this.safeStorage.isEncryptionAvailable === 'function' &&
                this.safeStorage.isEncryptionAvailable()
            );
        } catch {
            return false;
        }
    }

    _readRawStore() {
        try {
            if (!fs.existsSync(this.filePath)) {
                return { version: 1, secrets: {} };
            }
            const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            if (parsed && typeof parsed === 'object' && parsed.secrets && typeof parsed.secrets === 'object') {
                return parsed;
            }
        } catch (err) {
            console.warn(`[SecretStore] Failed to read ${this.filePath}: ${err.message}`);
        }
        return { version: 1, secrets: {} };
    }

    _writeRawStore(store) {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        fs.writeFileSync(this.filePath, JSON.stringify(store, null, 2) + '\n', {
            encoding: 'utf8',
            mode: 0o600,
        });
    }

    _validateKeyName(envKey) {
        const clean = String(envKey || '').trim();
        if (!ENV_KEY_RE.test(clean)) {
            throw new Error(`Invalid secret key name: ${envKey}`);
        }
        return clean;
    }

    saveSecret(envKey, value) {
        const key = this._validateKeyName(envKey);
        const store = this._readRawStore();
        const trimmed = value == null ? '' : String(value).trim();

        if (!trimmed) {
            delete store.secrets[key];
            this._writeRawStore(store);
            return { key, saved: false, encrypted: false };
        }

        if (this.isEncryptionAvailable()) {
            const encryptedBuf = this.safeStorage.encryptString(trimmed);
            store.secrets[key] = {
                encoding: 'safeStorage',
                data: encryptedBuf.toString('base64'),
            };
            this._writeRawStore(store);
            return { key, saved: true, encrypted: true };
        }

        // Graceful fallback on minimal Linux environments without a keyring daemon
        console.warn(`[SecretStore] OS keychain unavailable; storing ${key} with 0600 file permissions.`);
        store.secrets[key] = {
            encoding: 'base64-fallback',
            data: Buffer.from(trimmed, 'utf8').toString('base64'),
        };
        this._writeRawStore(store);
        return { key, saved: true, encrypted: false };
    }

    deleteSecret(envKey) {
        const key = this._validateKeyName(envKey);
        const store = this._readRawStore();
        if (!(key in store.secrets)) return false;
        delete store.secrets[key];
        this._writeRawStore(store);
        return true;
    }

    loadAllSecrets() {
        const store = this._readRawStore();
        const result = {};
        for (const [key, entry] of Object.entries(store.secrets || {})) {
            if (!ENV_KEY_RE.test(key) || !entry || typeof entry.data !== 'string') continue;
            try {
                if (entry.encoding === 'safeStorage') {
                    if (!this.isEncryptionAvailable()) {
                        console.warn(`[SecretStore] Skipping ${key}: OS keychain unavailable to decrypt.`);
                        continue;
                    }
                    const buf = Buffer.from(entry.data, 'base64');
                    result[key] = this.safeStorage.decryptString(buf);
                } else if (entry.encoding === 'base64-fallback') {
                    result[key] = Buffer.from(entry.data, 'base64').toString('utf8');
                }
            } catch (err) {
                console.warn(`[SecretStore] Could not decrypt ${key}: ${err.message}`);
            }
        }
        return result;
    }

    /**
     * Hydrate all stored secrets into `envObj` (typically `process.env`) and
     * an optional `setRuntimeKey(k, v)` callback so MindServer and spawned
     * AgentProcess workers inherit them in memory.
     */
    hydrateRuntime({ envObj = process.env, setRuntimeKey = null } = {}) {
        const secrets = this.loadAllSecrets();
        let count = 0;
        for (const [key, value] of Object.entries(secrets)) {
            if (!value) continue;
            envObj[key] = value;
            if (typeof setRuntimeKey === 'function') {
                setRuntimeKey(key, value);
            }
            count++;
        }
        return count;
    }
}
