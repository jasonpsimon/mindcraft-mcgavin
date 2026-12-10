/**
 * Persistent Rule Pattern Registry (Rule 1 + Rule 7).
 *
 * Single source of truth for mapping natural-language rule descriptions to
 * deterministic game-state condition functions and default actions.
 *
 * Shared by ALL three persistent-rule entry points:
 *   1. `!addRule` command handler (`src/agent/commands/actions.js`)
 *   2. Natural-language `"add rule ..."` detector (`src/agent/agent.js`)
 *   3. Boot-time rule restoration from `memory.json` (`src/agent/agent.js`)
 *
 * Previously each site maintained its own inline if/else chain, causing drift:
 *   - BT-25's armor-durability rule existed in actions.js but was missing from
 *     agent.js boot restore (silently degrading to always-true after restart).
 *   - agent.js NL detection passed 2 args to `!addRule`, which only accepts 1.
 *
 * Adding a new rule type now requires only one entry in `RULE_PATTERNS`.
 */

function hasNearbyBlock(agent, nameSubstring, maxDistance = 16) {
    try {
        const blocks = agent.bot.findBlocks({
            matching: (block) => block.name.includes(nameSubstring),
            maxDistance,
            count: 1,
        });
        return blocks.length > 0;
    } catch {
        return false;
    }
}

/**
 * Ordered registry of persistent rule patterns. First matching entry wins.
 * Each entry:
 *   - id: stable identifier for logging/tests
 *   - match(descLower): returns true when the description matches this rule class
 *   - condition(agent): deterministic predicate evaluated between self-prompt turns
 *   - defaultAction: fallback `!command` string when no explicit action is stored
 */
export const RULE_PATTERNS = Object.freeze([
    {
        id: 'diamond_ore',
        match: (d) => d.includes('diamond ore') || d.includes('diamond_ore'),
        condition: (agent) => hasNearbyBlock(agent, 'diamond_ore'),
        defaultAction: '!collectBlocks("deepslate_diamond_ore", 3)',
    },
    {
        id: 'iron_ore',
        match: (d) => d.includes('iron ore') || d.includes('iron_ore'),
        condition: (agent) => hasNearbyBlock(agent, 'iron_ore'),
        defaultAction: '!collectBlocks("deepslate_iron_ore", 3)',
    },
    {
        id: 'gold_ore',
        match: (d) => d.includes('gold ore') || d.includes('gold_ore'),
        condition: (agent) => hasNearbyBlock(agent, 'gold_ore'),
        defaultAction: '!collectBlocks("deepslate_gold_ore", 3)',
    },
    {
        id: 'coal_ore',
        match: (d) => d.includes('coal_ore') || d.includes('coal'),
        condition: (agent) => hasNearbyBlock(agent, 'coal_ore'),
        defaultAction: '!collectBlocks("coal_ore", 3)',
    },
    {
        id: 'inventory_full',
        match: (d) => d.includes('inventory full') || d.includes('clean inventory') || /(?:clean|discard|clear).*inventory/.test(d),
        condition: (agent) => {
            try {
                const slots = agent.bot.inventory.slots;
                const usedSlots = slots.filter(s => s !== null).length;
                return usedSlots >= 33; // nearly full (36 main slots)
            } catch {
                return false;
            }
        },
        defaultAction: '!autoDiscard(5)',
    },
    {
        id: 'low_health',
        match: (d) => d.includes('low health') || d.includes('heal'),
        condition: (agent) => {
            try {
                return agent.bot.health <= 8;
            } catch {
                return false;
            }
        },
        defaultAction: '!eat',
    },
    {
        id: 'any_ore',
        match: (d) => d.includes('ore') && /(?:collect|mine|grab|pick up)/.test(d),
        condition: (agent) => hasNearbyBlock(agent, '_ore'),
        defaultAction: '!searchForBlock("diamond_ore", 64)',
    },
    {
        id: 'armor_durability',
        // BT-25: trigger when any equipped armor piece (slots 5-8) drops below 20% durability.
        match: (d) => d.includes('armor') || d.includes('armour') || d.includes('durability'),
        condition: (agent) => {
            try {
                const slots = agent.bot.inventory.slots;
                for (const slotIdx of [5, 6, 7, 8]) {
                    const item = slots[slotIdx];
                    if (!item) continue;
                    const maxDur = item.maxDurability || 0;
                    if (maxDur <= 0) continue;
                    const remaining = maxDur - (item.durabilityUsed || 0);
                    if (remaining / maxDur < 0.2) return true;
                }
                return false;
            } catch {
                return false;
            }
        },
        defaultAction: '!replaceBrokenArmor',
    },
]);

/**
 * Resolve a natural-language rule description into its condition predicate
 * and default `!command` action. Falls back to an always-true predicate when
 * no specialized pattern matches.
 *
 * @param {string} description
 * @returns {{ id: string, conditionFn: Function, defaultAction: string }}
 */
export function resolvePersistentRule(description) {
    const descLower = (description || '').toLowerCase();
    for (const entry of RULE_PATTERNS) {
        if (entry.match(descLower)) {
            return {
                id: entry.id,
                conditionFn: entry.condition,
                defaultAction: entry.defaultAction,
            };
        }
    }
    return {
        id: 'always',
        conditionFn: () => true,
        defaultAction: '!searchForBlock("diamond_ore", 64)',
    };
}
