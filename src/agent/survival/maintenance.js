/**
 * Zero-LLM Survival Maintenance Loops (Phase 4 / #40).
 *
 * Three deterministic, idle-safe maintenance subsystems:
 *   1. Hygiene Watchdog (AltoClef `PlayerInteractionFixChain`):
 *      releases stuck sneak, closes abandoned container windows, clears stuck
 *      cursor items, and upgrades equipped armor from inventory.
 *   2. Safe Auto-Sleep & Bed Placement (AltoClef `PlaceBedAndSetSpawnTask`):
 *      at dusk/night outside protected zones when safe from hostiles, finds a
 *      clear 3×2×1 footprint, places bed, sleeps, listens for respawn/failure
 *      chat messages, and reclaims the bed at dawn.
 *   3. Auto-Craft Basic Needs (#33 expansion):
 *      deterministically crafts sticks when planks >= 4 & sticks < 8, crafts
 *      torches when coal >= 1 & sticks >= 1 & torches < 16, and smelts raw ore
 *      or cooks raw meat when carrying fuel near a furnace.
 */

import Vec3 from 'vec3';
import { countOwnedItems, GENERIC_GROUPS } from '../planner/item_catalogue.js';

const ARMOR_TIER_RANK = Object.freeze({
    leather: 1,
    golden: 2,
    chainmail: 3,
    iron: 4,
    diamond: 5,
    netherite: 6,
});

const ARMOR_SLOTS = Object.freeze([
    { suffix: '_helmet', slotIndex: 5, destination: 'head' },
    { suffix: '_chestplate', slotIndex: 6, destination: 'torso' },
    { suffix: '_leggings', slotIndex: 7, destination: 'legs' },
    { suffix: '_boots', slotIndex: 8, destination: 'feet' },
]);

const BED_SET = new Set(GENERIC_GROUPS.bed);
const AIR_NAMES = new Set(['air', 'cave_air', 'void_air']);

const SMELTABLE_MAINTENANCE = Object.freeze([
    'raw_iron', 'raw_gold', 'raw_copper',
    'beef', 'porkchop', 'mutton', 'chicken', 'cod', 'salmon', 'rabbit', 'potato',
]);

function getArmorTier(itemName) {
    if (!itemName) return 0;
    for (const [tier, rank] of Object.entries(ARMOR_TIER_RANK)) {
        if (itemName.startsWith(`${tier}_`)) return rank;
    }
    return 0;
}

/**
 * Hygiene Watchdog (AltoClef `PlayerInteractionFixChain`).
 * Safe to invoke periodically when idle. Returns list of actions taken.
 */
export async function runHygieneWatchdog(bot) {
    const actions = [];
    if (!bot) return actions;

    // 1. Release stuck sneak control state
    if (bot.controlState?.sneak && typeof bot.setControlState === 'function') {
        try {
            bot.setControlState('sneak', false);
            actions.push('release_sneak');
        } catch { /* ignore */ }
    }

    // 2. Close abandoned container/furnace window
    if (bot.currentWindow && typeof bot.closeWindow === 'function') {
        try {
            await bot.closeWindow(bot.currentWindow);
            actions.push('close_abandoned_window');
        } catch { /* ignore */ }
    }

    // 3. Clear stuck cursor item back into an empty inventory slot
    if (bot.inventory?.selectedItem && typeof bot.putAway === 'function') {
        try {
            const emptySlot = typeof bot.inventory.firstEmptyInventorySlot === 'function'
                ? bot.inventory.firstEmptyInventorySlot()
                : null;
            if (emptySlot != null) {
                await bot.putAway(emptySlot);
                actions.push('clear_cursor_item');
            }
        } catch { /* ignore */ }
    }

    // 4. Equip higher-tier armor sitting in inventory
    const slots = bot.inventory?.slots || [];
    const invItems = typeof bot.inventory?.items === 'function' ? bot.inventory.items() : [];
    for (const spec of ARMOR_SLOTS) {
        const equipped = slots[spec.slotIndex];
        const equippedRank = getArmorTier(equipped?.name);
        let bestCandidate = null;
        let bestRank = equippedRank;

        for (const item of invItems) {
            if (!item?.name || !item.name.endsWith(spec.suffix)) continue;
            const rank = getArmorTier(item.name);
            if (rank > bestRank) {
                bestRank = rank;
                bestCandidate = item;
            }
        }

        if (bestCandidate && typeof bot.equip === 'function') {
            try {
                await bot.equip(bestCandidate, spec.destination);
                actions.push(`equip:${bestCandidate.name}`);
            } catch { /* ignore */ }
        }
    }

    return actions;
}

/**
 * Check whether current world conditions allow safe auto-sleeping (AltoClef `PlaceBedAndSetSpawnTask`).
 */
export function canAutoSleepNow(bot, { isInProtectedZone = null, hasNearbyHostile = null } = {}) {
    if (!bot?.entity?.position) return { ok: false, reason: 'no_bot_position' };

    const rawDim = String(bot.game?.dimension || 'overworld').replace(/^minecraft:/, '');
    if (rawDim !== 'overworld') {
        return { ok: false, reason: `wrong_dimension(${rawDim})` };
    }

    const tod = typeof bot.time?.timeOfDay === 'number' ? bot.time.timeOfDay : 0;
    const isNight = tod >= 12541 && tod <= 23458;
    const isThunder = Boolean(bot.isRaining && bot.thunderState > 0);
    if (!isNight && !isThunder) {
        return { ok: false, reason: 'daytime' };
    }

    if (typeof isInProtectedZone === 'function') {
        const p = bot.entity.position;
        if (isInProtectedZone(bot, p.x, p.y, p.z)) {
            return { ok: false, reason: 'inside_protected_zone' };
        }
    }

    if (typeof hasNearbyHostile === 'function' && hasNearbyHostile(bot, 10)) {
        return { ok: false, reason: 'hostiles_nearby' };
    }

    const hasBedInInv = countOwnedItems(bot, 'bed') > 0;
    return { ok: hasBedInInv, reason: hasBedInInv ? 'ready' : 'no_bed' };
}

/**
 * Find a clear, flat 3×2×1 footprint near the bot suitable for placing a bed
 * (2 horizontal blocks with solid floor underneath and 2 blocks of air clearance).
 */
export function findSafeBedFootprint(bot, isInProtectedZone = null) {
    if (!bot?.entity?.position || typeof bot.blockAt !== 'function') return null;
    const origin = bot.entity.position.floored();

    for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
            if (dx === 0 && dz === 0) continue;
            const headPos = origin.offset(dx, 0, dz);
            const footPos = origin.offset(dx + 1, 0, dz);

            if (typeof isInProtectedZone === 'function') {
                if (isInProtectedZone(bot, headPos.x, headPos.y, headPos.z)) continue;
                if (isInProtectedZone(bot, footPos.x, footPos.y, footPos.z)) continue;
            }

            const floor1 = bot.blockAt(headPos.offset(0, -1, 0));
            const floor2 = bot.blockAt(footPos.offset(0, -1, 0));
            const air1a = bot.blockAt(headPos);
            const air1b = bot.blockAt(headPos.offset(0, 1, 0));
            const air2a = bot.blockAt(footPos);
            const air2b = bot.blockAt(footPos.offset(0, 1, 0));

            const solidFloor = floor1 && !AIR_NAMES.has(floor1.name) && floor1.name !== 'lava' && floor1.name !== 'water'
                && floor2 && !AIR_NAMES.has(floor2.name) && floor2.name !== 'lava' && floor2.name !== 'water';
            const clearVolume = air1a && AIR_NAMES.has(air1a.name)
                && air1b && AIR_NAMES.has(air1b.name)
                && air2a && AIR_NAMES.has(air2a.name)
                && air2b && AIR_NAMES.has(air2b.name);

            if (solidFloor && clearVolume) {
                return { headPos, footPos };
            }
        }
    }
    return null;
}

/**
 * Evaluate zero-LLM basic maintenance crafting/smelting needs (#33 expansion).
 * Returns `{ action: 'craft' | 'smelt', item, count } | null`.
 */
export function evaluateAutoCraftNeeds(bot, { hasNearbyFurnace = false } = {}) {
    if (!bot) return null;

    // 1. Auto-craft sticks when carrying planks >= 4 and sticks < 8
    const planks = countOwnedItems(bot, 'planks');
    const sticks = countOwnedItems(bot, 'stick');
    if (planks >= 4 && sticks < 8) {
        return { action: 'craft', item: 'stick', count: 1 };
    }

    // 2. Auto-craft torches when carrying coal >= 1, sticks >= 1, and torches < 16
    const coal = countOwnedItems(bot, 'coal') + countOwnedItems(bot, 'charcoal');
    const torches = countOwnedItems(bot, 'torch');
    if (coal >= 1 && sticks >= 1 && torches < 16) {
        return { action: 'craft', item: 'torch', count: 1 };
    }

    // 3. Auto-smelt raw ores or cook raw meat when near a furnace with fuel
    const hasFuel = coal >= 1 || planks >= 2;
    if (hasNearbyFurnace && hasFuel) {
        for (const itemName of SMELTABLE_MAINTENANCE) {
            const qty = countOwnedItems(bot, itemName);
            if (qty > 0) {
                return { action: 'smelt', item: itemName, count: Math.min(qty, 8) };
            }
        }
    }

    return null;
}

export function findBedItemInInventory(bot) {
    const items = typeof bot?.inventory?.items === 'function' ? bot.inventory.items() : [];
    return items.find(i => i?.name && BED_SET.has(i.name)) || null;
}
