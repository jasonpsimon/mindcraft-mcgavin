/**
 * Inventory Freshness Gate (MemorySmith pattern).
 *
 * Prevents false goal completions caused by evaluating inventory predicates
 * (e.g. `ModeProfile._evaluatePredicate`) against stale pre-death or pre-sync
 * Mineflayer inventory slots.
 *
 * Lifecycle:
 *   - `markInventoryStale(bot, reason)` sets `bot._isInventoryStale = true`
 *     (called on `death` and goal transitions) and arms a safety fallback timer
 *     so an empty post-death inventory that emits zero `updateSlot` events
 *     cannot stay permanently stale.
 *   - `markInventoryFresh(bot, reason)` clears `bot._isInventoryStale = false`
 *     when inventory sync completes (`windowItems` / `updateSlot` after respawn,
 *     or after the safety fallback settles).
 *   - `hookInventoryFreshness(bot)` wires the idempotent Mineflayer listeners once.
 */

const DEFAULT_STALE_FALLBACK_MS = 2500;

export function markInventoryStale(bot, reason = 'unknown', fallbackMs = DEFAULT_STALE_FALLBACK_MS) {
    if (!bot) return;
    bot._isInventoryStale = true;
    bot._inventoryStaleReason = reason;
    if (bot._inventoryFreshTimer) {
        clearTimeout(bot._inventoryFreshTimer);
        bot._inventoryFreshTimer = null;
    }
    if (fallbackMs > 0) {
        bot._inventoryFreshTimer = setTimeout(() => {
            bot._inventoryFreshTimer = null;
            if (bot._isInventoryStale) {
                markInventoryFresh(bot, `fallback_timeout(${reason})`);
            }
        }, fallbackMs);
        if (typeof bot._inventoryFreshTimer.unref === 'function') {
            bot._inventoryFreshTimer.unref();
        }
    }
    console.log(`[InventoryFreshness] marked stale reason=${reason}`);
}

export function markInventoryFresh(bot, reason = 'sync') {
    if (!bot) return;
    const wasStale = Boolean(bot._isInventoryStale);
    bot._isInventoryStale = false;
    bot._inventoryStaleReason = null;
    if (bot._inventoryFreshTimer) {
        clearTimeout(bot._inventoryFreshTimer);
        bot._inventoryFreshTimer = null;
    }
    if (wasStale) {
        console.log(`[InventoryFreshness] cleared stale state reason=${reason}`);
    }
}

export function isInventoryStale(bot) {
    return Boolean(bot?._isInventoryStale);
}

/**
 * Attach idempotent freshness listeners to a Mineflayer bot instance.
 */
export function hookInventoryFreshness(bot, options = {}) {
    if (!bot || bot._hookedInventoryFreshness) return;
    bot._hookedInventoryFreshness = true;
    const fallbackMs = options.fallbackMs ?? DEFAULT_STALE_FALLBACK_MS;

    bot.on('death', () => {
        markInventoryStale(bot, 'death', fallbackMs);
    });

    bot.on('respawn', () => {
        // After respawn, wait briefly for server inventory packets before
        // declaring slots fresh (or clear sooner on updateSlot / window_items).
        markInventoryStale(bot, 'respawn', fallbackMs);
    });

    // Clear stale gate once the server pushes fresh inventory slot data
    if (bot.inventory && typeof bot.inventory.on === 'function') {
        bot.inventory.on('updateSlot', () => {
            if (bot._isInventoryStale && bot._inventoryStaleReason !== 'death') {
                markInventoryFresh(bot, 'updateSlot');
            }
        });
    }

    if (bot._client && typeof bot._client.on === 'function') {
        bot._client.on('window_items', (packet) => {
            if (packet?.windowId === 0 && bot._isInventoryStale) {
                markInventoryFresh(bot, 'window_items');
            }
        });
    }
}
