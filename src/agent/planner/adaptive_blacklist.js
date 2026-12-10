/**
 * Adaptive Block Failure Blacklist + 2× Distance Target Hysteresis (AltoClef pattern).
 *
 * Solves two chronic Minecraft bot failure modes:
 *   1. Retrying the exact same unreachable block over and over (or conversely,
 *      permanently banning a block that becomes reachable once the bot walks
 *      closer or upgrades its pickaxe).
 *      Each blacklisted coordinate stores `{ failures, bestDistSq, bestPickaxeTier, blockedAt }`:
 *      it auto-unblacklists if the bot moves significantly closer
 *      (`distSq < bestDistSq * 0.5`), upgrades its pickaxe tier, or the scaled TTL expires.
 *   2. Target oscillation across ravines/trees: when selecting among candidate blocks,
 *      `selectWithHysteresis` keeps the previously committed target unless a new candidate
 *      is strictly more than 2× closer (`distSq < prevDistSq / 4`).
 */

import { getBestPickaxeTier } from './item_catalogue.js';

const BASE_TTL_MS = 45_000;
const MAX_TTL_MULTIPLIER = 4;

function posKey(pos) {
    return `${Math.floor(pos.x)},${Math.floor(pos.y)},${Math.floor(pos.z)}`;
}

function distSq3(a, b) {
    if (!a || !b) return Infinity;
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const dz = a.z - b.z;
    return dx * dx + dy * dy + dz * dz;
}

export class AdaptiveBlockBlacklist {
    constructor(options = {}) {
        this.baseTtlMs = options.baseTtlMs ?? BASE_TTL_MS;
        this.entries = new Map(); // key -> { failures, bestDistSq, bestPickaxeTier, blockedAt }
    }

    /** Record a collection/dig failure at `pos`. */
    recordFailure(bot, pos, now = Date.now()) {
        if (!pos) return;
        const key = posKey(pos);
        const botPos = bot?.entity?.position;
        const curDistSq = distSq3(botPos, pos);
        const curTier = getBestPickaxeTier(bot);
        const prev = this.entries.get(key);

        this.entries.set(key, {
            failures: (prev?.failures || 0) + 1,
            bestDistSq: prev ? Math.min(prev.bestDistSq, curDistSq) : curDistSq,
            bestPickaxeTier: prev ? Math.max(prev.bestPickaxeTier, curTier) : curTier,
            blockedAt: now,
        });
    }

    /**
     * Check whether `pos` should currently be skipped for `bot`.
     * Automatically un-blacklists (and deletes the entry) when:
     *   - scaled TTL has expired, OR
     *   - bot moved significantly closer (`distSq < bestDistSq * 0.5`), OR
     *   - bot upgraded its pickaxe tier (`curTier > bestPickaxeTier`).
     */
    isBlacklisted(bot, pos, now = Date.now()) {
        if (!pos) return false;
        const key = posKey(pos);
        const entry = this.entries.get(key);
        if (!entry) return false;

        const ttl = this.baseTtlMs * Math.min(entry.failures, MAX_TTL_MULTIPLIER);
        if (now - entry.blockedAt >= ttl) {
            this.entries.delete(key);
            return false;
        }

        const curTier = getBestPickaxeTier(bot);
        if (curTier > entry.bestPickaxeTier) {
            this.entries.delete(key);
            return false;
        }

        const botPos = bot?.entity?.position;
        if (botPos && Number.isFinite(entry.bestDistSq)) {
            const curDistSq = distSq3(botPos, pos);
            if (curDistSq < entry.bestDistSq * 0.5) {
                this.entries.delete(key);
                return false;
            }
        }

        return true;
    }

    /** Remove `pos` from blacklist (e.g. after successful collection). */
    clear(pos) {
        if (!pos) return;
        this.entries.delete(posKey(pos));
    }

    /** Evict expired entries. */
    prune(now = Date.now()) {
        for (const [key, entry] of this.entries.entries()) {
            const ttl = this.baseTtlMs * Math.min(entry.failures, MAX_TTL_MULTIPLIER);
            if (now - entry.blockedAt >= ttl) {
                this.entries.delete(key);
            }
        }
    }

    size() {
        return this.entries.size;
    }
}

/**
 * Lazily attach and return a bot's `AdaptiveBlockBlacklist`.
 */
export function getBlockBlacklist(bot) {
    if (!bot) return new AdaptiveBlockBlacklist();
    if (!bot._adaptiveBlockBlacklist) {
        bot._adaptiveBlockBlacklist = new AdaptiveBlockBlacklist();
    }
    return bot._adaptiveBlockBlacklist;
}

/**
 * Select the best candidate block using AltoClef's 2× distance hysteresis:
 * if `prevTargetPos` is still among `candidates`, keep it unless the nearest
 * alternative is strictly more than 2× closer (`bestDistSq < prevDistSq / 4`).
 *
 * @param {{ x: number, y: number, z: number }} botPos
 * @param {Array<{ position?: { x: number, y: number, z: number }, x?: number, y?: number, z?: number }>} candidates
 * @param {{ x: number, y: number, z: number } | null} prevTargetPos
 * @returns {object | null}
 */
export function selectWithHysteresis(botPos, candidates, prevTargetPos = null) {
    if (!Array.isArray(candidates) || candidates.length === 0) return null;
    if (!botPos) return candidates[0];

    let best = candidates[0];
    let bestDistSq = distSq3(botPos, best.position || best);

    for (let i = 1; i < candidates.length; i++) {
        const c = candidates[i];
        const d = distSq3(botPos, c.position || c);
        if (d < bestDistSq) {
            best = c;
            bestDistSq = d;
        }
    }

    if (!prevTargetPos) return best;

    const prevKey = posKey(prevTargetPos);
    const prevCandidate = candidates.find(c => posKey(c.position || c) === prevKey);
    if (!prevCandidate) return best;

    const prevDistSq = distSq3(botPos, prevCandidate.position || prevCandidate);
    // Switch away from prevCandidate ONLY if the new best is >2× closer (distSq < prevDistSq / 4)
    if (bestDistSq < prevDistSq / 4) {
        return best;
    }
    return prevCandidate;
}
