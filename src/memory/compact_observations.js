/**
 * Compact Observation Helpers for Small-Context Local & Cloud Models
 * (Phase 5 / #41, Voyager + MemorySmith patterns).
 *
 * Reduces per-turn prompt bloat while improving situational accuracy:
 *   1. `buildCompactVoxels(bot, radius)`: deduplicated set of nearby non-air
 *      blocks + `"underground"` biome override when `skyLight < 8` and `y < 60`
 *      so the LLM doesn't think it's in `"plains"` while deep inside a cave.
 *   2. `buildNearestEntities(bot, maxCount, maxDist)`: nearest-first compact
 *      entity list (`zombie (6m), cow (11m)`).
 *   3. `computeInventoryDiff(prevCounts, currCounts)`: compact delta string
 *      (`+3 raw_iron, -1 oak_planks`) for action feedback instead of dumping
 *      the entire inventory repeatedly.
 *   4. `filterTaskRelevantInventory(invCounts, goalText, maxItems)`: prioritizes
 *      tools, food, and goal-keyword-matching items under tight token budgets.
 */

import Vec3 from 'vec3';

const AIR_SET = new Set(['air', 'cave_air', 'void_air']);

const CORE_UTILITY_ITEMS = new Set([
    'crafting_table', 'furnace', 'torch', 'coal', 'charcoal', 'stick',
    'water_bucket', 'bucket', 'shield', 'bow', 'arrow', 'flint_and_steel',
]);

/**
 * Determine effective biome name with Voyager's `"underground"` override:
 * when `y < 60` and skyLight is `< 8` (covered by roof/cave), report `"underground"`
 * instead of the surface biome name.
 */
export function getEffectiveBiome(bot, surfaceBiome = 'unknown') {
    const pos = bot?.entity?.position;
    if (!pos) return surfaceBiome;
    const y = Math.floor(pos.y);
    if (y < 60 && typeof bot?.world?.getSkyLight === 'function') {
        try {
            const skyLight = bot.world.getSkyLight(new Vec3(Math.floor(pos.x), y, Math.floor(pos.z)));
            if (typeof skyLight === 'number' && skyLight < 8) {
                return 'underground';
            }
        } catch { /* ignore */ }
    }
    return surfaceBiome;
}

/**
 * Deduplicated sorted list of nearby non-air block names within `radius` (Voyager voxels).
 */
export function buildCompactVoxels(bot, radius = 6, maxTypes = 20) {
    const pos = bot?.entity?.position;
    if (!pos || typeof bot.blockAt !== 'function') return [];
    const originX = Math.floor(pos.x);
    const originY = Math.floor(pos.y);
    const originZ = Math.floor(pos.z);

    const seen = new Set();
    for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -2; dy <= 3; dy++) {
            for (let dz = -radius; dz <= radius; dz++) {
                const blk = bot.blockAt(new Vec3(originX + dx, originY + dy, originZ + dz));
                if (!blk?.name || AIR_SET.has(blk.name)) continue;
                seen.add(blk.name);
                if (seen.size >= maxTypes) return Array.from(seen).sort();
            }
        }
    }
    return Array.from(seen).sort();
}

/**
 * Nearest-first compact entity summary (`"zombie (6m), cow (11m)"`).
 */
export function buildNearestEntities(bot, maxCount = 8, maxDist = 24) {
    const pos = bot?.entity?.position;
    if (!pos || !bot?.entities) return [];
    const maxDistSq = maxDist * maxDist;
    const list = [];

    for (const ent of Object.values(bot.entities)) {
        if (!ent?.position || ent === bot.entity) continue;
        const label = ent.username || ent.name || ent.displayName;
        if (!label || label === 'item') continue;
        const dx = ent.position.x - pos.x;
        const dy = ent.position.y - pos.y;
        const dz = ent.position.z - pos.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq > maxDistSq) continue;
        list.push({ name: label, dist: Math.round(Math.sqrt(dSq)), distSq: dSq });
    }

    list.sort((a, b) => a.distSq - b.distSq);
    return list.slice(0, maxCount).map(e => `${e.name} (${e.dist}m)`);
}

/**
 * Compute a concise inventory delta string between two `{ [item]: count }` snapshots.
 * Returns `""` when nothing changed.
 */
export function computeInventoryDiff(prevCounts = {}, currCounts = {}) {
    const keys = new Set([...Object.keys(prevCounts || {}), ...Object.keys(currCounts || {})]);
    const changes = [];
    for (const k of Array.from(keys).sort()) {
        const before = prevCounts?.[k] || 0;
        const after = currCounts?.[k] || 0;
        const delta = after - before;
        if (delta > 0) changes.push(`+${delta} ${k}`);
        else if (delta < 0) changes.push(`${delta} ${k}`);
    }
    return changes.join(', ');
}

/**
 * Filter an inventory counts map to the most task-relevant items under tight
 * token budgets (prioritizes active goal keywords, tools/armor, and core utility items).
 */
export function filterTaskRelevantInventory(invCounts = {}, goalText = '', maxItems = 12) {
    const entries = Object.entries(invCounts || {}).filter(([, qty]) => qty > 0);
    if (entries.length <= maxItems) {
        return Object.fromEntries(entries);
    }

    const goalTokens = String(goalText || '')
        .toLowerCase()
        .split(/[^a-z0-9_]+/)
        .filter(t => t.length >= 3);

    const scored = entries.map(([name, qty]) => {
        let priority = 0;
        if (goalTokens.some(tok => name.includes(tok))) priority += 100;
        if (/_(pickaxe|sword|axe|shovel|helmet|chestplate|leggings|boots)$/.test(name)) priority += 50;
        if (CORE_UTILITY_ITEMS.has(name)) priority += 30;
        if (/^(cooked_|golden_|bread|baked_potato|apple)/.test(name)) priority += 25;
        return { name, qty, priority };
    });

    scored.sort((a, b) => b.priority - a.priority || b.qty - a.qty);
    return Object.fromEntries(scored.slice(0, maxItems).map(s => [s.name, s.qty]));
}
