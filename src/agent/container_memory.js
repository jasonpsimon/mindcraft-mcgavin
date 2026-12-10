/**
 * Persistent Container Memory (AltoClef `ContainerSubTracker` + Voyager `Chests`).
 *
 * Records the contents of chests/barrels/shulkers whenever the bot opens or
 * closes them, persisted per dimension at `./bots/<agentName>/containers.json`.
 *
 * Allows the deterministic `obtainItem` waterfall (and LLM prompts) to withdraw
 * stored iron/tools/blocks from a known chest instead of re-mining from scratch,
 * with lazy eviction whenever a loaded chunk shows the container block is gone.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import Vec3 from 'vec3';
import { resolveBotDir } from '../utils/paths.js';

const CONTAINER_BLOCK_NAMES = new Set([
    'chest',
    'trapped_chest',
    'barrel',
    'ender_chest',
    'shulker_box',
    'white_shulker_box', 'orange_shulker_box', 'magenta_shulker_box', 'light_blue_shulker_box',
    'yellow_shulker_box', 'lime_shulker_box', 'pink_shulker_box', 'gray_shulker_box',
    'light_gray_shulker_box', 'cyan_shulker_box', 'purple_shulker_box', 'blue_shulker_box',
    'brown_shulker_box', 'green_shulker_box', 'red_shulker_box', 'black_shulker_box',
]);

function coordKey(x, y, z) {
    return `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
}

function getDimension(bot) {
    return bot?.game?.dimension || 'overworld';
}

export class ContainerMemory {
    constructor(agentName, options = {}) {
        this.agentName = agentName || 'default';
        this.filePath = options.filePath || resolveBotDir(this.agentName, 'containers.json');
        this.persistEnabled = options.persist !== false;
        this.dimensions = {}; // { [dim]: { "x,y,z": { type, x, y, z, items, emptySlots, updatedAt } } }
        this.enderChest = null; // { items, emptySlots, updatedAt }
        this._loaded = false;
    }

    /** Lazy-load container memory from disk once. Safe on missing/corrupt files. */
    load() {
        if (this._loaded) return;
        this._loaded = true;
        if (!this.persistEnabled || !existsSync(this.filePath)) return;
        try {
            const raw = readFileSync(this.filePath, 'utf8');
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                if (parsed.dimensions && typeof parsed.dimensions === 'object') {
                    this.dimensions = parsed.dimensions;
                }
                if (parsed.enderChest && typeof parsed.enderChest === 'object') {
                    this.enderChest = parsed.enderChest;
                }
                console.log(`[ContainerMemory] Loaded ${this.count()} known containers from ${this.filePath}`);
            }
        } catch (err) {
            console.warn(`[ContainerMemory] Failed to load ${this.filePath}, starting fresh: ${err.message}`);
        }
    }

    /** Persist container memory to disk (best-effort, never throws into gameplay). */
    save() {
        if (!this.persistEnabled) return;
        try {
            const dir = this.filePath.substring(0, this.filePath.lastIndexOf('/'));
            if (dir && !existsSync(dir)) {
                mkdirSync(dir, { recursive: true });
            }
            const payload = {
                version: 1,
                dimensions: this.dimensions,
                enderChest: this.enderChest,
            };
            writeFileSync(this.filePath, JSON.stringify(payload, null, 2));
        } catch (err) {
            console.warn(`[ContainerMemory] Failed to save ${this.filePath}: ${err.message}`);
        }
    }

    /** Total number of tracked non-ender containers across all dimensions. */
    count() {
        let total = 0;
        for (const dimMap of Object.values(this.dimensions)) {
            total += Object.keys(dimMap || {}).length;
        }
        return total;
    }

    /**
     * Record a snapshot of a container's contents.
     *
     * @param {object} bot - Mineflayer bot
     * @param {object} block - Mineflayer block ({ name, position: { x, y, z } })
     * @param {Array} containerItems - Array of `{ name, count }` items inside container
     * @param {number|null} emptySlots - Optional count of empty slots
     */
    record(bot, block, containerItems = [], emptySlots = null) {
        this.load();
        if (!block?.position) return;

        const items = {};
        for (const it of containerItems) {
            if (!it || !it.name || !(it.count > 0)) continue;
            items[it.name] = (items[it.name] || 0) + it.count;
        }

        const now = Date.now();
        if (block.name === 'ender_chest') {
            this.enderChest = { items, emptySlots, updatedAt: now };
            this.save();
            return;
        }

        const dim = getDimension(bot);
        if (!this.dimensions[dim]) this.dimensions[dim] = {};
        const x = Math.floor(block.position.x);
        const y = Math.floor(block.position.y);
        const z = Math.floor(block.position.z);
        const key = coordKey(x, y, z);

        this.dimensions[dim][key] = {
            type: block.name || 'chest',
            x, y, z,
            items,
            emptySlots,
            updatedAt: now,
        };
        this.save();
    }

    /** Remove a container entry (e.g., broken or replaced block). */
    remove(bot, pos) {
        this.load();
        if (!pos) return false;
        const dim = getDimension(bot);
        const key = coordKey(pos.x, pos.y, pos.z);
        if (this.dimensions[dim]?.[key]) {
            delete this.dimensions[dim][key];
            this.save();
            return true;
        }
        return false;
    }

    /**
     * Find the nearest known container in the current dimension containing at least
     * one of `itemNames` within `maxDistance`. Lazily evicts entries if the chunk
     * is currently loaded and the block at that coordinate is no longer a container.
     *
     * @param {object} bot - Mineflayer bot
     * @param {string|string[]} itemNames - Single item name or array of acceptable variants
     * @param {number} maxDistance - Max Euclidean distance (default 48)
     * @returns {{ entry: object, matchedItem: string, available: number, distance: number } | null}
     */
    findNearestWithItem(bot, itemNames, maxDistance = 48) {
        this.load();
        if (!bot?.entity?.position) return null;
        const targets = Array.isArray(itemNames) ? itemNames : [itemNames];
        const dim = getDimension(bot);
        const dimMap = this.dimensions[dim];
        if (!dimMap) return null;

        const botPos = bot.entity.position;
        let best = null;
        let dirty = false;

        for (const [key, entry] of Object.entries(dimMap)) {
            if (!entry || !entry.items) continue;

            // Match any requested item variant
            let matchedItem = null;
            let available = 0;
            for (const name of targets) {
                if ((entry.items[name] || 0) > 0) {
                    matchedItem = name;
                    available = entry.items[name];
                    break;
                }
            }
            if (!matchedItem) continue;

            const dx = entry.x - botPos.x;
            const dy = entry.y - botPos.y;
            const dz = entry.z - botPos.z;
            const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (distance > maxDistance) continue;

            // Lazy validation when chunk is loaded: evict stale entries if block is gone
            if (typeof bot.blockAt === 'function') {
                let liveBlock = null;
                try {
                    liveBlock = bot.blockAt(new Vec3(entry.x, entry.y, entry.z));
                } catch {
                    liveBlock = null;
                }
                if (liveBlock && !CONTAINER_BLOCK_NAMES.has(liveBlock.name)) {
                    delete dimMap[key];
                    dirty = true;
                    continue;
                }
            }

            if (!best || distance < best.distance) {
                best = { entry, matchedItem, available, distance };
            }
        }

        if (dirty) this.save();
        return best;
    }

    /**
     * Compact 1-line summary of nearby non-empty chests for ContextBuilder (Voyager style).
     */
    getContextSummary(bot, maxContainers = 3, maxDistance = 64) {
        this.load();
        if (!bot?.entity?.position) return '';
        const dim = getDimension(bot);
        const dimMap = this.dimensions[dim];
        if (!dimMap) return '';

        const botPos = bot.entity.position;
        const ranked = [];
        for (const entry of Object.values(dimMap)) {
            const pairs = Object.entries(entry.items || {}).filter(([, c]) => c > 0);
            if (pairs.length === 0) continue;
            const dx = entry.x - botPos.x;
            const dy = entry.y - botPos.y;
            const dz = entry.z - botPos.z;
            const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (dist > maxDistance) continue;
            const top = pairs
                .sort((a, b) => b[1] - a[1])
                .slice(0, 5)
                .map(([n, c]) => `${n}:${c}`)
                .join(', ');
            ranked.push({ dist, text: `${entry.type}(${entry.x},${entry.y},${entry.z}): ${top}` });
        }

        if (ranked.length === 0) return '';
        ranked.sort((a, b) => a.dist - b.dist);
        return 'Known chests: ' + ranked.slice(0, maxContainers).map(r => r.text).join(' | ');
    }
}

/**
 * Lazily attach and return a bot's ContainerMemory instance.
 */
export function getContainerMemory(bot, agentName = null) {
    if (!bot) return new ContainerMemory(agentName || 'default', { persist: false });
    if (!bot._containerMemory) {
        bot._containerMemory = new ContainerMemory(agentName || bot.username || 'default');
    }
    return bot._containerMemory;
}

/**
 * Convenience helper called by chest skills (`putInChest`, `takeFromChest`, `viewChest`).
 */
export function recordContainerSnapshot(bot, block, container) {
    try {
        if (!bot || !block || !container) return;
        const mem = getContainerMemory(bot);
        const items = typeof container.containerItems === 'function' ? container.containerItems() : [];
        let emptySlots = null;
        if (Array.isArray(container.slots) && typeof container.inventoryStart === 'number') {
            emptySlots = container.slots.slice(0, container.inventoryStart).filter(s => s === null).length;
        }
        mem.record(bot, block, items, emptySlots);
    } catch (err) {
        console.warn('[ContainerMemory] recordContainerSnapshot failed:', err.message);
    }
}
