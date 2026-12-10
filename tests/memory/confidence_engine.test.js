import { describe, it, expect, afterEach } from 'vitest';
import { rmSync } from 'fs';
import { ConfidenceEngine, CONFIDENCE_HIGH } from '../../src/memory/confidence_engine.js';

describe('ConfidenceEngine & ProceduralMemory tuning (Phase 2 / #38)', () => {
    const agentName = '__vitest_confidence_p2__';

    afterEach(() => {
        rmSync(`./bots/${agentName}`, { recursive: true, force: true });
    });

    it('normalizes out queue depth and volatile biome/time when a goal is active', () => {
        const ce = new ConfidenceEngine(agentName, { saveDebounceMs: 60000 });
        const key1 = ce.procedural.buildContextKey(
            'Craft iron armor',
            "You are self-prompting with the goal: 'Craft iron armor'. (3 more goals queued after this one.) Respond:",
            { hasCraftingTable: true, hasPickaxe: true, biome: 'plains', timeLabel: 'morning', health: 20, hunger: 20 }
        );
        const key2 = ce.procedural.buildContextKey(
            'Craft iron armor',
            "You are self-prompting with the goal: 'Craft iron armor'. (1 more goal queued after this one.) Respond:",
            { hasCraftingTable: true, hasPickaxe: true, biome: 'forest', timeLabel: 'sunset', health: 18, hunger: 19 }
        );
        expect(key1).toBe(key2);
    });

    it('reaches CONFIDENCE_HIGH bypass realistically after repeated clean successes', () => {
        const ce = new ConfidenceEngine(agentName, { saveDebounceMs: 60000 });
        const gameState = {
            gameplay: { biome: 'plains', timeLabel: 'day', health: 20, hunger: 20 },
            inventory: { counts: { crafting_table: 1, iron_pickaxe: 1 } },
        };

        const initial = ce.evaluate('Craft torches', 'Make torches', gameState);
        // Record 7 consecutive successes for a safe, bypassable command (!craftRecipe)
        for (let i = 0; i < 7; i++) {
            ce.recordOutcome(initial.contextHash, '!craftRecipe("torch", 4)', true, false);
        }

        const after = ce.evaluate('Craft torches', 'Make torches', gameState);
        expect(after.level).toBe(CONFIDENCE_HIGH);
        expect(after.action).toBe('!craftRecipe("torch", 4)');
        expect(after.confidence).toBeGreaterThanOrEqual(0.78);
    });
});
