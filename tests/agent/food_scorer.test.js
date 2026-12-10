import { describe, it, expect } from 'vitest';
import {
    scoreFoodItem,
    selectBestFood,
    getAutoEatBannedFood,
} from '../../src/agent/survival/food_scorer.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('HP-Weighted Food Utility Scorer (Phase 4 / #40)', () => {
    it('weights saturation 8x when HP < 8 so golden_carrot beats low-saturation snacks and unlocks golden_apple', () => {
        // Low HP (6): golden_carrot beats cooked_beef (higher saturation 14.4 vs 12.8) and melon_slice
        expect(scoreFoodItem('golden_carrot', 6, 14)).toBeGreaterThan(scoreFoodItem('cooked_beef', 6, 14));
        expect(scoreFoodItem('cooked_beef', 6, 14)).toBeGreaterThan(scoreFoodItem('melon_slice', 6, 14));
        // Emergency golden apple is prioritized at HP <= 8, preserved at HP = 20
        expect(scoreFoodItem('golden_apple', 6, 14)).toBeGreaterThan(100);
        expect(scoreFoodItem('golden_apple', 20, 14)).toBeLessThan(0);
    });

    it('selects best food from inventory and bans toxic/risky/emergency foods appropriately', () => {
        const bot = createMockBot();
        bot.health = 18;
        bot.food = 12;
        bot.inventory.slots = [
            { name: 'rotten_flesh', count: 10 },
            { name: 'golden_apple', count: 2 },
            { name: 'cooked_beef', count: 5 },
            { name: 'melon_slice', count: 8 },
        ];

        // Healthy -> chooses cooked_beef (preserves golden_apple, avoids rotten_flesh)
        expect(selectBestFood(bot)?.item.name).toBe('cooked_beef');

        // Critically wounded -> chooses golden_apple
        bot.health = 5;
        expect(selectBestFood(bot)?.item.name).toBe('golden_apple');

        // Banned list dynamically adjusts
        const healthyBanned = getAutoEatBannedFood(20, 16);
        expect(healthyBanned).toContain('golden_apple');
        expect(healthyBanned).toContain('rotten_flesh');
        expect(healthyBanned).toContain('spider_eye');

        const starvingLowHpBanned = getAutoEatBannedFood(6, 3);
        expect(starvingLowHpBanned).not.toContain('golden_apple');
        expect(starvingLowHpBanned).not.toContain('rotten_flesh');
        expect(starvingLowHpBanned).toContain('spider_eye');
        expect(starvingLowHpBanned).toContain('pufferfish');
    });
});
