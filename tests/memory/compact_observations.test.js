import { describe, it, expect } from 'vitest';
import Vec3 from 'vec3';
import {
    getEffectiveBiome,
    buildCompactVoxels,
    buildNearestEntities,
    computeInventoryDiff,
    filterTaskRelevantInventory,
} from '../../src/memory/compact_observations.js';

describe('Compact Observation Helpers (Phase 5 / #41)', () => {
    it('overrides surface biome with "underground" when y < 60 and skyLight < 8', () => {
        const caveBot = {
            entity: { position: new Vec3(0, 16, 0) },
            world: { getSkyLight: () => 0 },
        };
        expect(getEffectiveBiome(caveBot, 'plains')).toBe('underground');

        const surfaceBot = {
            entity: { position: new Vec3(0, 70, 0) },
            world: { getSkyLight: () => 15 },
        };
        expect(getEffectiveBiome(surfaceBot, 'plains')).toBe('plains');
    });

    it('builds deduplicated compact voxels and nearest-first entity list', () => {
        const bot = {
            entity: { position: new Vec3(0, 64, 0) },
            blockAt: (p) => {
                if (p.y === 63) return { name: 'stone' };
                if (p.x === 1 && p.y === 64 && p.z === 0) return { name: 'iron_ore' };
                return { name: 'air' };
            },
            entities: {
                1: { name: 'cow', position: new Vec3(12, 64, 0) },
                2: { name: 'zombie', position: new Vec3(5, 64, 0) },
                3: { name: 'item', position: new Vec3(1, 64, 0) }, // ignored
            },
        };

        expect(buildCompactVoxels(bot, 2)).toEqual(['iron_ore', 'stone']);
        expect(buildNearestEntities(bot, 5, 24)).toEqual(['zombie (5m)', 'cow (12m)']);
    });

    it('computes concise inventory diffs and prioritizes task-relevant items', () => {
        const diff = computeInventoryDiff(
            { oak_planks: 4, stick: 2 },
            { oak_planks: 2, stick: 6, raw_iron: 3 }
        );
        expect(diff).toBe('-2 oak_planks, +3 raw_iron, +4 stick');

        const inv = {};
        for (let i = 0; i < 20; i++) inv[`filler_block_${i}`] = 10;
        inv.iron_pickaxe = 1;
        inv.raw_iron = 6;
        inv.cooked_beef = 8;

        const filtered = filterTaskRelevantInventory(inv, 'Smelt iron ingots', 5);
        expect(Object.keys(filtered).length).toBe(5);
        expect(filtered.iron_pickaxe).toBe(1);
        expect(filtered.raw_iron).toBe(6);
        expect(filtered.cooked_beef).toBe(8);
    });
});
