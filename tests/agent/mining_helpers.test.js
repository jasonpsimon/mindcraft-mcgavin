import { describe, it, expect } from 'vitest';
import Vec3 from 'vec3';
import {
    getOptimalMiningY,
    coalesceVeinOrder,
    planBranchStep,
} from '../../src/agent/planner/mining_helpers.js';

describe('Mining Helpers: Vein Coalescing & Y-Level Branch Mining (Phase 3 / #39)', () => {
    it('maps ores to optimal Y-levels via ORE_OPTIMAL_Y lookup table', () => {
        expect(getOptimalMiningY('diamond_ore')).toBe(-59);
        expect(getOptimalMiningY('deepslate_diamond_ore')).toBe(-59);
        expect(getOptimalMiningY('iron_ore')).toBe(16);
        expect(getOptimalMiningY('ancient_debris')).toBe(15);
        expect(getOptimalMiningY('oak_log')).toBeNull();
    });

    it('coalesces vertically stacked and adjacent vein blocks together and downgrades gravel-topped blocks', () => {
        const key = (p) => `${p.x},${p.y},${p.z}`;
        const worldMap = {
            '2,17,0': 'stone',
            '2,18,0': 'stone',
            '5,17,0': 'gravel', // gravel directly above (5,16,0)!
            '8,17,0': 'stone',
        };
        const bot = {
            entity: { position: new Vec3(0, 16, 0) },
            blockAt: (p) => ({ name: worldMap[key(p)] ?? 'stone', position: p }),
        };

        const v1a = { name: 'iron_ore', position: new Vec3(2, 16, 0) };
        const v1b = { name: 'iron_ore', position: new Vec3(2, 17, 0) }; // stacked on v1a
        const gravelRisk = { name: 'iron_ore', position: new Vec3(5, 16, 0) };
        const farVein = { name: 'iron_ore', position: new Vec3(8, 16, 0) };

        const ordered = coalesceVeinOrder(bot, [farVein, gravelRisk, v1b, v1a], 8);
        expect(ordered[0]).toBe(v1a);
        expect(ordered[1]).toBe(v1b); // coalesced immediately with v1a!
        expect(ordered[ordered.length - 1]).toBe(gravelRisk); // downgraded to last
    });

    it('plans Y-level branch steps toward optimal ore Y and steers around lava headings', () => {
        const lavaEast = {
            entity: { position: new Vec3(0, -50, 0) },
            blockAt: (p) => {
                // Lava blocking east (+X) heading
                if (p.x === 2 && p.y === -50 && p.z === 0) return { name: 'lava', position: p };
                return { name: 'deepslate', position: p };
            },
        };
        const state = {};
        const step = planBranchStep(lavaEast, 'diamond_ore', state, 8);
        expect(step).not.toBeNull();
        expect(step.heading).toBe('south'); // rotated away from east lava!
        expect(step.targetY).toBe(-59);
        expect(step.target.y).toBe(-56); // nudged 6 blocks closer from -50 toward -59
        expect(state.anchor).toEqual(new Vec3(0, -50, 0));
    });
});
