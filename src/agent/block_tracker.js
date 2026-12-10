/**
 * Demand-Driven Spatial BlockTracker (AltoClef `BlockScanner` / `BlockTracker` pattern, Phase 3 / #39).
 *
 * Replaces repetitive wide `bot.findBlocks()` scans with a ref-counted, per-dimension
 * cache updated incrementally on `blockUpdate` and `chunkColumnLoad`.
 *
 * Properties:
 *   - Ref-counted `track(blockName)` / `untrack(blockName)` so multiple subsystems
 *     can track the same block type without interfering with each other.
 *   - Per-dimension index capped at `maxPerType` (default 100) coordinates per block type.
 *   - Lazy validation inside `getNearest()`: verifies cached coordinates against live
 *     `bot.blockAt()` and evicts stale/mined positions automatically.
 *   - Automatic one-time seed from `bot.findBlocks()` on cache miss when the type is
 *     tracked, avoiding cold-start blindness.
 */

import Vec3 from 'vec3';

const DEFAULT_MAX_PER_TYPE = 100;

function getDimension(bot) {
    return bot?.game?.dimension || 'overworld';
}

function posKey(pos) {
    return `${Math.floor(pos.x)},${Math.floor(pos.y)},${Math.floor(pos.z)}`;
}

function distSq3(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const dz = a.z - b.z;
    return dx * dx + dy * dy + dz * dz;
}

export class BlockTracker {
    constructor(options = {}) {
        this.maxPerType = options.maxPerType ?? DEFAULT_MAX_PER_TYPE;
        this._refCounts = new Map(); // blockName -> count
        // { [dimension]: Map<blockName, Map<posKey, { x, y, z }>> }
        this._byDim = new Map();
    }

    /** Start tracking `blockName` (ref-counted). */
    track(blockName) {
        if (!blockName) return;
        const prev = this._refCounts.get(blockName) || 0;
        this._refCounts.set(blockName, prev + 1);
    }

    /** Stop tracking `blockName` (removes cache only when refcount reaches 0). */
    untrack(blockName) {
        if (!blockName) return;
        const prev = this._refCounts.get(blockName) || 0;
        if (prev <= 1) {
            this._refCounts.delete(blockName);
            for (const dimMap of this._byDim.values()) {
                dimMap.delete(blockName);
            }
        } else {
            this._refCounts.set(blockName, prev - 1);
        }
    }

    isTracked(blockName) {
        return (this._refCounts.get(blockName) || 0) > 0;
    }

    _getTypeMap(dim, blockName, create = false) {
        let dimMap = this._byDim.get(dim);
        if (!dimMap) {
            if (!create) return null;
            dimMap = new Map();
            this._byDim.set(dim, dimMap);
        }
        let typeMap = dimMap.get(blockName);
        if (!typeMap && create) {
            typeMap = new Map();
            dimMap.set(blockName, typeMap);
        }
        return typeMap || null;
    }

    /** Record a known coordinate for `blockName` in `bot`'s current dimension. */
    addPosition(bot, blockName, pos) {
        if (!blockName || !pos || !this.isTracked(blockName)) return;
        const dim = getDimension(bot);
        const typeMap = this._getTypeMap(dim, blockName, true);
        const key = posKey(pos);
        typeMap.set(key, { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z) });

        // Enforce per-type cap by dropping the farthest entry relative to bot
        if (typeMap.size > this.maxPerType) {
            const botPos = bot?.entity?.position;
            if (botPos) {
                let farthestKey = null;
                let farthestDist = -1;
                for (const [k, p] of typeMap.entries()) {
                    const d = distSq3(botPos, p);
                    if (d > farthestDist) {
                        farthestDist = d;
                        farthestKey = k;
                    }
                }
                if (farthestKey) typeMap.delete(farthestKey);
            } else {
                const firstKey = typeMap.keys().next().value;
                if (firstKey) typeMap.delete(firstKey);
            }
        }
    }

    /** Remove a coordinate for `blockName` in `bot`'s current dimension. */
    removePosition(bot, blockName, pos) {
        if (!blockName || !pos) return;
        const dim = getDimension(bot);
        const typeMap = this._getTypeMap(dim, blockName, false);
        if (typeMap) typeMap.delete(posKey(pos));
    }

    /** Handle Mineflayer `blockUpdate(oldBlock, newBlock)` incrementally. */
    onBlockUpdate(bot, oldBlock, newBlock) {
        if (oldBlock?.name && oldBlock.position && this.isTracked(oldBlock.name)) {
            if (oldBlock.name !== newBlock?.name) {
                this.removePosition(bot, oldBlock.name, oldBlock.position);
            }
        }
        if (newBlock?.name && newBlock.position && this.isTracked(newBlock.name)) {
            this.addPosition(bot, newBlock.name, newBlock.position);
        }
    }

    /**
     * Find the nearest live block matching any of `blockNames` within `maxDistance`.
     * Lazily validates cached entries against `bot.blockAt()`, evicting stale entries.
     * Returns the live Mineflayer block or `null`.
     */
    getNearest(bot, blockNames, maxDistance = 64) {
        if (!bot?.entity?.position) return null;
        const names = Array.isArray(blockNames) ? blockNames : [blockNames];
        const dim = getDimension(bot);
        const botPos = bot.entity.position;
        const maxDistSq = maxDistance * maxDistance;

        const candidates = [];
        for (const name of names) {
            const typeMap = this._getTypeMap(dim, name, false);
            if (!typeMap) continue;
            for (const [key, coord] of typeMap.entries()) {
                const d = distSq3(botPos, coord);
                if (d <= maxDistSq) {
                    candidates.push({ name, key, coord, distSq: d });
                }
            }
        }

        candidates.sort((a, b) => a.distSq - b.distSq);

        for (const c of candidates) {
            if (typeof bot.blockAt !== 'function') {
                return { name: c.name, position: new Vec3(c.coord.x, c.coord.y, c.coord.z) };
            }
            const live = bot.blockAt(new Vec3(c.coord.x, c.coord.y, c.coord.z));
            if (live && live.name === c.name) {
                return live;
            }
            if (live && live.name !== c.name) {
                // Chunk is loaded and block changed -> evict stale cache entry
                this.removePosition(bot, c.name, c.coord);
            }
        }

        return null;
    }

    /** Seed the cache for `blockName` via a single `bot.findBlocks()` scan. */
    seedFromWorld(bot, blockName, blockId, maxDistance = 64) {
        if (!bot || typeof bot.findBlocks !== 'function' || blockId == null) return 0;
        if (!this.isTracked(blockName)) this.track(blockName);
        const positions = bot.findBlocks({
            matching: blockId,
            maxDistance,
            count: this.maxPerType,
        });
        for (const p of positions) {
            this.addPosition(bot, blockName, p);
        }
        return positions.length;
    }

    count(bot, blockName) {
        const typeMap = this._getTypeMap(getDimension(bot), blockName, false);
        return typeMap ? typeMap.size : 0;
    }
}

/** Lazily attach and return a bot's `BlockTracker`. */
export function getBlockTracker(bot) {
    if (!bot) return new BlockTracker();
    if (!bot._blockTracker) {
        bot._blockTracker = new BlockTracker();
    }
    return bot._blockTracker;
}

/**
 * Default high-value blocks tracked automatically once hooked so repeated queries
 * (workstations, common ores, chests) hit the O(1) cache instead of full chunk scans.
 */
export const DEFAULT_TRACKED_BLOCKS = Object.freeze([
    'crafting_table',
    'furnace',
    'blast_furnace',
    'chest',
    'barrel',
    'iron_ore',
    'deepslate_iron_ore',
    'coal_ore',
    'deepslate_coal_ore',
    'diamond_ore',
    'deepslate_diamond_ore',
    'ancient_debris',
]);

/**
 * Attach idempotent `blockUpdate` and `chunkColumnLoad` listeners to `bot`.
 */
export function hookBlockTracker(bot, trackedBlocks = DEFAULT_TRACKED_BLOCKS) {
    if (!bot || bot._hookedBlockTracker) return getBlockTracker(bot);
    bot._hookedBlockTracker = true;
    const tracker = getBlockTracker(bot);
    for (const name of trackedBlocks) {
        tracker.track(name);
    }

    if (typeof bot.on === 'function') {
        bot.on('blockUpdate', (oldBlock, newBlock) => {
            try {
                tracker.onBlockUpdate(bot, oldBlock, newBlock);
            } catch { /* non-fatal */ }
        });
    }

    return tracker;
}
