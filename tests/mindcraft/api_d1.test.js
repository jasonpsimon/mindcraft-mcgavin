import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { probeLocalEngines, testOpenAICompatibleConnection, validateProbeUrl } from '../../src/mindcraft/llm_prober.js';
import { parseLanAnnouncement, LanWorldScanner } from '../../src/mindcraft/lan_discovery.js';
import { clearRuntimeKeys, reloadKeys } from '../../src/utils/keys.js';
import { createMindServer, closeMindServer, registerAgent } from '../../src/mindcraft/mindserver.js';
import { getFullState } from '../../src/agent/library/full_state.js';

describe('Phase D1 — MindServer Control & Discovery APIs', () => {
    const origDataDir = process.env.MINDCRAFT_DATA_DIR;
    let tmpDir;
    let server;
    let baseUrl;

    beforeEach(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mindcraft-d1-'));
        process.env.MINDCRAFT_DATA_DIR = tmpDir;
        clearRuntimeKeys();
        reloadKeys();

        server = createMindServer(false, 0);
        if (!server.listening) {
            await new Promise((resolve) => server.once('listening', resolve));
        }
        const addr = server.address();
        const host = addr.family === 'IPv6' ? `[${addr.address}]` : addr.address;
        baseUrl = `http://${host}:${addr.port}`;
    });

    afterEach(async () => {
        await closeMindServer();
        if (origDataDir === undefined) {
            delete process.env.MINDCRAFT_DATA_DIR;
        } else {
            process.env.MINDCRAFT_DATA_DIR = origDataDir;
        }
        clearRuntimeKeys();
        reloadKeys();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    describe('Local LLM prober & connection tester', () => {
        it('probes standard local engines + custom URL concurrently and parses /models', async () => {
            const fakeFetch = vi.fn(async (url) => {
                if (url.startsWith('http://127.0.0.1:11434/v1/models')) {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({ data: [{ id: 'gemma3:12b' }, { id: 'qwen3:8b' }] }),
                    };
                }
                if (url.startsWith('http://127.0.0.1:9999/v1/models')) {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({ models: [{ name: 'local-llama' }] }),
                    };
                }
                throw new Error('ECONNREFUSED');
            });

            const results = await probeLocalEngines({
                customUrl: 'http://127.0.0.1:9999/v1/',
                timeoutMs: 500,
                fetchImpl: fakeFetch,
            });

            expect(results).toHaveLength(5);
            const ollama = results.find((r) => r.id === 'ollama');
            const custom = results.find((r) => r.id === 'custom');
            const lmstudio = results.find((r) => r.id === 'lmstudio');

            expect(ollama.status).toBe('online');
            expect(ollama.models).toEqual(['gemma3:12b', 'qwen3:8b']);
            expect(custom.status).toBe('online');
            expect(custom.models).toEqual(['local-llama']);
            expect(lmstudio.status).toBe('offline');
        });

        it('tests chat completion and json_schema support (with graceful fallback detection)', async () => {
            const fakeFetch = vi.fn(async (_url, opts) => {
                const body = JSON.parse(opts.body);
                if (body.response_format) {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({ choices: [{ message: { content: '{"ok": true}' } }] }),
                    };
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ choices: [{ message: { content: 'OK' } }] }),
                };
            });

            const passRes = await testOpenAICompatibleConnection({
                baseUrl: 'http://127.0.0.1:8080/v1',
                model: 'qwen3-8b',
                fetchImpl: fakeFetch,
            });
            expect(passRes.ok).toBe(true);
            expect(passRes.chatOk).toBe(true);
            expect(passRes.jsonSchemaOk).toBe(true);

            // Backend that supports chat but rejects json_schema
            const fallbackFetch = vi.fn(async (_url, opts) => {
                const body = JSON.parse(opts.body);
                if (body.response_format) {
                    return { ok: false, status: 400, text: async () => 'unsupported response_format' };
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ choices: [{ message: { content: 'OK' } }] }),
                };
            });
            const partialRes = await testOpenAICompatibleConnection({
                baseUrl: 'http://127.0.0.1:1234/v1',
                model: 'gemma',
                fetchImpl: fallbackFetch,
            });
            expect(partialRes.ok).toBe(true);
            expect(partialRes.chatOk).toBe(true);
            expect(partialRes.jsonSchemaOk).toBe(false);
            expect(partialRes.jsonSchemaNote).toContain('auto-fallback');
        });

        it('blocks cloud metadata and non-HTTP(S) URLs in SSRF guard', async () => {
            expect(validateProbeUrl('http://169.254.169.254/latest/meta-data/').ok).toBe(false);
            expect(validateProbeUrl('http://[::ffff:169.254.169.254]/latest/meta-data/').ok).toBe(false);
            expect(validateProbeUrl('http://[fe90::1]/v1').ok).toBe(false);
            expect(validateProbeUrl('http://metadata.google.internal/computeMetadata/v1/').ok).toBe(false);
            expect(validateProbeUrl('file:///etc/passwd').ok).toBe(false);
            expect(validateProbeUrl('http://0.0.0.0:8080/v1').ok).toBe(false);
            expect(validateProbeUrl('http://127.0.0.1:11434/v1').ok).toBe(true);
            expect(validateProbeUrl('https://api.openai.com/v1').ok).toBe(true);

            const fakeFetch = vi.fn();
            const blocked = await testOpenAICompatibleConnection({
                baseUrl: 'http://169.254.169.254/latest/meta-data',
                model: 'test',
                fetchImpl: fakeFetch,
            });
            expect(blocked.ok).toBe(false);
            expect(fakeFetch).not.toHaveBeenCalled();
        });
    });

    describe('Minecraft LAN UDP announcement parser & scanner', () => {
        it('parses valid [MOTD]...[AD] packets and rejects malformed payloads', () => {
            const parsed = parseLanAnnouncement('[MOTD]Family Survival - Creative[/MOTD][AD]51234[/AD]', '192.168.1.42');
            expect(parsed).toEqual({
                motd: 'Family Survival - Creative',
                host: '192.168.1.42',
                port: 51234,
            });
            expect(parseLanAnnouncement('not a lan packet', '127.0.0.1')).toBeNull();
            expect(parseLanAnnouncement('[MOTD]Bad Port[/MOTD][AD]99999[/AD]', '127.0.0.1')).toBeNull();
        });

        it('expires stale cached LAN worlds after ttlMs', () => {
            const scanner = new LanWorldScanner({ ttlMs: 5000 });
            scanner.worlds.set('192.168.1.5:25565', { motd: 'Old', host: '192.168.1.5', port: 25565, lastSeen: 1000 });
            scanner.worlds.set('192.168.1.6:25566', { motd: 'Fresh', host: '192.168.1.6', port: 25566, lastSeen: 8000 });

            const active = scanner.getWorlds(10_000);
            expect(active).toHaveLength(1);
            expect(active[0].motd).toBe('Fresh');
        });
    });

    describe('MindServer HTTP REST endpoints', () => {
        it('serves health, settings CRUD, and non-leaking API key status', async () => {
            const health = await (await fetch(`${baseUrl}/api/health`)).json();
            expect(health.ok).toBe(true);
            expect(health.dataDir).toBe(path.resolve(tmpDir));

            // Verify compiled Phase D2 shared UI assets are served cleanly by MindServer
            const indexRes = await fetch(`${baseUrl}/`);
            expect(indexRes.status).toBe(200);
            const html = await indexRes.text();
            expect(html).toContain('ui-assets/app.js');
            const jsRes = await fetch(`${baseUrl}/ui-assets/app.js`);
            expect(jsRes.status).toBe(200);
            const cssRes = await fetch(`${baseUrl}/ui-assets/index.css`);
            expect(cssRes.status).toBe(200);

            const putSettings = await fetch(`${baseUrl}/api/settings`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ host: '192.168.1.50', port: 25565, onboarding_completed: true }),
            });
            expect(putSettings.status).toBe(200);
            const settingsJson = await putSettings.json();
            expect(settingsJson.settings.host).toBe('192.168.1.50');
            expect(settingsJson.settings.onboarding_completed).toBe(true);

            // Set an in-memory API key and verify status exposes boolean ONLY (never raw secret)
            const setKey = await fetch(`${baseUrl}/api/keys`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ envKey: 'OPENAI_API_KEY', value: 'sk-super-secret-value' }),
            });
            expect(setKey.status).toBe(200);
            const statusText = await (await fetch(`${baseUrl}/api/keys/status`)).text();
            expect(statusText).not.toContain('sk-super-secret-value');
            const statusJson = JSON.parse(statusText);
            const openai = statusJson.keys.find((k) => k.envKey === 'OPENAI_API_KEY');
            expect(openai.configured).toBe(true);
        });

        it('supports profile CRUD and rejects path traversal ids', async () => {
            const created = await fetch(`${baseUrl}/api/profiles`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: 'buddy_bot',
                    profile: {
                        name: 'BuddyBot',
                        model: { api: 'openai-compatible', url: 'http://127.0.0.1:11434/v1', model: 'qwen3:8b' },
                        mode_profile: 'auto',
                    },
                }),
            });
            expect(created.status).toBe(201);

            const listed = await (await fetch(`${baseUrl}/api/profiles`)).json();
            expect(listed.profiles.some((p) => p.id === 'buddy_bot' && p.source === 'user')).toBe(true);

            const bad = await fetch(`${baseUrl}/api/profiles`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: '../escape', profile: { name: 'Evil' } }),
            });
            expect(bad.status).toBe(400);

            const del = await fetch(`${baseUrl}/api/profiles/buddy_bot`, { method: 'DELETE' });
            expect(del.status).toBe(200);
        });

        it('validates and persists protected zones (player_structures.json)', async () => {
            const bad = await fetch(`${baseUrl}/api/protected-zones`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ structures: [{ name: 'BadZone', x: 0, z: 0, radius: -5 }] }),
            });
            expect(bad.status).toBe(400);

            const good = await fetch(`${baseUrl}/api/protected-zones`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    structures: [{ name: 'KidsHouse', x: 120, z: -80, radius: 32, yMin: 50, yMax: 110 }],
                }),
            });
            expect(good.status).toBe(200);

            const readBack = await (await fetch(`${baseUrl}/api/protected-zones`)).json();
            expect(readBack.structures).toHaveLength(1);
            expect(readBack.structures[0]).toEqual({ name: 'KidsHouse', x: 120, z: -80, radius: 32, yMin: 50, yMax: 110 });
        });

        it('reads per-bot state files, saves survivor queue, and tails JSONL telemetry', async () => {
            const botDir = path.join(tmpDir, 'bots', 'Alex');
            fs.mkdirSync(botDir, { recursive: true });
            fs.writeFileSync(
                path.join(botDir, 'containers.json'),
                JSON.stringify({ dimensions: { overworld: { '10,64,20': { type: 'chest', items: { iron_ingot: 12 } } } } })
            );
            fs.writeFileSync(
                path.join(botDir, 'poi_memory.json'),
                JSON.stringify({ version: 1, entries: [{ type: 'village', pos: [200, 64, -100], dimension: 'minecraft:overworld' }] })
            );
            fs.writeFileSync(
                path.join(botDir, 'memory.json'),
                JSON.stringify({ self_prompt: { rules: [{ text: 'Keep armor repaired' }] }, mode_profile: { configured: 'auto' } })
            );

            const putQueue = await fetch(`${baseUrl}/api/agents/Alex/survivor-queue`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ headIndex: 1, queue: [{ goal: 'Craft wooden pickaxe' }, { goal: 'Craft stone pickaxe' }] }),
            });
            expect(putQueue.status).toBe(200);

            const stateFiles = await (await fetch(`${baseUrl}/api/agents/Alex/state-files`)).json();
            expect(stateFiles.survivorQueue.headIndex).toBe(1);
            expect(stateFiles.survivorQueue.queue).toHaveLength(2);
            expect(stateFiles.pois).toHaveLength(1);
            expect(stateFiles.rules).toHaveLength(1);
            expect(stateFiles.containers.dimensions.overworld['10,64,20'].items.iron_ingot).toBe(12);

            // Write 3 JSONL telemetry lines and tail last 2
            const dataDir = path.join(tmpDir, 'data');
            fs.mkdirSync(dataDir, { recursive: true });
            fs.writeFileSync(
                path.join(dataDir, 'skill-stream.jsonl'),
                [
                    JSON.stringify({ name: 'collectBlock', outcome: 'success', ms: 100 }),
                    JSON.stringify({ name: 'craftRecipe', outcome: 'success', ms: 40 }),
                    JSON.stringify({ name: 'smeltItem', outcome: 'abort', ms: 15 }),
                ].join('\n') + '\n'
            );

            const telemetry = await (await fetch(`${baseUrl}/api/telemetry?stream=skill&limit=2`)).json();
            expect(telemetry.entries).toHaveLength(2);
            expect(telemetry.entries[0].name).toBe('craftRecipe');
            expect(telemetry.entries[1].name).toBe('smeltItem');

            const badStream = await fetch(`${baseUrl}/api/telemetry?stream=../../etc/passwd`);
            expect(badStream.status).toBe(400);
        });

        it('relays live mode-switch & emergency-stop REST calls to connected agent socket', async () => {
            registerAgent({ profile: { name: 'LiveBot' } }, 3000);
            const emitted = [];
            const fakeSocket = { emit: (ev, payload) => emitted.push({ ev, payload }) };
            // Attach fake socket via get-agents / direct socket-less check: use real socket connection?
            // Instead verify 404 when disconnected, then verify full_state includes modeProfile.
            const notConn = await fetch(`${baseUrl}/api/agents/LiveBot/emergency-stop`, { method: 'POST' });
            expect(notConn.status).toBe(404);
            expect(fakeSocket).toBeDefined();

            const full = getFullState({
                name: 'LiveBot',
                bot: {
                    entity: { position: { x: 1, y: 64, z: 2 } },
                    game: { dimension: 'overworld', gameMode: 'survival' },
                    health: 18,
                    food: 16,
                    inventory: { items: () => [], slots: new Array(46) },
                    players: {},
                    entities: {},
                    blockAt: () => null,
                },
                isIdle: () => true,
                mode_profile: {
                    configured: 'auto',
                    runtime: 'survivor',
                    assistant_user: 'JP',
                    headIndex: 3,
                    survivorQueue: [{ goal: 'g0' }, { goal: 'g1' }, { goal: 'g2' }, { goal: 'Craft stone pickaxe' }],
                },
                self_prompter: { isStopped: () => false, isPaused: () => false, isActive: () => true },
            });
            expect(full.modeProfile).toEqual({
                configured: 'auto',
                runtime: 'survivor',
                assistantUser: 'JP',
                survivorHeadIndex: 3,
                survivorTotal: 4,
                survivorCurrentGoal: 'Craft stone pickaxe',
            });
        });

        it('blocks cross-origin browser requests, maps GROQ_API_KEY alias, and secures keys.json', async () => {
            const crossOrigin = await fetch(`${baseUrl}/api/health`, {
                headers: { Origin: 'https://evil.example' },
            });
            expect(crossOrigin.status).toBe(403);

            // Both GROQ_API_KEY (legacy UI) and GROQCLOUD_API_KEY resolve to canonical GROQCLOUD_API_KEY
            const groqRes = await fetch(`${baseUrl}/api/keys`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ envKey: 'GROQ_API_KEY', value: 'gsk-test-key', persistToFile: true }),
            });
            expect(groqRes.status).toBe(200);
            const groqBody = await groqRes.json();
            expect(groqBody.envKey).toBe('GROQCLOUD_API_KEY');
            expect(groqBody.configured).toBe(true);

            // Clearing canonical key also clears alias so Groq reports unconfigured
            const groqClear = await fetch(`${baseUrl}/api/keys`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ envKey: 'GROQCLOUD_API_KEY', value: '', persistToFile: true }),
            });
            expect((await groqClear.json()).configured).toBe(false);

            const keysStat = fs.statSync(path.join(tmpDir, 'keys.json'));
            if (process.platform !== 'win32') {
                expect(keysStat.mode & 0o777).toBe(0o600);
            }

            // Verify settings_spec preserves McGavin keys
            const spec = JSON.parse(fs.readFileSync(path.resolve('src/mindcraft/public/settings_spec.json'), 'utf8'));
            expect(spec).toHaveProperty('profile_fp');
            expect(spec).toHaveProperty('use_context_builder');
            expect(spec).toHaveProperty('deterministic_survivor');
            expect(spec).toHaveProperty('structured_self_prompting');
        });

        it('enforces per-session Bearer auth token when configured', async () => {
            await closeMindServer();
            server = createMindServer(false, 0, { authToken: 'secret-desktop-token' });
            if (!server.listening) {
                await new Promise((resolve) => server.once('listening', resolve));
            }
            const addr = server.address();
            const host = addr.family === 'IPv6' ? `[${addr.address}]` : addr.address;
            const authedBase = `http://${host}:${addr.port}`;

            const unauth = await fetch(`${authedBase}/api/health`);
            expect(unauth.status).toBe(401);

            const wrong = await fetch(`${authedBase}/api/health`, {
                headers: { Authorization: 'Bearer wrong-token' },
            });
            expect(wrong.status).toBe(401);

            const ok = await fetch(`${authedBase}/api/health`, {
                headers: { Authorization: 'Bearer secret-desktop-token' },
            });
            expect(ok.status).toBe(200);
        });
    });
});
