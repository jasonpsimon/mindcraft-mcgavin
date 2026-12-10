import { describe, it, expect } from 'vitest';
import {
    ReplanGovernor,
    BACKOFF_SCHEDULE_MS,
    stripCommandArgs,
    snapshotInventoryDigest,
} from '../../src/agent/replan_governor.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('ReplanGovernor (Phase 2 / #38)', () => {
    it('strips command arguments into stable fingerprints', () => {
        expect(stripCommandArgs('!collectBlocks("oak_log", 4)')).toBe('!collectBlocks');
        expect(stripCommandArgs('  !craftRecipe("stick", 2)  ')).toBe('!craftRecipe');

        const gov = new ReplanGovernor();
        expect(gov.buildFingerprint('Mine iron', ['!collectBlocks("iron_ore", 3)']))
            .toBe(gov.buildFingerprint('  mine   iron ', ['!collectBlocks("deepslate_iron_ore", 1)']));
    });

    it('escalates graduated backoff [5s, 10s, 20s, 30s] without resetting _stallAttempt until real progress or goal change', () => {
        const gov = new ReplanGovernor({ stallThreshold: 5 });

        // First 4 stalled cycles stay below threshold
        for (let i = 0; i < 4; i++) {
            const r = gov.evaluateCycle({
                goal: 'Mine iron',
                executedCommands: ['!collectBlocks("iron_ore", 3)'],
                invBefore: 'stick:2',
                invAfter: 'stick:2',
            });
            expect(r.stalled).toBe(false);
        }

        // Cycles 5, 6, 7, 8, 9 escalate through [5s, 10s, 20s, 30s, 30s]
        const expected = [5000, 10000, 20000, 30000, 30000];
        for (let i = 0; i < expected.length; i++) {
            const r = gov.evaluateCycle({
                goal: 'Mine iron',
                executedCommands: ['!collectBlocks("iron_ore", 3)'],
                invBefore: 'stick:2',
                invAfter: 'stick:2',
            });
            expect(r.stalled).toBe(true);
            expect(r.stallAttempt).toBe(i + 1);
            expect(r.backoffMs).toBe(expected[i]);
            expect(r.hint).toContain('[ReplanGovernor]');
        }

        // Query-only command with inventory unchanged must NOT reset _stallAttempt
        const queryRes = gov.evaluateCycle({
            goal: 'Mine iron',
            executedCommands: ['!inventory'],
            invBefore: 'stick:2',
            invAfter: 'stick:2',
        });
        expect(queryRes.progressed).toBe(false);
        expect(queryRes.stalled).toBe(true);
        expect(queryRes.backoffMs).toBe(BACKOFF_SCHEDULE_MS[3]);

        // Real inventory progress resets _stallAttempt to 0
        const progressRes = gov.evaluateCycle({
            goal: 'Mine iron',
            executedCommands: ['!collectBlocks("iron_ore", 3)'],
            invBefore: 'stick:2',
            invAfter: 'raw_iron:1,stick:2',
        });
        expect(progressRes.progressed).toBe(true);
        expect(progressRes.stalled).toBe(false);
        expect(progressRes.stallAttempt).toBe(0);
    });

    it('counts blocksPlacedDelta and goal change as reset triggers, and detects 2-step oscillation', () => {
        const gov = new ReplanGovernor({ stallThreshold: 4 });

        // Alternate !nearbyBlocks and !collectBlocks with no progress
        let lastRes;
        for (let i = 0; i < 6; i++) {
            const cmd = i % 2 === 0 ? '!nearbyBlocks' : '!collectBlocks("oak_log", 2)';
            lastRes = gov.evaluateCycle({
                goal: 'Build shelter',
                executedCommands: [cmd],
                invBefore: 'cobblestone:10',
                invAfter: 'cobblestone:10',
                blocksPlacedBefore: 0,
                blocksPlacedAfter: 0,
            });
        }
        expect(lastRes.stalled).toBe(true);

        // Placing a block counts as settled progress even if inventory digest were mocked identical
        const placedRes = gov.evaluateCycle({
            goal: 'Build shelter',
            executedCommands: ['!placeHere("cobblestone")'],
            invBefore: 'cobblestone:10',
            invAfter: 'cobblestone:10',
            blocksPlacedBefore: 0,
            blocksPlacedAfter: 1,
        });
        expect(placedRes.progressed).toBe(true);
        expect(placedRes.stallAttempt).toBe(0);

        // Goal change resets state cleanly
        gov.onGoalChange('Craft iron sword');
        expect(gov.getStats().activeGoal).toBe('craft iron sword');
        expect(gov.getStats().stallAttempt).toBe(0);
    });

    it('enforces per-tool concurrency caps and computes stable inventory digests', () => {
        const gov = new ReplanGovernor();
        expect(gov.acquireToolSlot('!collectBlocks("stone", 4)', 1)).toBe(true);
        expect(gov.acquireToolSlot('!collectBlocks("oak_log", 2)', 1)).toBe(false);
        gov.releaseToolSlot('!collectBlocks');
        expect(gov.acquireToolSlot('!collectBlocks', 1)).toBe(true);

        const bot = createMockBot();
        bot.inventory.slots = [
            { name: 'stick', count: 2 },
            { name: 'oak_log', count: 3 },
            { name: 'stick', count: 4 },
        ];
        expect(snapshotInventoryDigest(bot)).toBe('oak_log:3,stick:6');
    });
});
