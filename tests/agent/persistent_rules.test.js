import { describe, it, expect, vi } from 'vitest';
import { RULE_PATTERNS, resolvePersistentRule } from '../../src/agent/persistent_rules.js';

function makeAgent({ blocks = [], usedSlots = 0, health = 20, armorSlots = {} } = {}) {
    const slots = new Array(46).fill(null);
    for (let i = 0; i < usedSlots; i++) {
        slots[9 + i] = { name: 'cobblestone', count: 64 };
    }
    for (const [idx, item] of Object.entries(armorSlots)) {
        slots[Number(idx)] = item;
    }
    return {
        bot: {
            health,
            inventory: { slots },
            findBlocks: vi.fn(({ matching }) => blocks.filter(b => matching(b))),
        },
    };
}

describe('persistent_rules registry (Rule 1 + Rule 7)', () => {
    it('matches diamond, iron, gold, and coal ore rules consistently', () => {
        const diamond = resolvePersistentRule('collect any visible diamond ore');
        expect(diamond.id).toBe('diamond_ore');
        expect(diamond.defaultAction).toBe('!collectBlocks("deepslate_diamond_ore", 3)');
        expect(diamond.conditionFn(makeAgent({ blocks: [{ name: 'deepslate_diamond_ore' }] }))).toBe(true);
        expect(diamond.conditionFn(makeAgent({ blocks: [{ name: 'stone' }] }))).toBe(false);

        const iron = resolvePersistentRule('mine iron_ore nearby');
        expect(iron.id).toBe('iron_ore');
        expect(iron.conditionFn(makeAgent({ blocks: [{ name: 'iron_ore' }] }))).toBe(true);

        const gold = resolvePersistentRule('grab gold ore');
        expect(gold.id).toBe('gold_ore');
        expect(gold.conditionFn(makeAgent({ blocks: [{ name: 'deepslate_gold_ore' }] }))).toBe(true);

        const coal = resolvePersistentRule('collect coal');
        expect(coal.id).toBe('coal_ore');
        expect(coal.conditionFn(makeAgent({ blocks: [{ name: 'coal_ore' }] }))).toBe(true);
    });

    it('matches BT-25 armor durability rule and evaluates slots 5-8 (<20% remaining)', () => {
        const rule = resolvePersistentRule('replace armor when durability is low');
        expect(rule.id).toBe('armor_durability');
        expect(rule.defaultAction).toBe('!replaceBrokenArmor');

        // Healthy armor (80% remaining) -> false
        expect(rule.conditionFn(makeAgent({
            armorSlots: { 6: { name: 'iron_chestplate', maxDurability: 240, durabilityUsed: 48 } },
        }))).toBe(false);

        // Damaged armor (10% remaining) -> true
        expect(rule.conditionFn(makeAgent({
            armorSlots: { 8: { name: 'iron_boots', maxDurability: 195, durabilityUsed: 180 } },
        }))).toBe(true);

        // No armor -> false
        expect(rule.conditionFn(makeAgent())).toBe(false);
    });

    it('matches inventory full and low health predicates', () => {
        const invRule = resolvePersistentRule('clean inventory when full');
        expect(invRule.id).toBe('inventory_full');
        expect(invRule.defaultAction).toBe('!autoDiscard(5)');
        expect(invRule.conditionFn(makeAgent({ usedSlots: 33 }))).toBe(true);
        expect(invRule.conditionFn(makeAgent({ usedSlots: 10 }))).toBe(false);

        const hpRule = resolvePersistentRule('eat on low health');
        expect(hpRule.id).toBe('low_health');
        expect(hpRule.defaultAction).toBe('!eat');
        expect(hpRule.conditionFn(makeAgent({ health: 8 }))).toBe(true);
        expect(hpRule.conditionFn(makeAgent({ health: 14 }))).toBe(false);
    });

    it('falls back to always-true predicate for unrecognized rules', () => {
        const custom = resolvePersistentRule('say hello periodically');
        expect(custom.id).toBe('always');
        expect(custom.conditionFn(makeAgent())).toBe(true);
        expect(RULE_PATTERNS.length).toBeGreaterThanOrEqual(8);
    });
});
