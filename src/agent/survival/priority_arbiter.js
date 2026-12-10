/**
 * Priority Arbiter, Cascading Subtree Teardown, Out-of-Band Emergency Stop &
 * Per-Goal Damage Interrupt Threshold (Phase 4 / #40).
 *
 * Combines AltoClef's `TaskRunner` preemption model, `mineflayer-statemachine`'s
 * cascading `onExit()`, and MemorySmith's out-of-band emergency stop + per-goal
 * `DamageInterruptThresholdHp`.
 */

import { getBehaviourStack } from '../planner/behaviour_stack.js';

export const DEFAULT_DAMAGE_INTERRUPT_HP = 6;

const COMBAT_GOAL_PATTERN = /\b(kill|attack|fight|hunt|slay|defend|raid|battle|combat|blaze|wither|dragon|creeper|zombie|skeleton|enderman|pillager)\b/i;

/**
 * Determine the per-goal damage-interrupt threshold (HP).
 * Intentional combat goals return `0` (disabled — taking damage is expected);
 * non-combat goals default to `6` HP.
 */
export function getDamageInterruptThreshold(goalText, explicitThreshold = null) {
    if (typeof explicitThreshold === 'number' && explicitThreshold >= 0) {
        return explicitThreshold;
    }
    if (goalText && COMBAT_GOAL_PATTERN.test(String(goalText))) {
        return 0;
    }
    return DEFAULT_DAMAGE_INTERRUPT_HP;
}

/**
 * Decide whether an incoming damage burst should trigger an emergency interrupt
 * of the active non-combat goal.
 */
export function shouldInterruptOnDamage(damageDealt, goalText, explicitThreshold = null) {
    const threshold = getDamageInterruptThreshold(goalText, explicitThreshold);
    if (threshold <= 0) return false;
    return damageDealt >= threshold;
}

/**
 * Out-of-band Emergency Stop (MemorySmith pattern).
 * Bypasses command/mutex queues immediately so survival reflexes or sudden
 * heavy damage halt movement, digging, and queued actions without waiting.
 */
export function emergencyStop(bot, agent = null, reason = 'emergency') {
    console.warn(`[EmergencyStop] Triggered reason=${reason}`);
    if (bot) {
        bot.interrupt_code = true;
        try { bot.pathfinder?.stop?.(); } catch { /* ignore */ }
        try {
            if (bot.targetDigBlock && typeof bot.stopDigging === 'function') {
                bot.stopDigging();
            }
        } catch { /* ignore */ }
        try { bot.clearControlStates?.(); } catch { /* ignore */ }
    }
    if (agent) {
        try { agent.actions?.cancelResume?.(); } catch { /* ignore */ }
        if (agent.mode_profile?._detAbortController) {
            try { agent.mode_profile._detAbortController.abort(); } catch { /* ignore */ }
            agent.mode_profile._detAbortController = null;
        }
        if (agent.self_prompter?.isActive?.()) {
            try { agent.self_prompter.stopLoop(); } catch { /* ignore */ }
        }
    }
}

/**
 * Cascade `onExit(ctx)` bottom-up down an active behavior subtree so leaf tasks
 * tear down listeners, stop pathing/digging, and pop `BehaviourStack` frames
 * cleanly before their parent exits. Preserves task objects for later resume.
 */
export async function teardownSubtree(task, ctx = {}) {
    if (!task) return;
    if (Array.isArray(task.children)) {
        for (let i = task.children.length - 1; i >= 0; i--) {
            await teardownSubtree(task.children[i], ctx);
        }
    }
    if (task._entered) {
        try {
            if (typeof task.onExit === 'function') {
                await task.onExit(ctx);
            }
        } catch (err) {
            console.warn(`[PriorityArbiter] onExit threw for ${task.name || 'unnamed'}: ${err.message}`);
        } finally {
            task._entered = false;
        }
    }
}

/**
 * Priority Arbiter managing registered behaviors `{ name, priority, isActive, onEnter, tick, onExit, children }`.
 * Higher `priority` wins. Preempting a lower-priority active behavior cascades
 * `onExit()` down its subtree and restores/resumes it once the higher-priority
 * behavior finishes.
 */
export class PriorityArbiter {
    constructor() {
        this._behaviors = [];
        this._active = null;
    }

    register(behavior) {
        if (!behavior?.name) throw new Error('Behavior requires a name');
        this._behaviors = this._behaviors.filter(b => b.name !== behavior.name);
        this._behaviors.push(behavior);
        this._behaviors.sort((a, b) => (b.priority || 0) - (a.priority || 0));
    }

    unregister(name) {
        this._behaviors = this._behaviors.filter(b => b.name !== name);
    }

    getActiveName() {
        return this._active?.name || null;
    }

    /**
     * Evaluate priorities and tick the winning behavior.
     * Preempts and cascades teardown if a higher-priority behavior activates.
     */
    async tick(ctx = {}) {
        let winner = null;
        for (const b of this._behaviors) {
            const wantsRun = typeof b.isActive === 'function' ? Boolean(b.isActive(ctx)) : true;
            if (wantsRun) {
                winner = b;
                break;
            }
        }

        if (winner !== this._active) {
            if (this._active) {
                await teardownSubtree(this._active, ctx);
                // Clean up transient bot movement/dig state on preemption
                if (ctx.bot) {
                    try { ctx.bot.pathfinder?.stop?.(); } catch { /* ignore */ }
                    try { ctx.bot.clearControlStates?.(); } catch { /* ignore */ }
                    // Pop any extra protection frame pushed by the preempted behavior
                    if (this._active._pushedBehaviourFrame) {
                        getBehaviourStack(ctx.bot).pop();
                        this._active._pushedBehaviourFrame = false;
                    }
                }
            }
            this._active = winner;
            if (this._active && !this._active._entered) {
                this._active._entered = true;
                if (typeof this._active.onEnter === 'function') {
                    await this._active.onEnter(ctx);
                }
            }
        }

        if (this._active && typeof this._active.tick === 'function') {
            await this._active.tick(ctx);
        }

        return this._active?.name || null;
    }

    /** Force-teardown the currently active behavior (e.g. on emergency stop). */
    async reset(ctx = {}) {
        if (this._active) {
            await teardownSubtree(this._active, ctx);
            this._active = null;
        }
    }
}
