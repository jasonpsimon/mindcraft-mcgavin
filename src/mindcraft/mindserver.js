import { Server } from 'socket.io';
import crypto from 'node:crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import * as mindcraft from './mindcraft.js';
import { readFileSync } from 'fs';
import defaultSettings from '../../settings.js';
import { mountApiRoutes } from './api_routes.js';
import { LanWorldScanner } from './lan_discovery.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function isLoopbackHostHeader(hostHeader) {
    if (!hostHeader || typeof hostHeader !== 'string') return false;
    const raw = hostHeader.trim().toLowerCase();
    // IPv6 bracketed host with optional port, e.g. [::1]:8080
    if (raw.startsWith('[')) {
        const end = raw.indexOf(']');
        if (end === -1) return false;
        return LOOPBACK_HOSTS.has(raw.slice(0, end + 1));
    }
    const hostname = raw.split(':')[0];
    return LOOPBACK_HOSTS.has(hostname);
}

function isAllowedOriginHeader(originHeader) {
    // Non-browser local clients (Node fetch, Electron main, AgentProcess) omit Origin
    if (!originHeader) return true;
    try {
        const parsed = new URL(originHeader);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
        return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
    } catch {
        return false;
    }
}

function tokensEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function extractRequestToken(req) {
    const auth = req?.headers?.authorization;
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
        return auth.slice(7).trim();
    }
    const headerToken = req?.headers?.['x-mindcraft-token'];
    if (typeof headerToken === 'string' && headerToken.trim()) {
        return headerToken.trim();
    }
    return '';
}

function isInsecureCodingPermitted() {
    return process.env.MINDCRAFT_ALLOW_INSECURE_CODING === '1' || defaultSettings.allow_insecure_coding === true;
}

// Mindserver is:
// - central hub for communication between all agent processes
// - api to control from other languages and remote users 
// - host for webapp

let io;
let server;
let lanScanner;
const agent_connections = {};
const agent_listeners = [];

// settings_spec drives the webapp settings UI. If the file is missing or
// malformed, degrade to {} so the mindserver still boots — the spec is only
// consulted in validation loops that treat an absent key as "no constraint."
// Without this guard, a deploy-time file error crashed the whole server at
// import time.
let settings_spec = {};
try {
    settings_spec = JSON.parse(readFileSync(path.join(__dirname, 'public/settings_spec.json'), 'utf8'));
} catch (e) {
    console.warn('[MindServer] public/settings_spec.json load failed, using empty spec:', e.message);
}

class AgentConnection {
    constructor(settings, viewer_port) {
        this.socket = null;
        this.settings = settings;
        this.in_game = false;
        this.full_state = null;
        this.viewer_port = viewer_port;
    }
    setSettings(settings) {
        this.settings = settings;
    }
}

export function registerAgent(settings, viewer_port) {
    let agentConnection = new AgentConnection(settings, viewer_port);
    agent_connections[settings.profile.name] = agentConnection;
}

export function logoutAgent(agentName) {
    if (agent_connections[agentName]) {
        agent_connections[agentName].in_game = false;
        agentsStatusUpdate();
    }
}

// Initialize the server
export function createMindServer(host_public = false, port = 8080, options = {}) {
    const authToken = options?.authToken ?? process.env.MINDCRAFT_SERVER_TOKEN ?? null;
    const app = express();
    server = http.createServer(app);
    io = new Server(server, {
        allowRequest: (req, callback) => {
            if (!isLoopbackHostHeader(req.headers.host)) {
                return callback('Forbidden host', false);
            }
            if (!isAllowedOriginHeader(req.headers.origin)) {
                return callback('Forbidden origin', false);
            }
            return callback(null, true);
        },
    });

    if (authToken) {
        io.use((socket, next) => {
            const candidate =
                socket.handshake?.auth?.token ||
                extractRequestToken(socket.handshake);
            if (!tokensEqual(candidate, authToken)) {
                return next(new Error('Unauthorized'));
            }
            return next();
        });
    }

    // Reject DNS rebinding (non-loopback Host) and cross-origin browser requests
    app.use((req, res, next) => {
        if (!isLoopbackHostHeader(req.headers.host)) {
            return res.status(403).json({ error: 'Forbidden host header' });
        }
        if (!isAllowedOriginHeader(req.headers.origin)) {
            return res.status(403).json({ error: 'Forbidden cross-origin request' });
        }
        return next();
    });

    // Enforce per-session bearer token on API endpoints when configured (e.g. Desktop mode)
    if (authToken) {
        app.use('/api', (req, res, next) => {
            if (!tokensEqual(extractRequestToken(req), authToken)) {
                return res.status(401).json({ error: 'Unauthorized' });
            }
            return next();
        });
    }

    // Serve static files
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    app.use(express.static(path.join(__dirname, 'public')));

    // Phase D1: Mount REST control & discovery APIs
    lanScanner = new LanWorldScanner();
    mountApiRoutes(app, {
        agentConnections: agent_connections,
        lanScanner,
        mindcraft,
        onStatusChange: () => agentsStatusUpdate(),
    });

    // Texture proxy (ported from upstream #654, hardened with strict itemName validation):
    // resolve item/block textures via minecraft-assets with version fallback.
    app.get('/assets/item/:agent/:name.png', async (req, res) => {
        try {
            const agentName = req.params.agent;
            const itemName = String(req.params.name || '').toLowerCase();
            if (!/^[a-z0-9_]+$/.test(itemName)) {
                res.setHeader('Content-Type', 'image/svg+xml');
                return res.status(400).send('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="100%" height="100%" fill="#444"/><text x="50%" y="55%" font-size="12" fill="#bbb" text-anchor="middle">?</text></svg>');
            }
            const conn = agent_connections[agentName];
            const preferred = conn?.settings?.minecraft_version;
            const candidates = [];
            if (preferred && preferred !== 'auto') candidates.push(preferred);
            candidates.push('1.21.8');

            // Lazy import to avoid ESM/CJS conflicts and optional-dep crashes
            const mod = await import('minecraft-assets');
            const mcAssetsFactory = mod.default || mod;

            for (const ver of candidates) {
                try {
                    const assets = mcAssetsFactory(ver);
                    if (!assets) continue;
                    const tex = assets.textureContent?.[itemName]?.texture;
                    if (tex && tex.startsWith('data:image')) {
                        const base64 = tex.split(',')[1];
                        const img = globalThis.Buffer.from(base64, 'base64');
                        res.setHeader('Content-Type', 'image/png');
                        return res.end(img);
                    }
                    const base = assets.directory;
                    if (base) {
                        const fsMod = await import('fs');
                        for (const sub of ['items', 'blocks']) {
                            const p = path.join(base, sub, `${itemName}.png`);
                            try {
                                const buf = fsMod.readFileSync(p);
                                res.setHeader('Content-Type', 'image/png');
                                return res.end(buf);
                            } catch { /* ignore */ }
                        }
                    }
                } catch { /* ignore */ }
            }
            res.setHeader('Content-Type', 'image/svg+xml');
            return res.status(404).send('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="100%" height="100%" fill="#444"/><text x="50%" y="55%" font-size="12" fill="#bbb" text-anchor="middle">?</text></svg>');
        } catch {
            res.setHeader('Content-Type', 'image/svg+xml');
            return res.status(500).send('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="100%" height="100%" fill="#444"/><text x="50%" y="55%" font-size="12" fill="#bbb" text-anchor="middle">!</text></svg>');
        }
    });

    // Socket.io connection handling
    io.on('connection', (socket) => {
        let curAgentName = null;
        console.log('Client connected');

        agentsStatusUpdate(socket);

        socket.on('create-agent', async (settings, callback) => {
            console.log('API create agent...');
            for (let key in settings_spec) {
                if (!(key in settings)) {
                    if (settings_spec[key].required) {
                        callback({ success: false, error: `Setting ${key} is required` });
                        return;
                    }
                    else {
                        settings[key] = settings_spec[key].default;
                    }
                }
            }
            for (let key in settings) {
                if (!(key in settings_spec)) {
                    delete settings[key];
                }
            }
            if (settings.allow_insecure_coding && !isInsecureCodingPermitted()) {
                console.warn('[MindServer] Blocked remote allow_insecure_coding=true (set MINDCRAFT_ALLOW_INSECURE_CODING=1 to enable).');
                settings.allow_insecure_coding = false;
            }
            if (settings.profile?.name) {
                if (settings.profile.name in agent_connections) {
                    callback({ success: false, error: 'Agent already exists' });
                    return;
                }
                let returned = await mindcraft.createAgent(settings);
                callback({ success: returned.success, error: returned.error });
                let name = settings.profile.name;
                if (!returned.success && agent_connections[name]) {
                    mindcraft.destroyAgent(name);
                    delete agent_connections[name];
                }
                agentsStatusUpdate();
            }
            else {
                console.error('Agent name is required in profile');
                callback({ success: false, error: 'Agent name is required in profile' });
            }
        });

        socket.on('get-settings', (agentName, callback) => {
            if (agent_connections[agentName]) {
                callback({ settings: agent_connections[agentName].settings });
            } else {
                callback({ error: `Agent '${agentName}' not found.` });
            }
        });

        socket.on('connect-agent-process', (agentName) => {
            if (agent_connections[agentName]) {
                agent_connections[agentName].socket = socket;
                agentsStatusUpdate();
            }
        });

        socket.on('login-agent', (agentName) => {
            if (agent_connections[agentName]) {
                agent_connections[agentName].socket = socket;
                agent_connections[agentName].in_game = true;
                curAgentName = agentName;
                agentsStatusUpdate();
            }
            else {
                console.warn(`Unregistered agent ${agentName} tried to login`);
            }
        });

        socket.on('disconnect', () => {
            if (agent_connections[curAgentName]) {
                console.log(`Agent ${curAgentName} disconnected`);
                agent_connections[curAgentName].in_game = false;
                agent_connections[curAgentName].socket = null;
                agentsStatusUpdate();
            }
            if (agent_listeners.includes(socket)) {
                removeListener(socket);
            }
        });

        socket.on('chat-message', (agentName, json) => {
            const conn = agent_connections[agentName];
            if (!conn || !conn.socket) {
                console.warn(`Agent ${agentName} tried to send a message but is not logged in`);
                return;
            }
            console.log(`${curAgentName} sending message to ${agentName}: ${json?.message}`);
            conn.socket.emit('chat-message', curAgentName, json);
        });

        socket.on('set-agent-settings', (agentName, settings) => {
            const agent = agent_connections[agentName];
            if (agent) {
                if (settings?.allow_insecure_coding && !isInsecureCodingPermitted()) {
                    settings.allow_insecure_coding = false;
                }
                agent.setSettings(settings);
                if (agent.socket) {
                    agent.socket.emit('restart-agent');
                }
            }
        });

        socket.on('restart-agent', (agentName) => {
            const agent = agent_connections[agentName];
            if (!agent || !agent.socket) {
                console.warn(`Cannot restart agent ${agentName}: not connected`);
                return;
            }
            console.log(`Restarting agent: ${agentName}`);
            agent.socket.emit('restart-agent');
        });

        socket.on('stop-agent', (agentName) => {
            mindcraft.stopAgent(agentName);
        });

        socket.on('start-agent', (agentName) => {
            mindcraft.startAgent(agentName);
        });

        socket.on('destroy-agent', (agentName) => {
            if (agent_connections[agentName]) {
                mindcraft.destroyAgent(agentName);
                delete agent_connections[agentName];
            }
            agentsStatusUpdate();
        });

        socket.on('stop-all-agents', () => {
            console.log('Killing all agents');
            for (let agentName in agent_connections) {
                mindcraft.stopAgent(agentName);
            }
        });

        socket.on('shutdown', () => {
            console.log('Shutting down');
            for (let agentName in agent_connections) {
                mindcraft.stopAgent(agentName);
            }
            // wait 2 seconds
            setTimeout(() => {
                console.log('Exiting MindServer');
                process.exit(0);
            }, 2000);
            
        });

		socket.on('send-message', (agentName, data) => {
			const conn = agent_connections[agentName];
			if (!conn || !conn.socket) {
				console.warn(`Agent ${agentName} not in game, cannot send message via MindServer.`);
				return
			}
			try {
				conn.socket.emit('send-message', data)
			} catch (error) {
				console.error('Error: ', error);
			}
		});

        socket.on('bot-output', (agentName, message) => {
            io.emit('bot-output', agentName, message);
        });

        socket.on('emergency-stop', (agentName, data) => {
            const conn = agent_connections[agentName];
            if (!conn || !conn.socket) return;
            conn.socket.emit('emergency-stop', data || { reason: 'ui_emergency_stop' });
        });

        socket.on('listen-to-agents', () => {
            addListener(socket);
        });
    });

    if (host_public) {
        console.log('Public hosting not supported yet. Using localhost.');
    }
    const host = 'localhost';
    server.listen(port, host, () => {
        console.log(`MindServer running on port ${port} on host ${host}`);
    });

    return server;
}

function agentsStatusUpdate(socket) {
    if (!socket) {
        socket = io;
    }
    if (!socket) return;
    let agents = [];
    for (let agentName in agent_connections) {
        const conn = agent_connections[agentName];
        agents.push({
            name: agentName, 
            in_game: conn.in_game,
            viewerPort: conn.viewer_port,
            socket_connected: !!conn.socket
        });
    };
    socket.emit('agents-status', agents);
}


let listenerInterval = null;
function addListener(listener_socket) {
    agent_listeners.push(listener_socket);
    if (agent_listeners.length === 1) {
        listenerInterval = setInterval(async () => {
            const states = {};
            for (let agentName in agent_connections) {
                let agent = agent_connections[agentName];
                if (agent.in_game && agent.socket) {
                    try {
                        const state = await new Promise((resolve) => {
                            let settled = false;
                            const timer = setTimeout(() => {
                                if (!settled) {
                                    settled = true;
                                    resolve({ error: 'timeout' });
                                }
                            }, 1500);
                            if (typeof timer.unref === 'function') timer.unref();
                            agent.socket.emit('get-full-state', (s) => {
                                if (!settled) {
                                    settled = true;
                                    clearTimeout(timer);
                                    resolve(s);
                                }
                            });
                        });
                        states[agentName] = state;
                    } catch (e) {
                        states[agentName] = { error: String(e) };
                    }
                }
            }
            for (let listener of agent_listeners) {
                listener.emit('state-update', states);
            }
        }, 1000);
    }
}

function removeListener(listener_socket) {
    agent_listeners.splice(agent_listeners.indexOf(listener_socket), 1);
    if (agent_listeners.length === 0) {
        clearInterval(listenerInterval);
        listenerInterval = null;
    }
}

export function closeMindServer() {
    if (listenerInterval) {
        clearInterval(listenerInterval);
        listenerInterval = null;
    }
    agent_listeners.length = 0;

    if (lanScanner) {
        try { lanScanner.stop(); } catch { /* ignore */ }
        lanScanner = null;
    }

    const currentIo = io;
    const currentServer = server;
    io = null;
    server = null;

    return new Promise((resolve) => {
        const finishServer = () => {
            if (!currentServer || !currentServer.listening) {
                resolve();
                return;
            }
            try {
                currentServer.close(() => resolve());
            } catch {
                resolve();
            }
        };

        if (currentIo) {
            try {
                currentIo.close(() => finishServer());
                return;
            } catch {
                // fall through to HTTP server close
            }
        }
        finishServer();
    });
}

// Optional: export these if you need access to them from other files
export const getIO = () => io;
export const getServer = () => server;
export const numStateListeners = () => agent_listeners.length;