/**
 * HP-Weighted Food Utility Scorer (AltoClef `FoodChain` pattern, Phase 4 / #40).
 *
 * Scores edible items in inventory by `foodPoints + saturationWeight * saturation`,
 * boosting `saturationWeight` to `8×` when `health < 8` so a wounded bot eats
 * high-saturation foods (golden carrot, steak, cooked porkchop) for rapid natural
 * regeneration instead of low-saturation snacks (melon, cookie, kelp).
 *
 * Also avoids wasting golden apples when healthy and penalizes hazardous foods
 * (rotten flesh, spider eye, poisonous potato, raw chicken, pufferfish) unless
 * near starvation (`hunger <= 4`).
 */

// Declarative vanilla nutrition table (Code Rule 1: lookup table over branch chain).
export const FOOD_STATS = Object.freeze({
    enchanted_golden_apple: { foodPoints: 4, saturation: 9.6, emergencyOnly: true },
    golden_apple:           { foodPoints: 4, saturation: 9.6, emergencyOnly: true },
    golden_carrot:          { foodPoints: 6, saturation: 14.4 },
    cooked_porkchop:        { foodPoints: 8, saturation: 12.8 },
    cooked_beef:            { foodPoints: 8, saturation: 12.8 },
    cooked_mutton:          { foodPoints: 6, saturation: 9.6 },
    cooked_salmon:          { foodPoints: 6, saturation: 9.6 },
    cooked_chicken:         { foodPoints: 6, saturation: 7.2 },
    cooked_rabbit:          { foodPoints: 5, saturation: 6.0 },
    cooked_cod:             { foodPoints: 5, saturation: 6.0 },
    bread:                  { foodPoints: 5, saturation: 6.0 },
    baked_potato:           { foodPoints: 5, saturation: 6.0 },
    pumpkin_pie:            { foodPoints: 8, saturation: 4.8 },
    rabbit_stew:            { foodPoints: 10, saturation: 12.0 },
    mushroom_stew:          { foodPoints: 6, saturation: 7.2 },
    beetroot_soup:          { foodPoints: 6, saturation: 7.2 },
    carrot:                 { foodPoints: 3, saturation: 3.6 },
    apple:                  { foodPoints: 4, saturation: 2.4 },
    melon_slice:            { foodPoints: 2, saturation: 1.2 },
    sweet_berries:          { foodPoints: 2, saturation: 0.4 },
    glow_berries:           { foodPoints: 2, saturation: 0.4 },
    cookie:                 { foodPoints: 2, saturation: 0.4 },
    dried_kelp:             { foodPoints: 1, saturation: 0.6 },
    beef:                   { foodPoints: 3, saturation: 1.8 },
    porkchop:               { foodPoints: 3, saturation: 1.8 },
    mutton:                 { foodPoints: 2, saturation: 1.2 },
    cod:                    { foodPoints: 2, saturation: 0.4 },
    salmon:                 { foodPoints: 2, saturation: 0.4 },
    potato:                 { foodPoints: 1, saturation: 0.6 },
    chicken:                { foodPoints: 2, saturation: 1.2, risky: true },
    rotten_flesh:           { foodPoints: 4, saturation: 0.8, risky: true },
    poisonous_potato:       { foodPoints: 2, saturation: 1.2, toxic: true },
    spider_eye:             { foodPoints: 2, saturation: 3.2, toxic: true },
    pufferfish:             { foodPoints: 1, saturation: 0.2, toxic: true },
    chorus_fruit:           { foodPoints: 4, saturation: 2.4, toxic: true },
});

/**
 * Score a food item for current `(health, hunger)`.
 * Returns `-Infinity` for non-food or toxic items.
 */
export function scoreFoodItem(itemName, health = 20, hunger = 20) {
    const stats = FOOD_STATS[itemName];
    if (!stats) return -Infinity;
    if (stats.toxic) return -Infinity;

    // Preserve golden apples for actual low-HP emergencies
    if (stats.emergencyOnly) {
        return health <= 8 ? 200 + stats.saturation * 8 : -50;
    }

    // AltoClef FoodChain: 8× saturation weight when HP < 8 (prioritize fast healing)
    const saturationWeight = health < 8 ? 8 : 2;
    let score = stats.foodPoints + saturationWeight * stats.saturation;

    // Avoid over-wasting huge meals when only missing 1–2 hunger at full HP
    const hungerMissing = Math.max(0, 20 - hunger);
    if (health >= 18 && hungerMissing > 0 && stats.foodPoints > hungerMissing + 3) {
        score -= (stats.foodPoints - hungerMissing) * 1.5;
    }

    // Penalize risky foods (rotten flesh, raw chicken) unless nearly starving
    if (stats.risky) {
        score = hunger <= 4 ? score * 0.25 : -10;
    }

    return score;
}

/**
 * Pick the highest-utility edible item from `bot.inventory` for current `(health, hunger)`.
 * Returns `{ item, score }` or `null` if no safe food is available.
 */
export function selectBestFood(bot) {
    if (!bot?.inventory) return null;
    const slots = Array.isArray(bot.inventory.slots) && bot.inventory.slots.some(Boolean)
        ? bot.inventory.slots
        : (typeof bot.inventory.items === 'function' ? bot.inventory.items() : []);

    const health = typeof bot.health === 'number' ? bot.health : 20;
    const hunger = typeof bot.food === 'number' ? bot.food : 20;

    let bestItem = null;
    let bestScore = -Infinity;

    for (const slot of slots) {
        if (!slot?.name || !(slot.count > 0)) continue;
        const score = scoreFoodItem(slot.name, health, hunger);
        if (score > bestScore) {
            bestScore = score;
            bestItem = slot;
        }
    }

    if (!bestItem || bestScore <= 0) return null;
    return { item: bestItem, score: bestScore };
}

/**
 * Return the list of food names to ban from `mineflayer-auto-eat` at current `(health, hunger)`
 * (toxic items, risky items when not starving, and golden apples when healthy).
 */
export function getAutoEatBannedFood(health = 20, hunger = 20) {
    const banned = [];
    for (const [name, stats] of Object.entries(FOOD_STATS)) {
        if (stats.toxic) {
            banned.push(name);
        } else if (stats.emergencyOnly && health > 8) {
            banned.push(name);
        } else if (stats.risky && hunger > 4) {
            banned.push(name);
        }
    }
    return banned;
}
