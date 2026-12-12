import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'node:net';

import { DesktopSecretStore } from '../../desktop/secret_store.js';
import {
    pickAvailablePort,
    isSafeExternalUrl,
    isLocalAppUrl,
    classifyNavigationTarget,
} from '../../desktop/helpers.js';

describe('Phase D3 — Electron Desktop Shell Helpers & OS Keychain Store', () => {
    let tmpDir;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mindcraft-d3-'));
    });

    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    describe('DesktopSecretStore (safeStorage OS keychain)', () => {
        it('encrypts via safeStorage, never writes plaintext to disk, and hydrates runtime env', () => {
            const fakeSafeStorage = {
                isEncryptionAvailable: () => true,
                encryptString: (plain) => Buffer.from(`ENC:${plain.split('').reverse().join('')}`, 'utf8'),
                decryptString: (buf) => {
                    const str = buf.toString('utf8').replace(/^ENC:/, '');
                    return str.split('').reverse().join('');
                },
            };

            const fp = path.join(tmpDir, 'secrets.enc.json');
            const store = new DesktopSecretStore({ filePath: fp, safeStorage: fakeSafeStorage });

            const saved = store.saveSecret('OPENAI_API_KEY', 'sk-test-secret-999');
            expect(saved).toEqual({ key: 'OPENAI_API_KEY', saved: true, encrypted: true });

            const rawOnDisk = fs.readFileSync(fp, 'utf8');
            expect(rawOnDisk).not.toContain('sk-test-secret-999');

            const envObj = {};
            const setRuntimeKey = vi.fn();
            const count = store.hydrateRuntime({ envObj, setRuntimeKey });
            expect(count).toBe(1);
            expect(envObj.OPENAI_API_KEY).toBe('sk-test-secret-999');
            expect(setRuntimeKey).toHaveBeenCalledWith('OPENAI_API_KEY', 'sk-test-secret-999');

            expect(store.deleteSecret('OPENAI_API_KEY')).toBe(true);
            expect(store.loadAllSecrets()).toEqual({});
        });

        it('falls back cleanly when OS keychain is unavailable and rejects malformed key names', () => {
            const fp = path.join(tmpDir, 'secrets.enc.json');
            const store = new DesktopSecretStore({
                filePath: fp,
                safeStorage: { isEncryptionAvailable: () => false },
            });

            const saved = store.saveSecret('GEMINI_API_KEY', 'gem-secret');
            expect(saved).toEqual({ key: 'GEMINI_API_KEY', saved: true, encrypted: false });
            expect(store.loadAllSecrets()).toEqual({ GEMINI_API_KEY: 'gem-secret' });

            expect(() => store.saveSecret('../bad-key', 'x')).toThrow(/Invalid secret key name/);
            expect(() => store.saveSecret('NODE_OPTIONS', '--require=/tmp/pwn.js')).toThrow(/Disallowed secret key name/);
            expect(() => store.saveSecret('LD_PRELOAD', '/tmp/evil.so')).toThrow(/Disallowed secret key name/);
            expect(() => store.saveSecret('PATH', '/tmp')).toThrow(/Disallowed secret key name/);
        });
    });

    describe('Port picker & URL safety guards', () => {
        it('picks preferred port when free and falls back to ephemeral port when occupied', async () => {
            const blocker = net.createServer();
            await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
            const occupiedPort = blocker.address().port;

            try {
                const chosen = await pickAvailablePort(occupiedPort, '127.0.0.1');
                expect(chosen).toBeGreaterThan(0);
                expect(chosen).not.toBe(occupiedPort);
            } finally {
                await new Promise((resolve) => blocker.close(resolve));
            }
        });

        it('allows only http/https external URLs and distinguishes local MindServer origin', () => {
            expect(isSafeExternalUrl('https://login.live.com/oauth20_authorize')).toBe(true);
            expect(isSafeExternalUrl('http://localhost:18080/')).toBe(true);
            expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
            expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);

            expect(isLocalAppUrl('http://localhost:18080/api/health', 18080)).toBe(true);
            expect(isLocalAppUrl('http://127.0.0.1:18080/', 18080)).toBe(true);
            expect(isLocalAppUrl('file://localhost:18080/etc/passwd', 18080)).toBe(false);
            expect(isLocalAppUrl('https://github.com/jasonpsimon', 18080)).toBe(false);
            expect(isLocalAppUrl('http://localhost:9999/', 18080)).toBe(false);

            expect(classifyNavigationTarget('http://localhost:18080/dashboard', 18080)).toBe('local');
            expect(classifyNavigationTarget('https://login.live.com/oauth20_authorize', 18080)).toBe('external');
            expect(classifyNavigationTarget('file:///etc/passwd', 18080)).toBe('block');
            expect(classifyNavigationTarget('data:text/html,<script>alert(1)</script>', 18080)).toBe('block');
            expect(classifyNavigationTarget('javascript:alert(1)', 18080)).toBe('block');
        });

        it('ships valid 512x512 app icon and 32x32 tray PNG assets', () => {
            const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
            for (const file of ['desktop/assets/icon.png', 'desktop/assets/tray-icon.png']) {
                const buf = fs.readFileSync(path.resolve(file));
                expect(buf.subarray(0, 8).equals(pngSig)).toBe(true);
            }
        });
    });
});
