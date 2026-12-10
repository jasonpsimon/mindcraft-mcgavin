import express from 'express';
import { getDataDir } from '../utils/paths.js';
import { probeLocalEngines, testOpenAICompatibleConnection } from './llm_prober.js';
import {
    getApiKeyStatus,
    updateApiKey,
    listProfiles,
    saveProfile,
    deleteProfile,
    getAppSettings,
    saveAppSettings,
    getProtectedZones,
    saveProtectedZones,
    getBotStateFiles,
    saveBotSurvivorQueue,
    readTelemetryTail,
    TELEMETRY_STREAMS,
} from './api_store.js';

const VALID_MODES = new Set(['auto', 'survivor', 'assistant-server', 'assistant-user']);

/**
 * Mount Phase D1 REST control & discovery APIs on the MindServer Express app.
 */
export function mountApiRoutes(app, {
    agentConnections,
    lanScanner,
    mindcraft,
    onStatusChange = () => {},
} = {}) {
    const router = express.Router();
    router.use(express.json({ limit: '1mb' }));

    // --- Health ---
    router.get('/health', (_req, res) => {
        res.json({
            ok: true,
            dataDir: getDataDir(),
            agentsCount: Object.keys(agentConnections || {}).length,
        });
    });

    // --- Local LLM Auto-Prober & Live Connection Tester ---
    router.get('/llm/probe', async (req, res) => {
        try {
            const customUrl = typeof req.query.customUrl === 'string' ? req.query.customUrl : null;
            const timeoutMs = Math.max(250, Math.min(5000, Number(req.query.timeoutMs) || 1500));
            const engines = await probeLocalEngines({ customUrl, timeoutMs });
            res.json({ engines });
        } catch (err) {
            res.status(500).json({ error: err?.message || 'Probe failed' });
        }
    });

    router.post('/llm/test', async (req, res) => {
        try {
            const { baseUrl, model, apiKey, testJsonSchema = true } = req.body || {};
            const result = await testOpenAICompatibleConnection({
                baseUrl,
                model,
                apiKey: apiKey || null,
                testJsonSchema: Boolean(testJsonSchema),
            });
            res.status(result.ok ? 200 : 400).json(result);
        } catch (err) {
            res.status(500).json({ ok: false, error: err?.message || 'Connection test failed' });
        }
    });

    // --- Minecraft LAN Auto-Discovery ---
    router.get('/mc/lan', (_req, res) => {
        if (!lanScanner) {
            return res.json({ active: false, error: 'LAN scanner not configured', worlds: [] });
        }
        // Bind lazily on first query so headless/test runs never open UDP sockets unused.
        if (!lanScanner._socket && !lanScanner._error) {
            lanScanner.start();
        }
        res.json(lanScanner.getStatus());
    });

    // --- API Key Status & Safe Runtime/File Update (never returns raw keys) ---
    router.get('/keys/status', (_req, res) => {
        res.json({ keys: getApiKeyStatus() });
    });

    router.post('/keys', (req, res) => {
        try {
            const { envKey, value, persistToFile = false } = req.body || {};
            const result = updateApiKey(envKey, value, { persistToFile: Boolean(persistToFile) });
            res.json(result);
        } catch (err) {
            res.status(400).json({ error: err?.message || 'Invalid API key update' });
        }
    });

    // --- App / Desktop Settings ---
    router.get('/settings', (_req, res) => {
        res.json({ settings: getAppSettings() });
    });

    router.put('/settings', (req, res) => {
        try {
            const updated = saveAppSettings(req.body);
            res.json({ settings: updated });
        } catch (err) {
            res.status(400).json({ error: err?.message || 'Failed to save settings' });
        }
    });

    // --- Companion Profiles CRUD ---
    router.get('/profiles', (_req, res) => {
        res.json({ profiles: listProfiles() });
    });

    router.post('/profiles', (req, res) => {
        try {
            const { id, profile } = req.body || {};
            const payload = profile && typeof profile === 'object' ? profile : req.body;
            const targetId = id || payload?.name;
            const saved = saveProfile(targetId, payload);
            res.status(201).json(saved);
        } catch (err) {
            res.status(400).json({ error: err?.message || 'Failed to create profile' });
        }
    });

    router.put('/profiles/:id', (req, res) => {
        try {
            const payload = req.body?.profile && typeof req.body.profile === 'object'
                ? req.body.profile
                : req.body;
            const saved = saveProfile(req.params.id, payload);
            res.json(saved);
        } catch (err) {
            res.status(400).json({ error: err?.message || 'Failed to update profile' });
        }
    });

    router.delete('/profiles/:id', (req, res) => {
        try {
            const deleted = deleteProfile(req.params.id);
            if (!deleted) return res.status(404).json({ error: 'Profile not found' });
            res.json({ ok: true, id: req.params.id });
        } catch (err) {
            res.status(400).json({ error: err?.message || 'Failed to delete profile' });
        }
    });

    // --- Protected Zones (player_structures.json) ---
    router.get('/protected-zones', (_req, res) => {
        res.json(getProtectedZones());
    });

    router.put('/protected-zones', (req, res) => {
        try {
            const structures = Array.isArray(req.body) ? req.body : req.body?.structures;
            const saved = saveProtectedZones(structures);
            res.json(saved);
        } catch (err) {
            res.status(400).json({ error: err?.message || 'Invalid protected zones payload' });
        }
    });

    // --- Agents Live Control & State Inspection ---
    router.get('/agents', (_req, res) => {
        const agents = Object.entries(agentConnections || {}).map(([name, conn]) => ({
            name,
            in_game: Boolean(conn.in_game),
            viewerPort: conn.viewer_port,
            socket_connected: Boolean(conn.socket),
        }));
        res.json({ agents });
    });

    router.get('/agents/:name/state-files', (req, res) => {
        try {
            res.json(getBotStateFiles(req.params.name));
        } catch (err) {
            res.status(400).json({ error: err?.message || 'Failed to read bot state' });
        }
    });

    router.put('/agents/:name/survivor-queue', (req, res) => {
        try {
            const saved = saveBotSurvivorQueue(req.params.name, req.body);
            res.json(saved);
        } catch (err) {
            res.status(400).json({ error: err?.message || 'Failed to save survivor queue' });
        }
    });

    router.post('/agents/:name/message', (req, res) => {
        const conn = agentConnections?.[req.params.name];
        if (!conn || !conn.socket) {
            return res.status(404).json({ error: `Agent "${req.params.name}" is not connected` });
        }
        const message = String(req.body?.message || '').trim();
        const from = String(req.body?.from || 'DesktopUI').trim();
        if (!message) {
            return res.status(400).json({ error: 'message is required' });
        }
        conn.socket.emit('send-message', { from, message });
        res.json({ ok: true });
    });

    router.post('/agents/:name/mode', (req, res) => {
        const conn = agentConnections?.[req.params.name];
        if (!conn || !conn.socket) {
            return res.status(404).json({ error: `Agent "${req.params.name}" is not connected` });
        }
        const mode = String(req.body?.mode || '').trim();
        const username = String(req.body?.username || '').trim();
        if (!VALID_MODES.has(mode)) {
            return res.status(400).json({ error: `Invalid mode "${mode}". Valid: ${[...VALID_MODES].join(', ')}` });
        }
        if (mode === 'assistant-user' && !username) {
            return res.status(400).json({ error: 'username is required for assistant-user mode' });
        }
        const cmd = mode === 'assistant-user' ? `!botMode ${mode} ${username}` : `!botMode ${mode}`;
        conn.socket.emit('send-message', { from: 'DesktopUI', message: cmd });
        res.json({ ok: true, command: cmd });
    });

    router.post('/agents/:name/emergency-stop', (req, res) => {
        const conn = agentConnections?.[req.params.name];
        if (!conn || !conn.socket) {
            return res.status(404).json({ error: `Agent "${req.params.name}" is not connected` });
        }
        const reason = String(req.body?.reason || 'ui_emergency_stop');
        conn.socket.emit('emergency-stop', { reason });
        res.json({ ok: true, reason });
    });

    router.post('/agents/:name/start', (req, res) => {
        if (!mindcraft?.startAgent) return res.status(501).json({ error: 'Unavailable' });
        mindcraft.startAgent(req.params.name);
        onStatusChange();
        res.json({ ok: true });
    });

    router.post('/agents/:name/stop', (req, res) => {
        if (!mindcraft?.stopAgent) return res.status(501).json({ error: 'Unavailable' });
        mindcraft.stopAgent(req.params.name);
        onStatusChange();
        res.json({ ok: true });
    });

    // --- Telemetry JSONL Tailer ---
    router.get('/telemetry/streams', (_req, res) => {
        res.json({ streams: Object.keys(TELEMETRY_STREAMS) });
    });

    router.get('/telemetry', (req, res) => {
        try {
            const stream = String(req.query.stream || 'skill');
            const limit = req.query.limit || 100;
            res.json(readTelemetryTail(stream, limit));
        } catch (err) {
            res.status(400).json({ error: err?.message || 'Failed to read telemetry' });
        }
    });

    app.use('/api', router);
    return router;
}
