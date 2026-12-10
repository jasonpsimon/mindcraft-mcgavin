/**
 * Smart Vein Coalescing & Y-Level Branch Mining (Baritone `MineProcess` pattern, Phase 3 / #39).
 *
 *   1. `ORE_OPTIMAL_Y`: declarative lookup table (Code Rule 1) mapping ores to
 *      their optimal Minecraft 1.18+ distribution Y-levels.
 *   2. `coalesceVeinOrder(bot, candidates, maxVein)`: groups vertically stacked and
 *      face-adjacent ore blocks so the bot mines 2–3 connected ores in a single pass
 *      instead of bouncing across caves, while downgrading blocks with falling
 *      sand/gravel directly overhead (`FALLING_BLOCKS`).
 *   3. `planBranchStep(bot, oreName, branchState)`: anchors `branchPoint` when no
 *      ores are visible and steps outward along a safe tunnel heading at the ore's
 *      optimal Y-level, steering around lava via `isSafeToBreak5Neighbor`.
 */

import Vec3 from 'vec3';
import { FALLING_BLOCKS, isSafeToBreak5Neighbor } from '../navigation/baritone_safety.js';

export const ORE_OPTIMAL_Y = Object.freeze({
    diamond_ore: -59,
    deepslate_diamond_ore: -59,
    diamond: -59,
    redstone_ore: -59,
    deepslate_redstone_ore: -59,
    gold_ore: -16,
    deepslate_gold_ore: -16,
    lapis_ore: 0,
    deepslate_lapis_ore: 0,
    iron_ore: 16,
    deepslate_iron_ore: 16,
    iron: 16,
    copper_ore: 48,
    deepslate_copper_ore: 48,
    coal_ore: 48,
    deepslate_coal_ore: 48,
    coal: 48,
    ancient_debris: 15,
    nether_gold_ore: 15,
    nether_quartz_ore: 48,
});

const BRANCH_HEADINGS = Object.freeze([
    { name: 'east', dx: 1, dz: 0 },
    { name: 'south', dx: 0, dz: 1 },
    { name: 'west', dx: -1, dz: 0 },
    { name: 'north', dx: 0, dz: -1 },
]);

function posKey(p) {
    return `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
}

function distSq(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const dz = a.z - b.z;
    return dx * dx + dy * dy + dz * dz;
}

/**
 * Look up the optimal mining Y-level for `oreName` (returns `null` for non-ores).
 */
export function getOptimalMiningY(oreName) {
    if (!oreName) return null;
    const key = String(oreName).toLowerCase().trim();
    return Object.prototype.hasOwnProperty.call(ORE_OPTIMAL_Y, key) ? ORE_OPTIMAL_Y[key] : null;
}

/**
 * Baritone `MineProcess.coalesce()`:
 * Reorders `candidates` starting from the nearest safe ore block, pulling in
 * vertically stacked (`above()`/`below()`) and face-adjacent connected vein blocks
 * immediately after it so the bot mines whole clusters in one stop.
 * Blocks with falling sand/gravel directly overhead (`+Y`) are downgraded to the
 * end of the list so safe blocks are always mined first.
 */
export function coalesceVeinOrder(bot, candidates, maxVein = 8) {
    if (!Array.isArray(candidates) || candidates.length <= 1) return candidates || [];

    const hasFallingAbove = (block) => {
        if (!bot || typeof bot.blockAt !== 'function' || !block?.position) return false;
        const above = bot.blockAt(new Vec3(
            Math.floor(block.position.x),
            Math.floor(block.position.y) + 1,
            Math.floor(block.position.z),
        ));
        return Boolean(above?.name && FALLING_BLOCKS.has(above.name));
    };

    const safeBlocks = [];
    const fallingRiskBlocks = [];
    for (const b of candidates) {
        if (hasFallingAbove(b)) fallingRiskBlocks.push(b);
        else safeBlocks.push(b);
    }

    const ordered = [];
    const byKey = new Map();
    for (const b of safeBlocks) {
        byKey.set(posKey(b.position || b), b);
    }

    const botPos = bot?.entity?.position;
    const remaining = [...safeBlocks];
    if (botPos) {
        remaining.sort((a, b) => distSq(botPos, a.position || a) - distSq(botPos, b.position || b));
    }

    const visited = new Set();
    const neighborOffsets = [
        [0, 1, 0], [0, -1, 0], // prioritize vertical stack coalesce first
        [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1],
    ];

    for (const seed of remaining) {
        const seedKey = posKey(seed.position || seed);
        if (visited.has(seedKey)) continue;

        // BFS within this vein up to maxVein blocks
        const queue = [seed];
        visited.add(seedKey);
        let veinCount = 0;

        while (queue.length > 0 && veinCount < maxVein) {
            const cur = queue.shift();
            ordered.push(cur);
            veinCount++;

            const p = cur.position || cur;
            for (const [dx, dy, dz] of neighborOffsets) {
                const nk = posKey({ x: p.x + dx, y: p.y + dy, z: p.z + dz });
                if (visited.has(nk)) continue;
                const nb = byKey.get(nk);
                if (nb) {
                    visited.add(nk);
                    queue.push(nb);
                }
            }
        }
    }

    return ordered.concat(fallingRiskBlocks);
}

/**
 * Plan the next Y-level branch-mining waypoint when no target ores are visible.
 * Anchors `branchState.anchor` on first call, descends/ascends toward the ore's
 * optimal Y-level (`ORE_OPTIMAL_Y`), and picks a heading whose immediate 3 blocks
 * pass `isSafeToBreak5Neighbor` (steering around lava pockets).
 *
 * @param {object} bot - Mineflayer bot
 * @param {string} oreName - Target ore name (e.g. 'diamond_ore', 'iron_ore')
 * @param {object} [branchState] - Mutable state object persisted across branch steps
 * @param {number} [stepLength=8] - Horizontal distance per branch hop
 * @returns {{ target: Vec3, heading: string, targetY: number, anchored: boolean } | null}
 */
export function planBranchStep(bot, oreName, branchState = {}, stepLength = 8) {
    const pos = bot?.entity?.position;
    if (!pos) return null;

    const curX = Math.floor(pos.x);
    const curY = Math.floor(pos.y);
    const curZ = Math.floor(pos.z);

    if (!branchState.anchor) {
        branchState.anchor = new Vec3(curX, curY, curZ);
        branchState.headingIndex = branchState.headingIndex ?? 0;
        branchState.stepsTaken = 0;
    }

    const optimalY = getOptimalMiningY(oreName);
    const targetY = optimalY !== null ? optimalY : curY;

    // Try current heading first, then rotate through alternatives if lava is ahead
    for (let attempt = 0; attempt < BRANCH_HEADINGS.length; attempt++) {
        const idx = (branchState.headingIndex + attempt) % BRANCH_HEADINGS.length;
        const h = BRANCH_HEADINGS[idx];

        let headingSafe = true;
        for (let step = 1; step <= 3; step++) {
            const feetPos = new Vec3(curX + h.dx * step, curY, curZ + h.dz * step);
            const headPos = new Vec3(curX + h.dx * step, curY + 1, curZ + h.dz * step);
            if (!isSafeToBreak5Neighbor(bot, feetPos) || !isSafeToBreak5Neighbor(bot, headPos)) {
                headingSafe = false;
                break;
            }
        }

        if (headingSafe) {
            branchState.headingIndex = idx;
            branchState.stepsTaken = (branchState.stepsTaken || 0) + 1;
            // Nudge Y smoothly toward optimalY (max 6 blocks per hop)
            const yDelta = Math.max(-6, Math.min(6, targetY - curY));
            const nextY = curY + yDelta;
            return {
                target: new Vec3(curX + h.dx * stepLength, nextY, curZ + h.dz * stepLength),
                heading: h.name,
                targetY,
                anchored: true,
            };
        }
    }

    return null; // surrounded by hazards in all 4 directions
}
