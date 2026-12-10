/**
 * Scoped Behaviour & Protection Stack (inspired by AltoClef `BotBehaviour`).
 *
 * Copy-on-push constraint stack attached to a bot instance (`bot._behaviourStack`).
 * Deterministic tasks push a frame before starting (protecting target outputs,
 * required crafting ingredients, tools, and active workstations) and pop it in
 * `finally` so protection never leaks after the task ends or throws.
 *
 * Consumers:
 *   - `src/utils/inventory_utils.js` (`snapshotInventory` / `getGoalProtectedItems`)
 *     consults `getProtectedItems(bot)` so `autoDiscardAllJunk` never throws away
 *     items needed by an active crafting/smelting/gathering chain.
 *   - `src/agent/planner/obtain_item.js` wraps every recursive acquisition step
 *     in `withBehaviour(...)`.
 */

export class BehaviourStack {
    constructor() {
        this._frames = [
            {
                protectedItems: new Set(),
                avoidBreaking: new Set(),
            },
        ];
    }

    /** Return the active top frame. */
    current() {
        return this._frames[this._frames.length - 1];
    }

    /** Push a copied frame augmented with optional extra protections. */
    push({ protectItems = [], avoidBreak = [] } = {}) {
        const prev = this.current();
        const next = {
            protectedItems: new Set(prev.protectedItems),
            avoidBreaking: new Set(prev.avoidBreaking),
        };
        for (const item of protectItems) {
            if (item) next.protectedItems.add(item);
        }
        for (const block of avoidBreak) {
            if (block) next.avoidBreaking.add(block);
        }
        this._frames.push(next);
        return this._frames.length - 1;
    }

    /** Pop the top frame. Never pops the base root frame. */
    pop() {
        if (this._frames.length > 1) {
            this._frames.pop();
        }
    }

    /** Run `fn` inside a pushed behaviour frame, guaranteeing pop() on every exit. */
    async withFrame(opts, fn) {
        this.push(opts);
        try {
            return await fn();
        } finally {
            this.pop();
        }
    }

    /** Read-only view of currently protected item names. */
    getProtectedItems() {
        return this.current().protectedItems;
    }

    /** Read-only view of blocks currently avoided for breaking. */
    getAvoidBreaking() {
        return this.current().avoidBreaking;
    }

    depth() {
        return this._frames.length - 1;
    }
}

/**
 * Lazily attach and return a bot's BehaviourStack.
 * Safe when `bot` is null/undefined (returns a fresh empty stack).
 */
export function getBehaviourStack(bot) {
    if (!bot) return new BehaviourStack();
    if (!bot._behaviourStack) {
        bot._behaviourStack = new BehaviourStack();
    }
    return bot._behaviourStack;
}

/**
 * Return the Set of currently behaviour-protected item names for `bot`,
 * or an empty Set if no stack is active.
 */
export function getBehaviourProtectedItems(bot) {
    return bot?._behaviourStack ? bot._behaviourStack.getProtectedItems() : new Set();
}
