import { describe, it, expect, vi } from 'vitest';
import {
    PriorityArbiter,
    emergencyStop,
    getDamageInterruptThreshold,
    shouldInterruptOnDamage,
} from '../../src/agent/survival/priority_arbiter.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('PriorityArbiter, Cascading Teardown & EmergencyStop (Phase 4 / #40)', () => {
    it('preempts lower-priority behavior, cascades onExit bottom-up, and resumes once reflex completes', async () => {
        const events = [];
        let danger = false;

        const childTask = {
            name: 'mine_ore',
            _entered: true,
            onExit: () => events.push('exit:mine_ore'),
        };
        const workBehavior = {
            name: 'gather_iron',
            priority: 10,
            children: [childTask],
            isActive: () => true,
            onEnter: () => {
                childTask._entered = true;
                events.push('enter:gather_iron');
            },
            tick: () => events.push('tick:gather_iron'),
            onExit: () => events.push('exit:gather_iron'),
        };
        const survivalReflex = {
            name: 'escape_lava',
            priority: 100,
            isActive: () => danger,
            onEnter: () => events.push('enter:escape_lava'),
            tick: () => events.push('tick:escape_lava'),
            onExit: () => events.push('exit:escape_lava'),
        };

        const arbiter = new PriorityArbiter();
        arbiter.register(workBehavior);
        arbiter.register(survivalReflex);

        const bot = createMockBot();
        bot.pathfinder = { stop: vi.fn() };
        bot.clearControlStates = vi.fn();

        // Tick 1: normal work runs
        await arbiter.tick({ bot });
        expect(arbiter.getActiveName()).toBe('gather_iron');

        // Tick 2: danger spikes -> survival preempts and cascades child -> parent teardown
        danger = true;
        await arbiter.tick({ bot });
        expect(arbiter.getActiveName()).toBe('escape_lava');
        expect(events).toEqual([
            'enter:gather_iron',
            'tick:gather_iron',
            'exit:mine_ore',
            'exit:gather_iron',
            'enter:escape_lava',
            'tick:escape_lava',
        ]);
        expect(bot.pathfinder.stop).toHaveBeenCalled();

        // Tick 3: danger clears -> survival exits, gather_iron cleanly resumes
        danger = false;
        await arbiter.tick({ bot });
        expect(arbiter.getActiveName()).toBe('gather_iron');
        expect(events.slice(-3)).toEqual([
            'exit:escape_lava',
            'enter:gather_iron',
            'tick:gather_iron',
        ]);
    });

    it('out-of-band emergencyStop halts movement, digging, controls, deterministic planner, and self_prompter', () => {
        const bot = createMockBot();
        bot.pathfinder = { stop: vi.fn() };
        bot.targetDigBlock = { name: 'stone' };
        bot.stopDigging = vi.fn();
        bot.clearControlStates = vi.fn();

        const ac = new AbortController();
        const agent = {
            actions: { cancelResume: vi.fn() },
            mode_profile: { _detAbortController: ac },
            self_prompter: { isActive: () => true, stopLoop: vi.fn() },
        };

        emergencyStop(bot, agent, 'heavy_damage');

        expect(bot.interrupt_code).toBe(true);
        expect(bot.pathfinder.stop).toHaveBeenCalledTimes(1);
        expect(bot.stopDigging).toHaveBeenCalledTimes(1);
        expect(bot.clearControlStates).toHaveBeenCalledTimes(1);
        expect(agent.actions.cancelResume).toHaveBeenCalledTimes(1);
        expect(ac.signal.aborted).toBe(true);
        expect(agent.self_prompter.stopLoop).toHaveBeenCalledTimes(1);
    });

    it('applies per-goal DamageInterruptThresholdHp (6 HP default, 0/disabled for combat goals)', () => {
        expect(getDamageInterruptThreshold('Mine 16 iron ore')).toBe(6);
        expect(shouldInterruptOnDamage(5.5, 'Mine 16 iron ore')).toBe(false);
        expect(shouldInterruptOnDamage(6.0, 'Mine 16 iron ore')).toBe(true);

        expect(getDamageInterruptThreshold('Hunt zombies and skeletons at night')).toBe(0);
        expect(shouldInterruptOnDamage(12, 'Hunt zombies and skeletons at night')).toBe(false);
        expect(shouldInterruptOnDamage(10, 'Kill blaze for rods')).toBe(false);
    });
});
