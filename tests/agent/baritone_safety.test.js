import { describe, it, expect } from 'vitest';
import Vec3 from 'vec3';
import {
    checkSafeToBreak5Neighbor,
    hasDiagonalHazard,
    isPathAheadSafe,
    isSafeToCancel,
    scoreStandingPosition,
    findBestInteractPosition,
    computeHostileAvoidancePenalty,
} from '../../src/agent/navigation/baritone_safety.js';

function makeWorldBot(blockMap = {}, extras = {}) {
    const key = (x, y, z) => `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
    return {
        entity: { position: new Vec3(0, 64, 0), onGround: true, isInWater: false, ...(extras.entity || {}) },
        entities: extras.entities || {},
        time: extras.time || { timeOfDay: 6000 },
        blockAt: (pos) => {
            const name = blockMap[key(pos.x, pos.y, pos.z)] ?? 'air';
            return { name, position: new Vec3(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z)) };
        },
    };
}

describe('Baritone Safety Heuristics (Phase 3 / #39)', () => {
    it('5-neighbor avoidBreaking rejects lava, water, falling ceiling, and unsupported horizontal gravel', () => {
        const target = new Vec3(10, 20, 10);

        // Adjacent lava on +X
        const lavaBot = makeWorldBot({ '11,20,10': 'lava' });
        expect(checkSafeToBreak5Neighbor(lavaBot, target).safe).toBe(false);

        // Adjacent water on -Z
        const waterBot = makeWorldBot({ '10,20,9': 'water' });
        expect(checkSafeToBreak5Neighbor(waterBot, target).safe).toBe(false);

        // Gravel directly above (+Y)
        const ceilingGravelBot = makeWorldBot({ '10,21,10': 'gravel' });
        expect(checkSafeToBreak5Neighbor(ceilingGravelBot, target).safe).toBe(false);

        // Unsupported horizontal sand (+X over air)
        const sideSandBot = makeWorldBot({ '11,20,10': 'sand', '11,19,10': 'air' });
        expect(checkSafeToBreak5Neighbor(sideSandBot, target).safe).toBe(false);

        // Supported stone everywhere is safe
        const safeBot = makeWorldBot({
            '10,21,10': 'stone', '11,20,10': 'stone', '9,20,10': 'stone',
            '10,20,11': 'stone', '10,20,9': 'stone',
        });
        expect(checkSafeToBreak5Neighbor(safeBot, target).safe).toBe(true);
    });

    it('detects diagonal corner lava/magma/cactus hazards', () => {
        const bot = makeWorldBot({ '1,63,0': 'lava' });
        expect(hasDiagonalHazard(bot, new Vec3(0, 64, 0), new Vec3(1, 64, 1))).toBe(true);
        // Straight step does not trigger diagonal corner hazard
        expect(hasDiagonalHazard(bot, new Vec3(0, 64, 0), new Vec3(0, 64, 1))).toBe(false);
    });

    it('verifies 5-step path lookahead and protects mid-air bots via isSafeToCancel', () => {
        const bot = makeWorldBot({ '3,64,0': 'lava' }, { entity: { position: new Vec3(0, 64, 0), onGround: true } });
        const path = [
            new Vec3(1, 64, 0),
            new Vec3(2, 64, 0),
            new Vec3(3, 64, 0),
            new Vec3(4, 64, 0),
        ];
        const check = isPathAheadSafe(bot, path, 5);
        expect(check.safe).toBe(false);
        expect(check.hazardPos).toEqual({ x: 3, y: 64, z: 0 });
        expect(isSafeToCancel(bot)).toBe(true);

        // Airborne over a deep drop -> NOT safe to cancel
        const airborneBot = makeWorldBot({}, { entity: { position: new Vec3(0, 64, 0), onGround: false, isInWater: false } });
        expect(isSafeToCancel(airborneBot)).toBe(false);
    });

    it('penalizes standing directly on top (+30) or underneath (+10) target and finds safe standing spot', () => {
        const target = new Vec3(10, 64, 10);
        const worldBlocks = {
            '10,64,10': 'iron_ore',
            '12,63,10': 'stone',
            '10,62,10': 'stone',
        };
        const bot = makeWorldBot(worldBlocks);

        const onTop = scoreStandingPosition(bot, new Vec3(10, 65, 10), target);
        const side = scoreStandingPosition(bot, new Vec3(12, 64, 10), target);
        expect(onTop).toBeGreaterThan(side + 20);

        const best = findBestInteractPosition(bot, target);
        expect(best).not.toBeNull();
        expect(best.x).toBe(12);
        expect(best.y).toBe(64);
        expect(best.z).toBe(10);
    });

    it('applies 1.5x spherical hostile avoidance while ignoring daytime spiders and zombified piglins', () => {
        const dayBot = makeWorldBot({}, {
            time: { timeOfDay: 4000 },
            entities: {
                1: { name: 'spider', position: new Vec3(3, 64, 0) },
                2: { name: 'zombified_piglin', position: new Vec3(2, 64, 0) },
            },
        });
        expect(computeHostileAvoidancePenalty(dayBot, new Vec3(0, 64, 0))).toBe(1.0);

        const nightBot = makeWorldBot({}, {
            time: { timeOfDay: 15000 },
            entities: {
                1: { name: 'spider', position: new Vec3(3, 64, 0) },
            },
        });
        expect(computeHostileAvoidancePenalty(nightBot, new Vec3(0, 64, 0))).toBe(1.5);

        const creeperBot = makeWorldBot({}, {
            time: { timeOfDay: 4000 },
            entities: {
                1: { name: 'creeper', position: new Vec3(5, 64, 0) },
            },
        });
        expect(computeHostileAvoidancePenalty(creeperBot, new Vec3(0, 64, 0))).toBe(1.5);
    });
});
