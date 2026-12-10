/**
 * Declarative Item Acquisition Catalogue (AltoClef `TaskCatalogue` + Odyssey JSON tables + Voyager aliases).
 *
 * Single lookup-table registry (CODE_RULES.md Rule 1) mapping Minecraft item names
 * and generic groups (`log`, `planks`, `cobble`, `wool`, `fuel`) to deterministic
 * acquisition specs (`mine`, `craft`, `smelt`, `mob`).
 *
 * Consumed by `src/agent/planner/obtain_item.js` to resolve tech-tree chains
 * (Wood → Stone → Iron → Shield → Diamond) with zero LLM round-trips.
 */

// Common LLM / human naming mistakes → canonical minecraft-data item IDs (Voyager pattern)
export const ITEM_ALIASES = Object.freeze({
    wood_pickaxe: 'wooden_pickaxe',
    wood_sword: 'wooden_sword',
    wood_axe: 'wooden_axe',
    wood_shovel: 'wooden_shovel',
    wood_hoe: 'wooden_hoe',
    gold_pickaxe: 'golden_pickaxe',
    gold_sword: 'golden_sword',
    gold_axe: 'golden_axe',
    gold_helmet: 'golden_helmet',
    gold_chestplate: 'golden_chestplate',
    gold_leggings: 'golden_leggings',
    gold_boots: 'golden_boots',
    leather_cap: 'leather_helmet',
    leather_tunic: 'leather_chestplate',
    leather_pants: 'leather_leggings',
    lapis_lazuli_ore: 'lapis_ore',
    iron: 'iron_ingot',
    gold: 'gold_ingot',
    copper: 'copper_ingot',
    wood: 'log',
    plank: 'planks',
    sticks: 'stick',
    torches: 'torch',
    cobble: 'cobblestone',
});

// Generic item groups summed together when checking inventory or gathering
export const GENERIC_GROUPS = Object.freeze({
    log: [
        'oak_log', 'birch_log', 'spruce_log', 'dark_oak_log', 'jungle_log',
        'acacia_log', 'mangrove_log', 'cherry_log', 'pale_oak_log',
    ],
    planks: [
        'oak_planks', 'birch_planks', 'spruce_planks', 'dark_oak_planks', 'jungle_planks',
        'acacia_planks', 'mangrove_planks', 'cherry_planks', 'bamboo_planks', 'pale_oak_planks',
    ],
    cobble: ['cobblestone', 'cobbled_deepslate'],
    wool: [
        'white_wool', 'orange_wool', 'magenta_wool', 'light_blue_wool', 'yellow_wool',
        'lime_wool', 'pink_wool', 'gray_wool', 'light_gray_wool', 'cyan_wool',
        'purple_wool', 'blue_wool', 'brown_wool', 'green_wool', 'red_wool', 'black_wool',
    ],
    bed: [
        'white_bed', 'orange_bed', 'magenta_bed', 'light_blue_bed', 'yellow_bed',
        'lime_bed', 'pink_bed', 'gray_bed', 'light_gray_bed', 'cyan_bed',
        'purple_bed', 'blue_bed', 'brown_bed', 'green_bed', 'red_bed', 'black_bed',
    ],
    fuel: [
        'coal', 'charcoal',
        'oak_planks', 'birch_planks', 'spruce_planks', 'dark_oak_planks', 'jungle_planks',
        'acacia_planks', 'mangrove_planks', 'cherry_planks', 'bamboo_planks', 'pale_oak_planks',
        'oak_log', 'birch_log', 'spruce_log', 'dark_oak_log', 'jungle_log',
        'acacia_log', 'mangrove_log', 'cherry_log', 'pale_oak_log',
    ],
});

// Pickaxe tier table (tier index → minimum pickaxe item name)
export const PICKAXE_BY_TIER = Object.freeze([
    null,              // 0: hand
    'wooden_pickaxe',  // 1: stone, coal_ore, cobblestone
    'stone_pickaxe',   // 2: iron_ore, copper_ore, lapis_ore
    'iron_pickaxe',    // 3: diamond_ore, gold_ore, redstone_ore, emerald_ore
    'diamond_pickaxe', // 4: obsidian, ancient_debris
]);

export const PICKAXE_TIER_RANK = Object.freeze({
    wooden_pickaxe: 1,
    golden_pickaxe: 1,
    stone_pickaxe: 2,
    iron_pickaxe: 3,
    diamond_pickaxe: 4,
    netherite_pickaxe: 5,
});

// Mineable resources: item → { blocks, minTier, optimalY, dimension? }
export const MINE_CATALOGUE = Object.freeze({
    log:            { blocks: GENERIC_GROUPS.log, minTier: 0, optimalY: 64 },
    oak_log:        { blocks: ['oak_log'], minTier: 0, optimalY: 64 },
    birch_log:      { blocks: ['birch_log'], minTier: 0, optimalY: 64 },
    spruce_log:     { blocks: ['spruce_log'], minTier: 0, optimalY: 64 },
    dark_oak_log:   { blocks: ['dark_oak_log'], minTier: 0, optimalY: 64 },
    jungle_log:     { blocks: ['jungle_log'], minTier: 0, optimalY: 64 },
    acacia_log:     { blocks: ['acacia_log'], minTier: 0, optimalY: 64 },
    mangrove_log:   { blocks: ['mangrove_log'], minTier: 0, optimalY: 64 },
    cherry_log:     { blocks: ['cherry_log'], minTier: 0, optimalY: 64 },
    cobblestone:    { blocks: ['stone', 'cobblestone', 'deepslate', 'cobbled_deepslate'], minTier: 1, optimalY: 50 },
    cobble:         { blocks: ['stone', 'cobblestone', 'deepslate', 'cobbled_deepslate'], minTier: 1, optimalY: 50 },
    coal:           { blocks: ['coal_ore', 'deepslate_coal_ore'], minTier: 1, optimalY: 48 },
    raw_iron:       { blocks: ['iron_ore', 'deepslate_iron_ore'], minTier: 2, optimalY: 16 },
    raw_copper:     { blocks: ['copper_ore', 'deepslate_copper_ore'], minTier: 2, optimalY: 48 },
    raw_gold:       { blocks: ['gold_ore', 'deepslate_gold_ore', 'nether_gold_ore'], minTier: 3, optimalY: -16 },
    diamond:        { blocks: ['diamond_ore', 'deepslate_diamond_ore'], minTier: 3, optimalY: -59 },
    redstone:       { blocks: ['redstone_ore', 'deepslate_redstone_ore'], minTier: 3, optimalY: -59 },
    lapis_lazuli:   { blocks: ['lapis_ore', 'deepslate_lapis_ore'], minTier: 2, optimalY: 0 },
    emerald:        { blocks: ['emerald_ore', 'deepslate_emerald_ore'], minTier: 3, optimalY: 100 },
    obsidian:       { blocks: ['obsidian'], minTier: 4, optimalY: -54 },
    ancient_debris: { blocks: ['ancient_debris'], minTier: 4, optimalY: 15, dimension: 'the_nether' },
    sand:           { blocks: ['sand'], minTier: 0, optimalY: 63 },
    gravel:         { blocks: ['gravel'], minTier: 0, optimalY: 63 },
    dirt:           { blocks: ['dirt', 'grass_block'], minTier: 0, optimalY: 64 },
    flint:          { blocks: ['gravel'], minTier: 0, optimalY: 63 },
});

// Smelted products: output → { input, itemsPerCoal }
export const SMELT_CATALOGUE = Object.freeze({
    iron_ingot:       { input: 'raw_iron', itemsPerCoal: 8 },
    gold_ingot:       { input: 'raw_gold', itemsPerCoal: 8 },
    copper_ingot:     { input: 'raw_copper', itemsPerCoal: 8 },
    netherite_scrap:  { input: 'ancient_debris', itemsPerCoal: 8 },
    glass:            { input: 'sand', itemsPerCoal: 8 },
    stone:            { input: 'cobblestone', itemsPerCoal: 8 },
    charcoal:         { input: 'log', itemsPerCoal: 8 },
    cooked_beef:      { input: 'beef', itemsPerCoal: 8 },
    cooked_porkchop:  { input: 'porkchop', itemsPerCoal: 8 },
    cooked_mutton:    { input: 'mutton', itemsPerCoal: 8 },
    cooked_chicken:   { input: 'chicken', itemsPerCoal: 8 },
});

// Mob drops: item → mob entity names
export const MOB_DROP_CATALOGUE = Object.freeze({
    wool:      ['sheep'],
    leather:   ['cow'],
    beef:      ['cow'],
    porkchop:  ['pig'],
    mutton:    ['sheep'],
    chicken:   ['chicken'],
    feather:   ['chicken'],
    string:    ['spider', 'cave_spider'],
    bone:      ['skeleton'],
    gunpowder: ['creeper'],
});

// Canonical survival craft recipes: item → { ingredients: { [itemOrGroup]: count }, outputCount, needsTable }
// Used directly for generic-wood/cobble resolution (so any log species works seamlessly).
export const CRAFT_CATALOGUE = Object.freeze({
    planks:           { ingredients: { log: 1 }, outputCount: 4, needsTable: false },
    stick:            { ingredients: { planks: 2 }, outputCount: 4, needsTable: false },
    crafting_table:   { ingredients: { planks: 4 }, outputCount: 1, needsTable: false },
    torch:            { ingredients: { coal: 1, stick: 1 }, outputCount: 4, needsTable: false },
    furnace:          { ingredients: { cobble: 8 }, outputCount: 1, needsTable: true },
    chest:            { ingredients: { planks: 8 }, outputCount: 1, needsTable: true },
    shield:           { ingredients: { planks: 6, iron_ingot: 1 }, outputCount: 1, needsTable: true },
    bucket:           { ingredients: { iron_ingot: 3 }, outputCount: 1, needsTable: true },
    flint_and_steel:  { ingredients: { iron_ingot: 1, flint: 1 }, outputCount: 1, needsTable: false },
    bow:              { ingredients: { stick: 3, string: 3 }, outputCount: 1, needsTable: true },
    bed:              { ingredients: { wool: 3, planks: 3 }, outputCount: 1, needsTable: true },

    // Wood tier
    wooden_pickaxe:   { ingredients: { planks: 3, stick: 2 }, outputCount: 1, needsTable: true },
    wooden_sword:     { ingredients: { planks: 2, stick: 1 }, outputCount: 1, needsTable: true },
    wooden_axe:       { ingredients: { planks: 3, stick: 2 }, outputCount: 1, needsTable: true },
    wooden_shovel:    { ingredients: { planks: 1, stick: 2 }, outputCount: 1, needsTable: true },
    wooden_hoe:       { ingredients: { planks: 2, stick: 2 }, outputCount: 1, needsTable: true },

    // Stone tier
    stone_pickaxe:    { ingredients: { cobble: 3, stick: 2 }, outputCount: 1, needsTable: true },
    stone_sword:      { ingredients: { cobble: 2, stick: 1 }, outputCount: 1, needsTable: true },
    stone_axe:        { ingredients: { cobble: 3, stick: 2 }, outputCount: 1, needsTable: true },
    stone_shovel:     { ingredients: { cobble: 1, stick: 2 }, outputCount: 1, needsTable: true },
    stone_hoe:        { ingredients: { cobble: 2, stick: 2 }, outputCount: 1, needsTable: true },

    // Iron tier
    iron_pickaxe:     { ingredients: { iron_ingot: 3, stick: 2 }, outputCount: 1, needsTable: true },
    iron_sword:       { ingredients: { iron_ingot: 2, stick: 1 }, outputCount: 1, needsTable: true },
    iron_axe:         { ingredients: { iron_ingot: 3, stick: 2 }, outputCount: 1, needsTable: true },
    iron_shovel:      { ingredients: { iron_ingot: 1, stick: 2 }, outputCount: 1, needsTable: true },
    iron_hoe:         { ingredients: { iron_ingot: 2, stick: 2 }, outputCount: 1, needsTable: true },
    iron_helmet:      { ingredients: { iron_ingot: 5 }, outputCount: 1, needsTable: true },
    iron_chestplate:  { ingredients: { iron_ingot: 8 }, outputCount: 1, needsTable: true },
    iron_leggings:    { ingredients: { iron_ingot: 7 }, outputCount: 1, needsTable: true },
    iron_boots:       { ingredients: { iron_ingot: 4 }, outputCount: 1, needsTable: true },

    // Diamond tier
    diamond_pickaxe:    { ingredients: { diamond: 3, stick: 2 }, outputCount: 1, needsTable: true },
    diamond_sword:      { ingredients: { diamond: 2, stick: 1 }, outputCount: 1, needsTable: true },
    diamond_axe:        { ingredients: { diamond: 3, stick: 2 }, outputCount: 1, needsTable: true },
    diamond_shovel:     { ingredients: { diamond: 1, stick: 2 }, outputCount: 1, needsTable: true },
    diamond_hoe:        { ingredients: { diamond: 2, stick: 2 }, outputCount: 1, needsTable: true },
    diamond_helmet:     { ingredients: { diamond: 5 }, outputCount: 1, needsTable: true },
    diamond_chestplate: { ingredients: { diamond: 8 }, outputCount: 1, needsTable: true },
    diamond_leggings:   { ingredients: { diamond: 7 }, outputCount: 1, needsTable: true },
    diamond_boots:      { ingredients: { diamond: 4 }, outputCount: 1, needsTable: true },

    // Netherite ingot (smithing upgrades require templates, so left for LLM/future smithing task)
    netherite_ingot:    { ingredients: { netherite_scrap: 4, gold_ingot: 4 }, outputCount: 1, needsTable: true },
});

/** Normalize aliases and whitespace into a canonical item/group key. */
export function normalizeItemName(rawName) {
    if (!rawName || typeof rawName !== 'string') return '';
    const cleaned = rawName.trim().toLowerCase().replace(/^minecraft:/, '').replace(/\s+/g, '_');
    return ITEM_ALIASES[cleaned] || cleaned;
}

/** Expand a generic group (`log`, `planks`, `cobble`, ...) into concrete item names. */
export function expandItemGroup(name) {
    const canonical = normalizeItemName(name);
    if (GENERIC_GROUPS[canonical]) return GENERIC_GROUPS[canonical];
    return [canonical];
}

/**
 * Resolve how to acquire `rawName` deterministically.
 * Priority: Craft → Smelt → Mine → Mob drop → Unknown.
 *
 * @param {string} rawName
 * @returns {{ canonical: string, strategy: 'craft'|'smelt'|'mine'|'mob'|'unknown', spec: object|null }}
 */
export function resolveItemSpec(rawName) {
    const canonical = normalizeItemName(rawName);
    if (!canonical) return { canonical: '', strategy: 'unknown', spec: null };

    if (CRAFT_CATALOGUE[canonical]) {
        return { canonical, strategy: 'craft', spec: CRAFT_CATALOGUE[canonical] };
    }
    if (SMELT_CATALOGUE[canonical]) {
        return { canonical, strategy: 'smelt', spec: SMELT_CATALOGUE[canonical] };
    }
    if (MINE_CATALOGUE[canonical]) {
        return { canonical, strategy: 'mine', spec: MINE_CATALOGUE[canonical] };
    }
    if (MOB_DROP_CATALOGUE[canonical]) {
        return { canonical, strategy: 'mob', spec: { mobs: MOB_DROP_CATALOGUE[canonical] } };
    }
    return { canonical, strategy: 'unknown', spec: null };
}

function getAllInventorySlots(bot) {
    const slots = bot?.inventory?.slots;
    if (Array.isArray(slots) && slots.some(Boolean)) return slots;
    if (typeof bot?.inventory?.items === 'function') return bot.inventory.items() || [];
    return [];
}

/**
 * Determine the highest pickaxe tier currently in `bot.inventory.slots` (0..5).
 */
export function getBestPickaxeTier(bot) {
    const slots = getAllInventorySlots(bot);
    let best = 0;
    for (const slot of slots) {
        if (!slot?.name) continue;
        const rank = PICKAXE_TIER_RANK[slot.name] || 0;
        if (rank > best) best = rank;
    }
    return best;
}

/**
 * Count how many items matching `itemOrGroup` exist across ALL slots
 * (main inventory + hotbar + armor slots 5-8 + offhand 45).
 */
export function countOwnedItems(bot, itemOrGroup) {
    const slots = getAllInventorySlots(bot);
    const allowed = new Set(expandItemGroup(itemOrGroup));
    let total = 0;
    for (const slot of slots) {
        if (slot && allowed.has(slot.name)) {
            total += slot.count;
        }
    }
    return total;
}

/**
 * Pick the concrete plank item name corresponding to logs currently in inventory
 * (e.g., if carrying `birch_log`, returns `'birch_planks'`), defaulting to `'oak_planks'`.
 */
export function pickConcretePlanksName(bot) {
    const slots = getAllInventorySlots(bot);
    for (const slot of slots) {
        if (!slot?.name) continue;
        if (slot.name.endsWith('_log')) {
            return slot.name.replace(/_log$/, '_planks');
        }
    }
    return 'oak_planks';
}
