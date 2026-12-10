import dgram from 'node:dgram';

/**
 * Minecraft LAN World Auto-Discovery (Phase D1).
 *
 * Minecraft Java Edition broadcasts "Open to LAN" games every ~1.5s on UDP
 * multicast `224.0.2.60:4445` with payload:
 *   `[MOTD]World Name[/MOTD][AD]51234[/AD]`
 *
 * This scanner binds lazily on first query, caches recently announced LAN
 * worlds, expires stale announcements after `ttlMs`, and degrades gracefully
 * if UDP multicast isn't permitted by the host OS/container.
 */

export const MC_LAN_MULTICAST_ADDR = '224.0.2.60';
export const MC_LAN_PORT = 4445;

const LAN_PACKET_RE = /\[MOTD\](.*?)\[\/MOTD\]\[AD\](\d+)\[\/AD\]/s;

/**
 * Pure parser for Minecraft LAN broadcast payloads.
 * Returns `{ motd, host, port }` or `null` if malformed.
 */
export function parseLanAnnouncement(rawMessage, remoteAddress = '127.0.0.1') {
    const text = Buffer.isBuffer(rawMessage) ? rawMessage.toString('utf8') : String(rawMessage || '');
    const match = LAN_PACKET_RE.exec(text);
    if (!match) return null;

    const motd = match[1].trim() || 'Minecraft LAN World';
    const port = Number.parseInt(match[2], 10);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;

    return {
        motd,
        host: remoteAddress || '127.0.0.1',
        port,
    };
}

export class LanWorldScanner {
    constructor({ ttlMs = 10_000 } = {}) {
        this.ttlMs = ttlMs;
        this.worlds = new Map(); // `${host}:${port}` -> { motd, host, port, lastSeen }
        this._socket = null;
        this._active = false;
        this._error = null;
    }

    start() {
        if (this._socket) return;
        this._error = null;
        try {
            const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
            this._socket = socket;

            socket.on('message', (msg, rinfo) => {
                const parsed = parseLanAnnouncement(msg, rinfo?.address);
                if (!parsed) return;
                const key = `${parsed.host}:${parsed.port}`;
                this.worlds.set(key, { ...parsed, lastSeen: Date.now() });
            });

            socket.on('error', (err) => {
                this._error = err?.message || String(err);
                this._active = false;
                console.warn(`[LanDiscovery] UDP listener unavailable: ${this._error}`);
                this.stop();
            });

            socket.bind(MC_LAN_PORT, () => {
                try {
                    socket.addMembership(MC_LAN_MULTICAST_ADDR);
                    this._active = true;
                } catch (err) {
                    this._error = err?.message || String(err);
                    this._active = false;
                    console.warn(`[LanDiscovery] Multicast join failed: ${this._error}`);
                }
            });
            if (typeof socket.unref === 'function') socket.unref();
        } catch (err) {
            this._error = err?.message || String(err);
            this._active = false;
            this._socket = null;
        }
    }

    stop() {
        this._active = false;
        if (this._socket) {
            try {
                this._socket.close();
            } catch {
                // ignore already closed
            }
            this._socket = null;
        }
    }

    getWorlds(now = Date.now()) {
        const result = [];
        for (const [key, entry] of this.worlds.entries()) {
            if (now - entry.lastSeen > this.ttlMs) {
                this.worlds.delete(key);
                continue;
            }
            result.push({
                motd: entry.motd,
                host: entry.host,
                port: entry.port,
                lastSeen: entry.lastSeen,
            });
        }
        return result.sort((a, b) => b.lastSeen - a.lastSeen);
    }

    getStatus() {
        return {
            active: this._active,
            error: this._error,
            worlds: this.getWorlds(),
        };
    }
}
