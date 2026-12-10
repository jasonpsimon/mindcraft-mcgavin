import * as mc from "../../../utils/mcdata.js";
import * as world from "../world.js";
import Vec3 from 'vec3';
import settings from "../../../../settings.js";
import { withBotLock } from '../../bot_mutex.js';
import { wrapSkill } from '../../../observability/skill_lifecycle.js';
import { log } from './_shared.js';
import { getDiscardSuggestions } from '../../../utils/inventory_utils.js';
// cross-domain: crafting calls these during complex recipes
import { placeBlock, collectBlock } from './blocks.js';
import { goToNearestBlock } from './movement.js';


async function _impl_craftRecipe(bot, itemName, num=1) {
    /**
     * Attempt to craft the given item name from a recipe. May craft many items.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item name to craft.
     * @returns {Promise<boolean>} true if the recipe was crafted, false otherwise.
     * @example
     * await skills.craftRecipe(bot, "stick");
     **/
    let placedTable = false;

    const craftingRecipes = mc.getItemCraftingRecipes(itemName);
    if (!craftingRecipes || craftingRecipes.length == 0) {
        log(bot, `${itemName} is either not an item, or it does not have a crafting recipe!`);
        return false;
    }

    // get recipes that don't require a crafting table
    let recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, null);
    let craftingTable = null;
    const craftingTableRange = 16;
    placeTable: if (!recipes || recipes.length === 0) {
        recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, true);
        if(!recipes || recipes.length === 0) break placeTable; //Don't bother going to the table if we don't have the required resources.

        // Look for crafting table
        craftingTable = world.getNearestBlock(bot, 'crafting_table', craftingTableRange);
        if (craftingTable === null){

            // Try to place crafting table
            let hasTable = world.getInventoryCounts(bot)['crafting_table'] > 0;
            if (hasTable) {
                let pos = world.getNearestFreeSpace(bot, 1, 6);
                await placeBlock(bot, 'crafting_table', pos.x, pos.y, pos.z);
                craftingTable = world.getNearestBlock(bot, 'crafting_table', craftingTableRange);
                if (craftingTable) {
                    recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, craftingTable);
                    placedTable = true;
                }
            }
            else {
                log(bot, `Crafting ${itemName} requires a crafting table.`)
                return false;
            }
        }
        else {
            recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, craftingTable);
        }
    }
    if (!recipes || recipes.length === 0) {
        // Voyager `failedCraftFeedback` pattern: compare all recipes for itemName
        // against current inventory and report the recipe with the fewest missing items
        // so the LLM (or AutoRecovery) knows exact shortfalls instead of guessing.
        const inv = world.getInventoryCounts(bot);
        const allRecipes = mc.getItemCraftingRecipes(itemName) || [];
        let bestMissing = null;
        let bestMissingTotal = Infinity;
        for (const [reqMap] of allRecipes) {
            if (!reqMap) continue;
            const shortfalls = [];
            let totalShort = 0;
            for (const [key, reqQty] of Object.entries(reqMap)) {
                const have = inv[key] || 0;
                if (have < reqQty) {
                    const diff = reqQty - have;
                    shortfalls.push(`${diff} more ${key}`);
                    totalShort += diff;
                }
            }
            if (totalShort < bestMissingTotal) {
                bestMissingTotal = totalShort;
                bestMissing = shortfalls;
            }
        }
        const missingStr = (bestMissing && bestMissing.length > 0)
            ? bestMissing.join(', ')
            : Object.entries(allRecipes[0][0]).map(([key, value]) => `${key}: ${value}`).join(', ');
        const emptySlots = bot.inventory.emptySlotCount();
        let hint = `You do not have the resources to craft a ${itemName}. You need: ${missingStr}.`;
        if (emptySlots === 0) {
            const currentGoal = bot._goalHint || null;
            const { message: discardAdvice } = getDiscardSuggestions(bot, 5, currentGoal);
            hint += ` Your inventory is FULL (0 empty slots). ${discardAdvice} Then use !collectBlocks to gather what you need.`;
        } else {
            hint += ` Use !collectBlocks to gather the missing items.`;
        }
        log(bot, hint);
        if (placedTable) {
            await collectBlock(bot, 'crafting_table', 1);
        }
        return false;
    }

    if (craftingTable && bot.entity.position.distanceTo(craftingTable.position) > 4) {
        await goToNearestBlock(bot, 'crafting_table', 4, craftingTableRange);
    }

    const recipe = recipes[0];
    console.log('crafting...');
    //Check that the agent has sufficient items to use the recipe `num` times.
    const inventory = world.getInventoryCounts(bot); //Items in the agents inventory
    const requiredIngredients = mc.ingredientsFromPrismarineRecipe(recipe); //Items required to use the recipe once.
    const craftLimit = mc.calculateLimitingResource(inventory, requiredIngredients);

    await bot.craft(recipe, Math.min(craftLimit.num, num), craftingTable);
    if(craftLimit.num<num) log(bot, `Not enough ${craftLimit.limitingResource} to craft ${num}, crafted ${craftLimit.num}. You now have ${world.getInventoryCounts(bot)[itemName]} ${itemName}.`);
    else log(bot, `Successfully crafted ${itemName}, you now have ${world.getInventoryCounts(bot)[itemName]} ${itemName}.`);
    if (placedTable) {
        await collectBlock(bot, 'crafting_table', 1);
    }

    //Equip any armor the bot may have crafted.
    //There is probablly a more efficient method than checking the entire inventory but this is all mineflayer-armor-manager provides. :P
    bot.armorManager.equipAll();

    return true;
}

export const craftRecipe = wrapSkill('craftRecipe', _impl_craftRecipe);


async function _impl_smeltItem(bot, itemName, num=1) {
    /**
     * Puts 1 coal in furnace and smelts the given item name, waits until the furnace runs out of fuel or input items.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item name to smelt. Ores must contain "raw" like raw_iron.
     * @param {number} num, the number of items to smelt. Defaults to 1.
     * @returns {Promise<boolean>} true if the item was smelted, false otherwise. Fail
     * @example
     * await skills.smeltItem(bot, "raw_iron");
     * await skills.smeltItem(bot, "beef");
     **/

    if (!mc.isSmeltable(itemName)) {
        log(bot, `Cannot smelt ${itemName}. Hint: make sure you are smelting the 'raw' item.`);
        return false;
    }

    let placedFurnace = false;
    let furnaceBlock = undefined;
    const furnaceRange = 16;
    furnaceBlock = world.getNearestBlock(bot, 'furnace', furnaceRange);
    if (!furnaceBlock){
        // Try to place furnace
        let hasFurnace = world.getInventoryCounts(bot)['furnace'] > 0;
        if (hasFurnace) {
            let pos = world.getNearestFreeSpace(bot, 1, furnaceRange);
            await placeBlock(bot, 'furnace', pos.x, pos.y, pos.z);
            furnaceBlock = world.getNearestBlock(bot, 'furnace', furnaceRange);
            placedFurnace = true;
        }
    }
    if (!furnaceBlock){
        log(bot, `There is no furnace nearby and you have no furnace.`)
        return false;
    }
    if (bot.entity.position.distanceTo(furnaceBlock.position) > 4) {
        await goToNearestBlock(bot, 'furnace', 4, furnaceRange);
    }
    bot.modes.pause('unstuck');
    await bot.lookAt(furnaceBlock.position);

    console.log('smelting...');
    const furnace = await bot.openFurnace(furnaceBlock);
    let total = 0;
    let smelted_item = null;
    try {
        // check if the furnace is already smelting something
        let input_item = furnace.inputItem();
        if (input_item && input_item.type !== mc.getItemId(itemName) && input_item.count > 0) {
            log(bot, `The furnace is currently smelting ${mc.getItemName(input_item.type)}.`);
            return false;
        }
        // check if the bot has enough items to smelt
        let inv_counts = world.getInventoryCounts(bot);
        if (!inv_counts[itemName] || inv_counts[itemName] < num) {
            log(bot, `You do not have enough ${itemName} to smelt.`);
            return false;
        }

        // fuel the furnace (AltoClef best-fit fuel matching: prefer the fuel whose
        // burn capacity minimizes overshoot waste for `num` items, falling back to
        // mc.getSmeltingFuel).
        if (!furnace.fuelItem() && !(furnace.fuelSeconds > 0)) {
            let fuel = _selectBestFitFuel(bot, num) || mc.getSmeltingFuel(bot);
            if (!fuel) {
                log(bot, `You have no fuel to smelt ${itemName}, you need coal, charcoal, or wood.`);
                return false;
            }
            log(bot, `Using ${fuel.name} as fuel.`);

            const perUnit = mc.getFuelSmeltOutput(fuel.name) || 1;
            const put_fuel = Math.ceil(num / perUnit);

            if (fuel.count < put_fuel) {
                log(bot, `You don't have enough ${fuel.name} to smelt ${num} ${itemName}; you need ${put_fuel}.`);
                return false;
            }
            await furnace.putFuel(fuel.type, null, put_fuel);
            log(bot, `Added ${put_fuel} ${mc.getItemName(fuel.type)} to furnace fuel.`);
            console.log(`Added ${put_fuel} ${mc.getItemName(fuel.type)} to furnace fuel.`);
        }
        // put the items in the furnace
        await furnace.putInput(mc.getItemId(itemName), null, num);
        // wait for the items to smelt
        await new Promise(resolve => setTimeout(resolve, 200));
        let last_collected = Date.now();
        while (total < num) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            if (furnace.outputItem()) {
                smelted_item = await furnace.takeOutput();
                if (smelted_item) {
                    total += smelted_item.count;
                    last_collected = Date.now();
                }
            }
            if (Date.now() - last_collected > 11000) {
                break; // if nothing has been collected in 11 seconds, stop
            }
            if (bot.interrupt_code) {
                break;
            }
        }
        // take all remaining in input/fuel slots
        if (furnace.inputItem()) {
            await furnace.takeInput();
        }
        if (furnace.fuelItem()) {
            await furnace.takeFuel();
        }
    } finally {
        // Always close the furnace window even on early return or throw so we never
        // leak an open container window that blocks subsequent interactions.
        try {
            await bot.closeWindow(furnace);
        } catch (closeErr) {
            console.warn('[SmeltItem] Failed to close furnace window:', closeErr.message);
        }
        if (placedFurnace) {
            await collectBlock(bot, 'furnace', 1);
        }
    }

    if (total === 0) {
        log(bot, `Failed to smelt ${itemName}.`);
        return false;
    }
    if (total < num) {
        log(bot, `Only smelted ${total} ${mc.getItemName(smelted_item.type)}.`);
        return false;
    }
    log(bot, `Successfully smelted ${itemName}, got ${total} ${mc.getItemName(smelted_item.type)}.`);
    return true;
}

/**
 * AltoClef best-fit fuel selector: among valid furnace fuels in inventory that can
 * cover `num` items, pick the stack whose `put_fuel * perUnit - num` overshoot is
 * smallest (so smelting 1 iron uses 1 plank/stick instead of burning a coal block).
 */
function _selectBestFitFuel(bot, num) {
    const items = bot?.inventory?.items?.() || [];
    let best = null;
    let bestWaste = Infinity;
    for (const item of items) {
        if (!item?.name) continue;
        const perUnit = mc.getFuelSmeltOutput(item.name);
        if (!perUnit || perUnit <= 0) continue;
        const neededUnits = Math.ceil(num / perUnit);
        if (item.count < neededUnits) continue;
        const waste = (neededUnits * perUnit) - num;
        if (waste < bestWaste) {
            bestWaste = waste;
            best = item;
        }
    }
    return best;
}

export const smeltItem = wrapSkill('smeltItem', _impl_smeltItem);

async function _impl_clearNearestFurnace(bot) {
    /**
     * Clears the nearest furnace of all items.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @returns {Promise<boolean>} true if the furnace was cleared, false otherwise.
     * @example
     * await skills.clearNearestFurnace(bot);
     **/
    let furnaceBlock = world.getNearestBlock(bot, 'furnace', 32);
    if (!furnaceBlock) {
        log(bot, `No furnace nearby to clear.`);
        return false;
    }
    if (bot.entity.position.distanceTo(furnaceBlock.position) > 4) {
        await goToNearestBlock(bot, 'furnace', 4, 32);
    }

    console.log('clearing furnace...');
    const furnace = await bot.openFurnace(furnaceBlock);
    console.log('opened furnace...')
    // take the items out of the furnace
    let smelted_item, intput_item, fuel_item;
    if (furnace.outputItem())
        smelted_item = await furnace.takeOutput();
    if (furnace.inputItem())
        intput_item = await furnace.takeInput();
    if (furnace.fuelItem())
        fuel_item = await furnace.takeFuel();
    console.log(smelted_item, intput_item, fuel_item)
    let smelted_name = smelted_item ? `${smelted_item.count} ${smelted_item.name}` : `0 smelted items`;
    let input_name = intput_item ? `${intput_item.count} ${intput_item.name}` : `0 input items`;
    let fuel_name = fuel_item ? `${fuel_item.count} ${fuel_item.name}` : `0 fuel items`;
    log(bot, `Cleared furnace, received ${smelted_name}, ${input_name}, and ${fuel_name}.`);
    return true;

}
export const clearNearestFurnace = wrapSkill('clearNearestFurnace', _impl_clearNearestFurnace);
