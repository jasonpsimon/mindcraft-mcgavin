/**
 * Deterministic Recursive Item Acquisition Engine (AltoClef `ResourceTask` + Odyssey `obtainItem`).
 *
 * Resolves Minecraft tech-tree goals (Wood → Stone → Iron → Shield → Diamond)
 * with ZERO LLM calls using a 5-stage waterfall:
 *   1. Inventory check (all slots including armor + offhand)
 *   2. Nearby ground drop pickup
 *   3. Known ContainerMemory withdrawal (chests/barrels/shulkers)
 *   4. Recursive prerequisite resolution (tools, crafting table, furnace, fuel, ingredients)
 *   5. Execution via hardened skills (craft / smelt / mine / hunt)
 *
 * Safety invariants:
 *   - Scoped `BehaviourStack` protection frames protect target outputs and all
 *     prerequisites from `autoDiscardAllJunk` and always pop in `finally`.
 *   - Strict cycle guard (`visited` Set), `maxDepth` (default 8), and
 *     `bot.interrupt_code` / `AbortSignal` checks prevent runaway recursion.
 *   - Injectable `ops` allow full deterministic Vitest testing without a live server.
 */

import Vec3 from 'vec3';
import * as skills from '../library/skills.js';
import * as world from '../library/world.js';
import * as mc from '../../utils/mcdata.js';
import { getBehaviourStack } from './behaviour_stack.js';
import { getContainerMemory, recordContainerSnapshot } from '../container_memory.js';
import {
    PICKAXE_BY_TIER,
    normalizeItemName,
    expandItemGroup,
    resolveItemSpec,
    getBestPickaxeTier,
    countOwnedItems,
    pickConcretePlanksName,
} from './item_catalogue.js';

const DEFAULT_MAX_DEPTH = 14;
const CONTAINER_SEARCH_RANGE = 48;

function isAborted(bot, signal) {
    return Boolean(bot?.interrupt_code || signal?.aborted);
}

/**
 * Default live Mineflayer skill bindings. Tests can pass a partial `ops` object
 * to stub individual world operations cleanly.
 */
function buildDefaultOps() {
    return {
        async pickupNearbyItems(bot) {
            return await skills.pickupNearbyItems(bot);
        },

        async withdrawFromContainer(bot, entry, itemName, count) {
            await skills.goToPosition(bot, entry.x, entry.y, entry.z, 2);
            const block = bot.blockAt(new Vec3(entry.x, entry.y, entry.z));
            if (!block) return 0;
            const container = await bot.openContainer(block);
            let taken = 0;
            try {
                const matches = container.containerItems().filter(i => i.name === itemName);
                let remaining = count;
                for (const item of matches) {
                    if (remaining <= 0) break;
                    const amt = Math.min(remaining, item.count);
                    await container.withdraw(item.type, null, amt);
                    taken += amt;
                    remaining -= amt;
                }
                recordContainerSnapshot(bot, block, container);
            } finally {
                await container.close();
            }
            return taken;
        },

        hasNearbyBlock(bot, blockName, range = 16) {
            return Boolean(world.getNearestBlock(bot, blockName, range));
        },

        async craftRecipe(bot, itemName, batches) {
            return await skills.craftRecipe(bot, itemName, batches);
        },

        async smeltItem(bot, inputName, count) {
            return await skills.smeltItem(bot, inputName, count);
        },

        async collectBlocks(bot, blockNames, count) {
            // Try the first candidate; collectBlock already handles bidirectional ore
            // variants and log-family expansion when configured.
            for (const blockName of blockNames) {
                if (bot.interrupt_code) return false;
                const ok = await skills.collectBlock(bot, blockName, count);
                if (ok) return true;
            }
            return false;
        },

        async huntMobs(bot, mobNames, count) {
            for (const mobName of mobNames) {
                if (bot.interrupt_code) return false;
                const killed = await skills.attackNearest(bot, mobName, true);
                if (killed) {
                    await skills.pickupNearbyItems(bot);
                    return true;
                }
            }
            return false;
        },

        getVanillaRecipes(itemName) {
            try {
                return mc.getItemCraftingRecipes(itemName);
            } catch {
                return null;
            }
        },
    };
}

/**
 * Deterministically acquire at least `targetCount` of `rawItemName`.
 *
 * @param {object} bot - Mineflayer bot instance
 * @param {string} rawItemName - Target item name or generic group (e.g. 'iron_pickaxe', 'log')
 * @param {number} [targetCount=1] - Desired total inventory count
 * @param {object} [options]
 * @param {number} [options.maxDepth=8]
 * @param {AbortSignal} [options.signal]
 * @param {object} [options.ops] - Optional skill overrides (for testing)
 * @param {object} [options.containerMemory] - Optional ContainerMemory instance
 * @returns {Promise<{ ok: boolean, item: string, count: number, reason: string, steps: string[] }>}
 */
export async function obtainItem(bot, rawItemName, targetCount = 1, options = {}) {
    const ops = { ...buildDefaultOps(), ...(options.ops || {}) };
    const steps = [];
    const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
    const containerMem = options.containerMemory || getContainerMemory(bot);

    return await _obtainRecursive(bot, rawItemName, Math.max(1, Math.floor(targetCount)), {
        depth: 0,
        maxDepth,
        visited: new Set(),
        signal: options.signal || null,
        ops,
        containerMem,
        steps,
    });
}

async function _obtainRecursive(bot, rawItemName, targetCount, ctx) {
    const { canonical, strategy, spec } = resolveItemSpec(rawItemName);
    if (!canonical) {
        return { ok: false, item: rawItemName, count: 0, reason: 'invalid_item_name', steps: ctx.steps };
    }

    if (isAborted(bot, ctx.signal)) {
        return { ok: false, item: canonical, count: countOwnedItems(bot, canonical), reason: 'interrupted', steps: ctx.steps };
    }

    // Stage 1: Inventory check (includes armor slots + offhand)
    const initialOwned = countOwnedItems(bot, canonical);
    if (initialOwned >= targetCount) {
        return { ok: true, item: canonical, count: initialOwned, reason: 'already_owned', steps: ctx.steps };
    }

    if (ctx.depth >= ctx.maxDepth) {
        return { ok: false, item: canonical, count: initialOwned, reason: `max_depth_exceeded(${ctx.maxDepth})`, steps: ctx.steps };
    }
    if (ctx.visited.has(canonical)) {
        return { ok: false, item: canonical, count: initialOwned, reason: `dependency_cycle(${canonical})`, steps: ctx.steps };
    }

    const nextVisited = new Set(ctx.visited);
    nextVisited.add(canonical);
    const childCtx = { ...ctx, depth: ctx.depth + 1, visited: nextVisited };

    const behaviour = getBehaviourStack(bot);
    const protectList = expandItemGroup(canonical);

    return await behaviour.withFrame({ protectItems: protectList }, async () => {
        // Stage 2: Check nearby ground drops if any matching item entity is close
        if (hasMatchingGroundDrop(bot, protectList, 12)) {
            ctx.steps.push(`pickup:${canonical}`);
            try {
                await ctx.ops.pickupNearbyItems(bot);
            } catch (e) {
                console.warn(`[ObtainItem] pickupNearbyItems failed for ${canonical}: ${e.message}`);
            }
            const afterPickup = countOwnedItems(bot, canonical);
            if (afterPickup >= targetCount) {
                return { ok: true, item: canonical, count: afterPickup, reason: 'ground_pickup', steps: ctx.steps };
            }
        }

        // Stage 3: Withdraw from known ContainerMemory before mining/crafting from scratch
        const chestHit = ctx.containerMem?.findNearestWithItem(bot, protectList, CONTAINER_SEARCH_RANGE);
        if (chestHit) {
            const needFromChest = targetCount - countOwnedItems(bot, canonical);
            const toTake = Math.min(needFromChest, chestHit.available);
            if (toTake > 0) {
                ctx.steps.push(`chest:${chestHit.matchedItem}x${toTake}`);
                console.log(`[ObtainItem] Withdrawing ${toTake} ${chestHit.matchedItem} from known ${chestHit.entry.type} at (${chestHit.entry.x},${chestHit.entry.y},${chestHit.entry.z})`);
                try {
                    await ctx.ops.withdrawFromContainer(bot, chestHit.entry, chestHit.matchedItem, toTake);
                } catch (e) {
                    console.warn(`[ObtainItem] Container withdrawal failed for ${chestHit.matchedItem}: ${e.message}`);
                }
                const afterChest = countOwnedItems(bot, canonical);
                if (afterChest >= targetCount) {
                    return { ok: true, item: canonical, count: afterChest, reason: 'container_withdrawal', steps: ctx.steps };
                }
            }
        }

        if (isAborted(bot, ctx.signal)) {
            return { ok: false, item: canonical, count: countOwnedItems(bot, canonical), reason: 'interrupted', steps: ctx.steps };
        }

        // Stage 4 & 5: Strategy dispatch
        const missing = targetCount - countOwnedItems(bot, canonical);
        if (missing <= 0) {
            return { ok: true, item: canonical, count: countOwnedItems(bot, canonical), reason: 'already_owned', steps: ctx.steps };
        }

        if (strategy === 'craft') {
            return await _executeCraft(bot, canonical, targetCount, missing, spec, childCtx);
        }
        if (strategy === 'smelt') {
            return await _executeSmelt(bot, canonical, targetCount, missing, spec, childCtx);
        }
        if (strategy === 'mine') {
            return await _executeMine(bot, canonical, targetCount, missing, spec, childCtx);
        }
        if (strategy === 'mob') {
            return await _executeMob(bot, canonical, targetCount, missing, spec, childCtx);
        }

        // Fallback: check minecraft-data recipes for vanilla items not in CRAFT_CATALOGUE
        const vanillaRecipes = ctx.ops.getVanillaRecipes(canonical);
        if (Array.isArray(vanillaRecipes) && vanillaRecipes.length > 0 && vanillaRecipes[0]?.[0]) {
            const [ingredients, outputCount = 1] = vanillaRecipes[0];
            const derivedSpec = {
                ingredients,
                outputCount: outputCount || 1,
                needsTable: Object.values(ingredients).reduce((a, b) => a + b, 0) > 4,
            };
            return await _executeCraft(bot, canonical, targetCount, missing, derivedSpec, childCtx);
        }

        return {
            ok: false,
            item: canonical,
            count: countOwnedItems(bot, canonical),
            reason: `unsupported_item(${canonical})`,
            steps: ctx.steps,
        };
    });
}

async function _executeCraft(bot, canonical, targetCount, missing, spec, childCtx) {
    const batches = Math.max(1, Math.ceil(missing / (spec.outputCount || 1)));
    const ingredientProtections = [];
    for (const ing of Object.keys(spec.ingredients)) {
        ingredientProtections.push(...expandItemGroup(ing));
    }
    if (spec.needsTable) ingredientProtections.push('crafting_table');

    const behaviour = getBehaviourStack(bot);
    return await behaviour.withFrame({ protectItems: ingredientProtections }, async () => {
        // Ensure crafting table is available FIRST so crafting the table
        // cannot consume planks already gathered for the target recipe.
        if (spec.needsTable && !childCtx.ops.hasNearbyBlock(bot, 'crafting_table', 16)) {
            if (countOwnedItems(bot, 'crafting_table') < 1) {
                const tableRes = await _obtainRecursive(bot, 'crafting_table', 1, childCtx);
                if (!tableRes.ok) {
                    return {
                        ok: false,
                        item: canonical,
                        count: countOwnedItems(bot, canonical),
                        reason: `missing_crafting_table: ${tableRes.reason}`,
                        steps: childCtx.steps,
                    };
                }
            }
        }

        // Resolve every ingredient recursively. Run up to 2 passes so that if
        // crafting a downstream ingredient (e.g. `stick` consuming `planks`)
        // depletes an earlier ingredient for the same recipe, we top it back up
        // before invoking craftRecipe.
        for (let pass = 0; pass < 2; pass++) {
            let anyShortfall = false;
            for (const [ing, perBatch] of Object.entries(spec.ingredients)) {
                const needed = perBatch * batches;
                if (countOwnedItems(bot, ing) >= needed) continue;
                anyShortfall = true;
                const res = await _obtainRecursive(bot, ing, needed, childCtx);
                if (!res.ok) {
                    return {
                        ok: false,
                        item: canonical,
                        count: countOwnedItems(bot, canonical),
                        reason: `missing_ingredient(${ing}): ${res.reason}`,
                        steps: childCtx.steps,
                    };
                }
            }
            if (!anyShortfall) break;
        }

        if (isAborted(bot, childCtx.signal)) {
            return { ok: false, item: canonical, count: countOwnedItems(bot, canonical), reason: 'interrupted', steps: childCtx.steps };
        }

        const craftName = canonical === 'planks' ? pickConcretePlanksName(bot) : canonical;
        childCtx.steps.push(`craft:${craftName}x${batches}`);
        console.log(`[ObtainItem] Crafting ${craftName} (batches=${batches}, target=${targetCount})`);
        const crafted = await childCtx.ops.craftRecipe(bot, craftName, batches);
        const owned = countOwnedItems(bot, canonical);
        if (crafted && owned >= targetCount) {
            return { ok: true, item: canonical, count: owned, reason: 'crafted', steps: childCtx.steps };
        }
        return {
            ok: false,
            item: canonical,
            count: owned,
            reason: crafted ? `craft_shortfall(${owned}/${targetCount})` : `craft_failed(${craftName})`,
            steps: childCtx.steps,
        };
    });
}

async function _executeSmelt(bot, canonical, targetCount, missing, spec, childCtx) {
    const neededInput = missing;
    const neededCoal = Math.max(1, Math.ceil(missing / (spec.itemsPerCoal || 8)));
    const protectList = [
        ...expandItemGroup(spec.input),
        'coal', 'charcoal', 'furnace',
    ];

    const behaviour = getBehaviourStack(bot);
    return await behaviour.withFrame({ protectItems: protectList }, async () => {
        // 1. Obtain raw input
        const inputRes = await _obtainRecursive(bot, spec.input, neededInput, childCtx);
        if (!inputRes.ok) {
            return {
                ok: false,
                item: canonical,
                count: countOwnedItems(bot, canonical),
                reason: `missing_smelt_input(${spec.input}): ${inputRes.reason}`,
                steps: childCtx.steps,
            };
        }

        // 2. Ensure fuel (prefer existing coal/charcoal/planks; otherwise mine coal)
        const hasCoal = countOwnedItems(bot, 'coal') + countOwnedItems(bot, 'charcoal');
        if (hasCoal < neededCoal && countOwnedItems(bot, 'planks') < missing) {
            const coalRes = await _obtainRecursive(bot, 'coal', neededCoal, childCtx);
            if (!coalRes.ok && countOwnedItems(bot, 'fuel') === 0) {
                return {
                    ok: false,
                    item: canonical,
                    count: countOwnedItems(bot, canonical),
                    reason: `missing_fuel: ${coalRes.reason}`,
                    steps: childCtx.steps,
                };
            }
        }

        // 3. Ensure furnace is nearby or in inventory
        if (!childCtx.ops.hasNearbyBlock(bot, 'furnace', 16) && countOwnedItems(bot, 'furnace') < 1) {
            const furnaceRes = await _obtainRecursive(bot, 'furnace', 1, childCtx);
            if (!furnaceRes.ok) {
                return {
                    ok: false,
                    item: canonical,
                    count: countOwnedItems(bot, canonical),
                    reason: `missing_furnace: ${furnaceRes.reason}`,
                    steps: childCtx.steps,
                };
            }
        }

        if (isAborted(bot, childCtx.signal)) {
            return { ok: false, item: canonical, count: countOwnedItems(bot, canonical), reason: 'interrupted', steps: childCtx.steps };
        }

        childCtx.steps.push(`smelt:${spec.input}x${missing}`);
        console.log(`[ObtainItem] Smelting ${missing} ${spec.input} -> ${canonical}`);
        const smelted = await childCtx.ops.smeltItem(bot, spec.input, missing);
        const owned = countOwnedItems(bot, canonical);
        if (smelted && owned >= targetCount) {
            return { ok: true, item: canonical, count: owned, reason: 'smelted', steps: childCtx.steps };
        }
        return {
            ok: false,
            item: canonical,
            count: owned,
            reason: smelted ? `smelt_shortfall(${owned}/${targetCount})` : `smelt_failed(${spec.input})`,
            steps: childCtx.steps,
        };
    });
}

async function _executeMine(bot, canonical, targetCount, missing, spec, childCtx) {
    // Dimension check (e.g., ancient_debris requires Nether)
    if (spec.dimension && bot?.game?.dimension && !bot.game.dimension.includes(spec.dimension)) {
        return {
            ok: false,
            item: canonical,
            count: countOwnedItems(bot, canonical),
            reason: `wrong_dimension(need=${spec.dimension}, have=${bot.game.dimension})`,
            steps: childCtx.steps,
        };
    }

    // Ensure pickaxe tier requirement is satisfied before mining
    if (spec.minTier > 0) {
        const currentTier = getBestPickaxeTier(bot);
        if (currentTier < spec.minTier) {
            const requiredPickaxe = PICKAXE_BY_TIER[spec.minTier];
            if (requiredPickaxe) {
                const toolRes = await _obtainRecursive(bot, requiredPickaxe, 1, childCtx);
                if (!toolRes.ok) {
                    return {
                        ok: false,
                        item: canonical,
                        count: countOwnedItems(bot, canonical),
                        reason: `missing_pickaxe(${requiredPickaxe}): ${toolRes.reason}`,
                        steps: childCtx.steps,
                    };
                }
            }
        }
    }

    if (isAborted(bot, childCtx.signal)) {
        return { ok: false, item: canonical, count: countOwnedItems(bot, canonical), reason: 'interrupted', steps: childCtx.steps };
    }

    childCtx.steps.push(`mine:${canonical}x${missing}`);
    console.log(`[ObtainItem] Mining ${missing} ${canonical} (blocks=${spec.blocks.slice(0, 3).join(',')})`);
    const mined = await childCtx.ops.collectBlocks(bot, spec.blocks, missing);
    const owned = countOwnedItems(bot, canonical);
    if (owned >= targetCount) {
        return { ok: true, item: canonical, count: owned, reason: 'mined', steps: childCtx.steps };
    }
    return {
        ok: false,
        item: canonical,
        count: owned,
        reason: mined ? `mine_shortfall(${owned}/${targetCount})` : `mine_failed(${canonical})`,
        steps: childCtx.steps,
    };
}

async function _executeMob(bot, canonical, targetCount, missing, spec, childCtx) {
    childCtx.steps.push(`hunt:${spec.mobs[0]}->${canonical}`);
    console.log(`[ObtainItem] Hunting ${spec.mobs.join('/')} for ${missing} ${canonical}`);
    const ok = await childCtx.ops.huntMobs(bot, spec.mobs, missing);
    const owned = countOwnedItems(bot, canonical);
    if (owned >= targetCount) {
        return { ok: true, item: canonical, count: owned, reason: 'mob_drop', steps: childCtx.steps };
    }
    return {
        ok: false,
        item: canonical,
        count: owned,
        reason: ok ? `mob_shortfall(${owned}/${targetCount})` : `mob_not_found(${spec.mobs[0]})`,
        steps: childCtx.steps,
    };
}

function hasMatchingGroundDrop(bot, allowedNames, maxDistance) {
    if (!bot?.entities || !bot?.entity?.position) return false;
    const allowed = new Set(allowedNames);
    const pos = bot.entity.position;
    for (const ent of Object.values(bot.entities)) {
        if (!ent || ent.name !== 'item' || !ent.position) continue;
        const dx = ent.position.x - pos.x;
        const dy = ent.position.y - pos.y;
        const dz = ent.position.z - pos.z;
        if (dx * dx + dy * dy + dz * dz > maxDistance * maxDistance) continue;
        // Mineflayer dropped item metadata may expose itemName or objectType;
        // if item name is unavailable, allow pickup only when very close (<4 blocks).
        const droppedName = ent.getDroppedItem?.()?.name;
        if (droppedName) {
            if (allowed.has(droppedName)) return true;
        } else if (dx * dx + dy * dy + dz * dz <= 16) {
            return true;
        }
    }
    return false;
}
