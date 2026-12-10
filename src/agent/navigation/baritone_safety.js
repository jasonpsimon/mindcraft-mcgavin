/**
 * Baritone-inspired Navigation & Mining Safety Heuristics (Phase 3 / #39).
 *
 * Pure, deterministic safety checks ported from Baritone + mineflayer-statemachine:
 *   1. 5-neighbor `avoidBreaking` check (`+Y, +X, -X, +Z, -Z`): rejects breaking blocks
 *      adjacent to lava/flowing liquids or unsupported falling sand/gravel/dripstone.
 *   2. Diagonal corner hazard rejection (`lava`, `magma_block`, `fire`, `cactus`, `sweet_berry_bush`).
 *   3. 5-step lookahead path verification + `isSafeToCancel` (never cancel mid-air over drop).
 *   4. `StandingPositionCosts` (`scoreStandingPosition` / `findBestInteractPosition`):
 *      penalizes standing directly on top of (+30) or underneath (+10) the block being mined.
 *   5. Spherical hostile avoidance (`computeHostileAvoidancePenalty`), ignoring neutral
 *      daytime spiders and non-aggro zombified piglins.
 */

import Vec3 from 'vec3';

export const FLUID_BLOCKS = Object.freeze(new Set([
    'lava',
    'flowing_lava',
    'water',
    'flowing_water',
]));

export const LAVA_BLOCKS = Object.freeze(new Set([
    'lava',
    'flowing_lava',
]));

export const FALLING_BLOCKS = Object.freeze(new Set([
    'sand',
    'red_sand',
    'gravel',
    'anvil',
    'chipped_anvil',
    'damaged_anvil',
    'pointed_dripstone',
    'suspicious_sand',
    'suspicious_gravel',
    'white_concrete_powder', 'orange_concrete_powder', 'magenta_concrete_powder',
    'light_blue_concrete_powder', 'yellow_concrete_powder', 'lime_concrete_powder',
    'pink_concrete_powder', 'gray_concrete_powder', 'light_gray_concrete_powder',
    'cyan_concrete_powder', 'purple_concrete_powder', 'blue_concrete_powder',
    'brown_concrete_powder', 'green_concrete_powder', 'red_concrete_powder',
    'black_concrete_powder',
]));

export const CONTACT_HAZARD_BLOCKS = Object.freeze(new Set([
    'lava',
    'flowing_lava',
    'fire',
    'soul_fire',
    'magma_block',
    'cactus',
    'sweet_berry_bush',
    'wither_rose',
    'campfire',
    'soul_campfire',
    'powder_snow',
]));

const AIR_NAMES = new Set(['air', 'cave_air', 'void_air']);

const FIVE_NEIGHBOR_OFFSETS = [
    [0, 1, 0],   // +Y (ceiling / above)
    [1, 0, 0],   // +X
    [-1, 0, 0],  // -X
    [0, 0, 1],   // +Z
    [0, 0, -1],  // -Z
];

function safeBlockAt(bot, x, y, z) {
    if (!bot || typeof bot.blockAt !== 'function') return null;
    try {
        return bot.blockAt(new Vec3(Math.floor(x), Math.floor(y), Math.floor(z)));
    } catch {
        return null;
    }
}

/**
 * Baritone 5-neighbor `avoidBreaking` check (+Y, +X, -X, +Z, -Z).
 *
 * Returns `{ safe: boolean, reason: string | null }`:
 *   - Rejects breaking if ANY of the 5 neighbors is lava or water (preventing
 *     opening lava/flood pockets into tunnels).
 *   - Rejects breaking if `+Y` is a falling block (sand/gravel/dripstone) unless
 *     `options.allowFallingAbove` is explicitly set.
 *   - Rejects breaking if a horizontal neighbor is a falling block resting on air
 *     (unsupported horizontal gravel/sand collapse).
 */
export function checkSafeToBreak5Neighbor(bot, pos, options = {}) {
    if (!bot || !pos) return { safe: true, reason: null };
    const bx = Math.floor(pos.x);
    const by = Math.floor(pos.y);
    const bz = Math.floor(pos.z);
    const allowWater = Boolean(options.allowWater);
    const allowFallingAbove = Boolean(options.allowFallingAbove);

    for (const [dx, dy, dz] of FIVE_NEIGHBOR_OFFSETS) {
        const nb = safeBlockAt(bot, bx + dx, by + dy, bz + dz);
        if (!nb?.name) continue;

        if (LAVA_BLOCKS.has(nb.name)) {
            return { safe: false, reason: `adjacent_lava(${dx},${dy},${dz})` };
        }
        if (!allowWater && FLUID_BLOCKS.has(nb.name)) {
            return { safe: false, reason: `adjacent_fluid(${nb.name}@${dx},${dy},${dz})` };
        }
        if (dy === 1 && !allowFallingAbove && FALLING_BLOCKS.has(nb.name)) {
            return { safe: false, reason: `falling_block_above(${nb.name})` };
        }
        if (dy === 0 && FALLING_BLOCKS.has(nb.name)) {
            const belowNb = safeBlockAt(bot, bx + dx, by - 1, bz + dz);
            if (!belowNb || AIR_NAMES.has(belowNb.name) || FLUID_BLOCKS.has(belowNb.name)) {
                return { safe: false, reason: `unsupported_falling_neighbor(${nb.name})` };
            }
        }
    }

    return { safe: true, reason: null };
}

/** Boolean convenience wrapper around `checkSafeToBreak5Neighbor`. */
export function isSafeToBreak5Neighbor(bot, blockOrPos, options = {}) {
    const pos = blockOrPos?.position || blockOrPos;
    return checkSafeToBreak5Neighbor(bot, pos, options).safe;
}

/**
 * Baritone diagonal corner hazard rejection.
 * For a diagonal move `(fx, fy, fz) -> (tx, ty, tz)`, inspects both corner blocks
 * `(tx, y, fz)` and `(fx, y, tz)` at feet (`y`), head (`y+1`), and floor (`y-1`)
 * for lava/magma/fire/cactus/berry-bush hazards.
 */
export function hasDiagonalHazard(bot, fromPos, toPos) {
    if (!bot || !fromPos || !toPos) return false;
    const fx = Math.floor(fromPos.x);
    const fy = Math.floor(fromPos.y);
    const fz = Math.floor(fromPos.z);
    const tx = Math.floor(toPos.x);
    const tz = Math.floor(toPos.z);

    if (fx === tx || fz === tz) return false; // not diagonal

    const corners = [
        [tx, fz],
        [fx, tz],
    ];
    for (const [cx, cz] of corners) {
        for (const dy of [-1, 0, 1]) {
            const b = safeBlockAt(bot, cx, fy + dy, cz);
            if (b?.name && CONTACT_HAZARD_BLOCKS.has(b.name)) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Baritone 5-step lookahead path safety verification.
 * Scans up to `lookahead` upcoming path nodes for newly flowed lava/fire/contact
 * hazards at feet/head/floor or diagonal corner hazards.
 */
export function isPathAheadSafe(bot, pathNodes, lookahead = 5) {
    if (!bot || !Array.isArray(pathNodes) || pathNodes.length === 0) {
        return { safe: true, reason: null, hazardPos: null };
    }
    const limit = Math.min(pathNodes.length, lookahead);
    let prev = bot.entity?.position || null;

    for (let i = 0; i < limit; i++) {
        const node = pathNodes[i];
        if (!node) continue;
        const nx = Math.floor(node.x);
        const ny = Math.floor(node.y);
        const nz = Math.floor(node.z);

        const feet = safeBlockAt(bot, nx, ny, nz);
        const head = safeBlockAt(bot, nx, ny + 1, nz);
        const floor = safeBlockAt(bot, nx, ny - 1, nz);

        if (feet?.name && CONTACT_HAZARD_BLOCKS.has(feet.name)) {
            return { safe: false, reason: `path_feet_hazard(${feet.name})`, hazardPos: { x: nx, y: ny, z: nz } };
        }
        if (head?.name && LAVA_BLOCKS.has(head.name)) {
            return { safe: false, reason: `path_head_lava`, hazardPos: { x: nx, y: ny + 1, z: nz } };
        }
        if (floor?.name && LAVA_BLOCKS.has(floor.name)) {
            return { safe: false, reason: `path_floor_lava`, hazardPos: { x: nx, y: ny - 1, z: nz } };
        }
        if (prev && hasDiagonalHazard(bot, prev, node)) {
            return { safe: false, reason: 'path_diagonal_hazard', hazardPos: { x: nx, y: ny, z: nz } };
        }
        prev = node;
    }

    return { safe: true, reason: null, hazardPos: null };
}

/**
 * Baritone `safeToCancel` check.
 * Returns `false` if the bot is currently airborne over a drop (>2 blocks of air
 * below feet) or over lava — preventing mid-jump / mid-bridge cancellations that
 * drop the bot into a ravine or lava pit.
 */
export function isSafeToCancel(bot) {
    const entity = bot?.entity;
    if (!entity?.position) return true;
    if (entity.onGround || entity.isInWater) return true;

    const px = Math.floor(entity.position.x);
    const py = Math.floor(entity.position.y);
    const pz = Math.floor(entity.position.z);

    // Check up to 3 blocks below feet; if solid non-hazard ground is within 2 blocks, safe.
    for (let dy = 1; dy <= 3; dy++) {
        const b = safeBlockAt(bot, px, py - dy, pz);
        if (!b || AIR_NAMES.has(b.name)) continue;
        if (LAVA_BLOCKS.has(b.name)) return false;
        return dy <= 2;
    }
    return false; // airborne over >3-block drop
}

/**
 * `StandingPositionCosts` (mineflayer-statemachine / Baritone pattern).
 * Lower score = better standing position for mining or interacting with `targetPos`.
 *   - Standing directly ON TOP of target (+30): avoids digging out own floor.
 *   - Standing directly UNDERNEATH target (+10): avoids gravel/lava falling on head.
 *   - Standing adjacent to lava/fire or on air (+25): avoids unsafe footing.
 */
export function scoreStandingPosition(bot, standPos, targetPos) {
    const sx = Math.floor(standPos.x);
    const sy = Math.floor(standPos.y);
    const sz = Math.floor(standPos.z);
    const tx = Math.floor(targetPos.x);
    const ty = Math.floor(targetPos.y);
    const tz = Math.floor(targetPos.z);

    const dx = sx - tx;
    const dy = sy - ty;
    const dz = sz - tz;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

    let cost = dist;

    // Directly on top of target block
    if (sx === tx && sz === tz && sy === ty + 1) {
        cost += 30;
    }
    // Directly underneath target block
    if (sx === tx && sz === tz && sy < ty) {
        cost += 10;
    }
    // Ideal reach band is 1.5–3.5 blocks
    if (dist > 4.2) {
        cost += 20;
    }

    if (bot && typeof bot.blockAt === 'function') {
        const floor = safeBlockAt(bot, sx, sy - 1, sz);
        const feet = safeBlockAt(bot, sx, sy, sz);
        const head = safeBlockAt(bot, sx, sy + 1, sz);
        if (!floor || AIR_NAMES.has(floor.name) || CONTACT_HAZARD_BLOCKS.has(floor.name)) {
            cost += 25;
        }
        if (feet && (!AIR_NAMES.has(feet.name) || CONTACT_HAZARD_BLOCKS.has(feet.name))) {
            cost += 25;
        }
        if (head && (!AIR_NAMES.has(head.name) || CONTACT_HAZARD_BLOCKS.has(head.name))) {
            cost += 25;
        }
    }

    return cost;
}

/**
 * Find the safest standable position within reach (radius 3) of `targetPos`.
 */
export function findBestInteractPosition(bot, targetPos) {
    if (!bot || !targetPos) return null;
    const tx = Math.floor(targetPos.x);
    const ty = Math.floor(targetPos.y);
    const tz = Math.floor(targetPos.z);

    let bestPos = null;
    let bestCost = Infinity;

    for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
            for (let dy = -1; dy <= 2; dy++) {
                if (dx === 0 && dy === 0 && dz === 0) continue;
                const cand = new Vec3(tx + dx, ty + dy, tz + dz);
                const floor = safeBlockAt(bot, cand.x, cand.y - 1, cand.z);
                const feet = safeBlockAt(bot, cand.x, cand.y, cand.z);
                const head = safeBlockAt(bot, cand.x, cand.y + 1, cand.z);
                if (!floor || AIR_NAMES.has(floor.name) || CONTACT_HAZARD_BLOCKS.has(floor.name)) continue;
                if (feet && !AIR_NAMES.has(feet.name)) continue;
                if (head && !AIR_NAMES.has(head.name)) continue;

                const cost = scoreStandingPosition(bot, cand, targetPos);
                if (cost < bestCost) {
                    bestCost = cost;
                    bestPos = cand;
                }
            }
        }
    }

    return bestPos;
}

const HOSTILE_MOB_NAMES = new Set([
    'zombie', 'husk', 'drowned', 'skeleton', 'stray', 'bogged',
    'creeper', 'spider', 'cave_spider', 'witch', 'pillager',
    'vindicator', 'evoker', 'ravager', 'phantom', 'blaze',
    'ghast', 'wither_skeleton', 'piglin_brute', 'hoglin',
    'magma_cube', 'slime', 'silverfish', 'endermite', 'warden',
    'breeze', 'guardian', 'elder_guardian',
]);

/**
 * Baritone `Avoidance.applySpherical` cost multiplier (1.0 = normal, 1.5 = avoid).
 * Applies 1.5× avoidance within `radius` (default 8) of active hostile mobs,
 * ignoring daytime spiders (neutral in daylight) and non-aggro zombified piglins.
 */
export function computeHostileAvoidancePenalty(bot, pos, radius = 8) {
    if (!bot?.entities || !pos) return 1.0;
    const isDaytime = typeof bot.time?.timeOfDay === 'number'
        ? (bot.time.timeOfDay >= 0 && bot.time.timeOfDay < 12500)
        : false;
    const radiusSq = radius * radius;

    for (const entity of Object.values(bot.entities)) {
        if (!entity?.position || !entity.name) continue;
        if (entity.name === 'zombified_piglin' || entity.name === 'zombie_pigman') {
            continue; // neutral unless provoked
        }
        if (entity.name === 'spider' && isDaytime) {
            continue; // daytime spiders are neutral
        }
        if (!HOSTILE_MOB_NAMES.has(entity.name)) continue;

        const dx = entity.position.x - pos.x;
        const dy = entity.position.y - pos.y;
        const dz = entity.position.z - pos.z;
        if (dx * dx + dy * dy + dz * dz <= radiusSq) {
            return 1.5;
        }
    }
    return 1.0;
}
