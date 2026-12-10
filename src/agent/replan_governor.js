/**
 * Replan Governor — Anti-stall watchdog with cycle-settled progress gating and
 * graduated backoff (MemorySmith pattern, with `_stallAttempt` reset bug fixed).
 *
 * Prevents self-prompting from silently spinning in tight 2s loops when the LLM
 * repeats identical failing or no-op commands (e.g. `!collectBlocks` -> fail ->
 * `!nearbyBlocks` -> `!collectBlocks` -> fail ...).
 *
 * Key invariants:
 *   1. Parameter-stripped action fingerprinting (`goal:cmd1,cmd2`) detects both
 *      single-command loops and 2-step oscillation loops regardless of argument tweaks.
 *   2. Cycle-settled progress gate: only calls `recordProgress()` when real world
 *      progress occurred (total inventory delta, blocks placed, or predicate advance)
 *      — never on query-only commands (`!inventory`, `!nearbyBlocks`, etc.).
 *   3. `_stallAttempt` resets ONLY on real progress or a goal change — never when
 *      entering backoff (fixing MemorySmith's reset bug so backoff actually climbs
 *      `[5s, 10s, 20s, 30s]`).
 *   4. Per-tool concurrency caps prevent overlapping duplicate executions.
 */

export const BACKOFF_SCHEDULE_MS = Object.freeze([5000, 10000, 20000, 30000]);

export const QUERY_ONLY_COMMANDS = Object.freeze(new Set([
    '!inventory',
    '!nearbyBlocks',
    '!stats',
    '!entities',
    '!modes',
    '!savedPlaces',
    '!viewGoals',
    '!viewRules',
    '!help',
    '!findStructure',
    '!checkBlueprint',
    '!checkBlueprintLevel',
    '!getBlueprint',
    '!getBlueprintLevel',
]));

/**
 * Strip arguments from a raw command invocation (`!collectBlocks("oak_log", 4)` -> `!collectBlocks`).
 */
export function stripCommandArgs(rawCommand) {
    if (typeof rawCommand !== 'string') return '';
    const trimmed = rawCommand.trim();
    const match = trimmed.match(/^![a-zA-Z0-9_]+/);
    return match ? match[0] : trimmed.split(/\s+/)[0] || '';
}

/**
 * Count total items across all inventory slots for cycle-settled delta detection.
 * Uses `slots` when populated (includes armor/offhand), falling back to `items()`.
 */
export function snapshotInventoryDigest(bot) {
    if (!bot?.inventory) return '';
    const slots = Array.isArray(bot.inventory.slots) && bot.inventory.slots.some(Boolean)
        ? bot.inventory.slots
        : (typeof bot.inventory.items === 'function' ? bot.inventory.items() : []);
    const counts = new Map();
    for (const s of slots) {
        if (!s?.name || !(s.count > 0)) continue;
        counts.set(s.name, (counts.get(s.name) || 0) + s.count);
    }
    return Array.from(counts.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([k, v]) => `${k}:${v}`)
        .join(',');
}

export class ReplanGovernor {
    constructor(options = {}) {
        this.stallThreshold = options.stallThreshold ?? 5;
        this.backoffSchedule = options.backoffSchedule || BACKOFF_SCHEDULE_MS;
        this.queryCommands = options.queryCommands || QUERY_ONLY_COMMANDS;

        this._activeGoal = null;
        this._fingerprintCounts = new Map();
        this._recentActions = [];
        this._consecutiveNoProgress = 0;
        this._stallAttempt = 0;
        this._toolInFlight = new Map();
    }

    /**
     * Reset all stall state when switching to a brand-new goal.
     */
    onGoalChange(newGoal) {
        const normalized = this._normalizeGoal(newGoal);
        if (normalized === this._activeGoal) return;
        this._activeGoal = normalized;
        this._fingerprintCounts.clear();
        this._recentActions = [];
        this._consecutiveNoProgress = 0;
        this._stallAttempt = 0;
    }

    /**
     * Record verified world progress. Resets stall counters AND `_stallAttempt`.
     */
    recordProgress() {
        this._fingerprintCounts.clear();
        this._recentActions = [];
        this._consecutiveNoProgress = 0;
        this._stallAttempt = 0;
    }

    /**
     * Build a parameter-stripped action fingerprint for `(goal, commands)`.
     */
    buildFingerprint(goal, executedCommands = []) {
        const normGoal = this._normalizeGoal(goal);
        const cmds = executedCommands
            .map(stripCommandArgs)
            .filter(Boolean);
        const actionKey = cmds.length > 0 ? cmds.join(',') : 'none';
        return `${normGoal}:${actionKey}`;
    }

    /**
     * Evaluate a completed self-prompt cycle after all side effects have settled.
     *
     * @param {object} params
     * @param {string} params.goal - Current goal prompt
     * @param {string[]} params.executedCommands - Commands executed during this cycle
     * @param {string} params.invBefore - Inventory digest before cycle
     * @param {string} params.invAfter - Inventory digest after cycle
     * @param {number} [params.blocksPlacedBefore=0] - Cumulative placed-block counter before cycle
     * @param {number} [params.blocksPlacedAfter=0] - Cumulative placed-block counter after cycle
     * @param {boolean} [params.predicateAdvanced=false] - True if a goal predicate advanced
     * @returns {{
     *   progressed: boolean,
     *   stalled: boolean,
     *   stallAttempt: number,
     *   backoffMs: number,
     *   fingerprint: string,
     *   repeatCount: number,
     *   hint: string | null,
     * }}
     */
    evaluateCycle({
        goal = '',
        executedCommands = [],
        invBefore = '',
        invAfter = '',
        blocksPlacedBefore = 0,
        blocksPlacedAfter = 0,
        predicateAdvanced = false,
    } = {}) {
        const normGoal = this._normalizeGoal(goal);
        if (normGoal !== this._activeGoal) {
            this.onGoalChange(goal);
        }

        const stripped = executedCommands.map(stripCommandArgs).filter(Boolean);
        const hasNonQueryCommand = stripped.some(cmd => !this.queryCommands.has(cmd));
        const inventoryChanged = invBefore !== invAfter;
        const blocksPlacedDelta = Math.max(0, (blocksPlacedAfter || 0) - (blocksPlacedBefore || 0));

        // Cycle-settled progress gate: query-only cycles NEVER count as real progress
        // even if ambient inventory shifted accidentally unless a real state change occurred.
        const progressed = Boolean(
            predicateAdvanced ||
            blocksPlacedDelta > 0 ||
            (inventoryChanged && hasNonQueryCommand)
        );

        const fingerprint = this.buildFingerprint(goal, stripped);

        if (progressed) {
            this.recordProgress();
            return {
                progressed: true,
                stalled: false,
                stallAttempt: 0,
                backoffMs: 0,
                fingerprint,
                repeatCount: 0,
                hint: null,
            };
        }

        // Track both single-cycle fingerprints and 2-cycle oscillation pairs
        this._consecutiveNoProgress++;
        const nextCount = (this._fingerprintCounts.get(fingerprint) || 0) + 1;
        this._fingerprintCounts.set(fingerprint, nextCount);

        let pairCount = 0;
        const lastAction = stripped[stripped.length - 1] || 'none';
        this._recentActions.push(lastAction);
        if (this._recentActions.length > 12) this._recentActions.shift();
        if (this._recentActions.length >= 2) {
            const pairKey = `${normGoal}:pair:${this._recentActions[this._recentActions.length - 2]}->${lastAction}`;
            pairCount = (this._fingerprintCounts.get(pairKey) || 0) + 1;
            this._fingerprintCounts.set(pairKey, pairCount);
        }

        const effectiveRepeat = Math.max(nextCount, pairCount);
        const isStalled = effectiveRepeat >= this.stallThreshold || this._consecutiveNoProgress >= this.stallThreshold;

        if (!isStalled) {
            return {
                progressed: false,
                stalled: false,
                stallAttempt: this._stallAttempt,
                backoffMs: 0,
                fingerprint,
                repeatCount: effectiveRepeat,
                hint: null,
            };
        }

        // Escalate _stallAttempt WITHOUT resetting it until real progress or goal change
        this._stallAttempt++;
        const idx = Math.min(this._stallAttempt - 1, this.backoffSchedule.length - 1);
        const backoffMs = this.backoffSchedule[idx];

        const hint = `[ReplanGovernor] Detected repeated loop without inventory or build progress (${this._consecutiveNoProgress} cycles, last=${lastAction}, attempt=${this._stallAttempt}). Do NOT repeat ${lastAction}; choose a different strategy (e.g., move to a new area, use !obtainItem, check prerequisites, or !endGoal if blocked).`;

        return {
            progressed: false,
            stalled: true,
            stallAttempt: this._stallAttempt,
            backoffMs,
            fingerprint,
            repeatCount: effectiveRepeat,
            hint,
        };
    }

    /**
     * Acquire a concurrency slot for a named tool/command.
     * Returns false if `cap` concurrent invocations are already running.
     */
    acquireToolSlot(toolName, cap = 1) {
        const key = stripCommandArgs(toolName) || String(toolName || '');
        const current = this._toolInFlight.get(key) || 0;
        if (current >= cap) return false;
        this._toolInFlight.set(key, current + 1);
        return true;
    }

    /** Release a previously acquired tool concurrency slot. */
    releaseToolSlot(toolName) {
        const key = stripCommandArgs(toolName) || String(toolName || '');
        const current = this._toolInFlight.get(key) || 0;
        if (current <= 1) {
            this._toolInFlight.delete(key);
        } else {
            this._toolInFlight.set(key, current - 1);
        }
    }

    getStats() {
        return {
            activeGoal: this._activeGoal,
            consecutiveNoProgress: this._consecutiveNoProgress,
            stallAttempt: this._stallAttempt,
            trackedFingerprints: this._fingerprintCounts.size,
            inFlightTools: Object.fromEntries(this._toolInFlight.entries()),
        };
    }

    _normalizeGoal(goal) {
        return String(goal || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80);
    }
}
