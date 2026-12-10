/**
 * Table-Driven Intent Router for Kid-Friendly Instant Chat & Zero-LLM Fast Paths
 * (Phase 5 / #41, Code Rule 1 + MemorySmith pattern).
 *
 * Replaces the inline 155-line regex chain in `agent.js` with a declarative
 * handler registry:
 *   1. `SYSTEM_MESSAGE_PATTERNS` filter drops server/admin/plugin noise before LLM.
 *   2. Zero-LLM instant family queries (<50ms, 0 LLM tokens):
 *      - "where are you?" / coords / distance
 *      - "what are you doing?" / active goal / mode profile
 *      - "how's your health?" / HP + hunger
 *      - "do you have <item>?" / inventory count via `ItemCatalogue`
 *      - "find a village / mansion / outpost / ..." -> `#7f` Structure Oracle
 *      - "remember that X is Y" -> persistent `long_term_memory`
 *   3. Natural-language goal/rule/urgent handlers (extracted from `agent.js`).
 *   4. Parallel "Act Now, Chat Warmly": compound social/help requests ("come help me!")
 *      dispatch `!goToPlayer` immediately while still passing to the LLM for a warm reply.
 */

import { normalizeItemName, countOwnedItems } from './planner/item_catalogue.js';
import { resolvePersistentRule } from './persistent_rules.js';

export const SYSTEM_MESSAGE_PATTERNS = Object.freeze([
    /^\[server\]/i,
    /^\[console\]/i,
    /^\[broadcast\]/i,
    /^\[admin\]/i,
    /^\[system\]/i,
    /\bjoined the game\b/i,
    /\bleft the game\b/i,
    /\bhas made the advancement\b/i,
    /\bhas completed the challenge\b/i,
    /\bhas reached the goal\b/i,
    /\bwas slain by\b/i,
    /\bfell from a high place\b/i,
    /\btried to swim in lava\b/i,
    /\bdrowned\b/i,
    /\bblew up\b/i,
    /\bset own game mode to\b/i,
    /\bsaving the game\b/i,
    /\bsaved the game\b/i,
]);

const STRUCTURE_ALIASES = Object.freeze({
    village: 'village',
    villager: 'village',
    outpost: 'outpost',
    pillager: 'outpost',
    mansion: 'mansion',
    'woodland mansion': 'mansion',
    monument: 'monument',
    'ocean monument': 'monument',
    'ancient city': 'ancient_city',
    ancient_city: 'ancient_city',
    'trail ruins': 'trail_ruins',
    trail_ruins: 'trail_ruins',
    fortress: 'fortress',
    bastion: 'bastion',
    stronghold: 'stronghold',
});

/**
 * Return true if `(username, message)` looks like server/system/plugin broadcast noise
 * that should never trigger an LLM turn.
 */
export function isSystemNoise(username, message) {
    if (!message || typeof message !== 'string') return true;
    const u = String(username || '').toLowerCase();
    if (u === 'server' || u === 'console' || u === 'system' || u === 'rcon') {
        return true;
    }
    const trimmed = message.trim();
    return SYSTEM_MESSAGE_PATTERNS.some(re => re.test(trimmed));
}

function formatBotLocation(agent, username) {
    const bot = agent?.bot;
    const pos = bot?.entity?.position;
    if (!pos) return "I'm still loading into the world!";
    const x = Math.floor(pos.x);
    const y = Math.floor(pos.y);
    const z = Math.floor(pos.z);
    const dim = String(bot.game?.dimension || 'overworld').replace(/^minecraft:/, '');

    let distPart = '';
    const playerPos = bot.players?.[username]?.entity?.position;
    if (playerPos) {
        const dx = pos.x - playerPos.x;
        const dy = pos.y - playerPos.y;
        const dz = pos.z - playerPos.z;
        const dist = Math.round(Math.sqrt(dx * dx + dy * dy + dz * dz));
        distPart = ` (about ${dist} blocks from you)`;
    }
    return `I'm at x=${x}, y=${y}, z=${z} in the ${dim}${distPart}!`;
}

function formatBotActivity(agent) {
    const mode = agent?.mode_profile?.runtime || 'normal';
    const goal = agent?.self_prompter && !agent.self_prompter.isStopped()
        ? agent.self_prompter.prompt
        : null;
    const action = agent?.actions?.currentActionLabel || '';
    if (goal) {
        return `Right now I'm in ${mode} mode working on: "${goal}"${action ? ` (${action})` : ''}.`;
    }
    if (action) {
        return `I'm currently running ${action} (${mode} mode).`;
    }
    return `I'm hanging out in ${mode} mode — ready to help whenever you need me!`;
}

function formatBotHealth(agent) {
    const bot = agent?.bot;
    const hp = typeof bot?.health === 'number' ? Math.round(bot.health) : '?';
    const food = typeof bot?.food === 'number' ? Math.round(bot.food) : '?';
    const mood = typeof hp === 'number' && hp <= 8 ? 'I could use some food or backup!' : 'Feeling good!';
    return `Health: ${hp}/20, Hunger: ${food}/20. ${mood}`;
}

function parseGiveRequest(msgLower, username) {
    const giveMatch = msgLower.match(/(?:give me|hand over|pass me|drop me|toss me)\s+(.+)/);
    if (!giveMatch) return null;
    let phrase = giveMatch[1].trim()
        .replace(/\s*(from your inventory|from inventory|back|please|right now|now)\s*\.?\s*$/g, '')
        .replace(/^(my|the|your|both|all|some|a|an)\s+/g, '')
        .replace(/^(my|the|your)\s+/g, '');
    let qty = 1;
    const qtyMatch = phrase.match(/^(\d+|both|all)\s+/);
    if (qtyMatch) {
        if (qtyMatch[1] === 'both') qty = 2;
        else if (qtyMatch[1] === 'all') qty = 64;
        else qty = parseInt(qtyMatch[1], 10) || 1;
        phrase = phrase.slice(qtyMatch[0].length);
    } else if (msgLower.includes('both')) {
        qty = 2;
    }
    let rawItem = phrase
        .replace(/(regular|enchanted|of the|of|my|the|your)/g, '')
        .trim()
        .replace(/\s+/g, '_');
    if (rawItem.endsWith('xes')) rawItem = rawItem.slice(0, -2);
    else if (rawItem.endsWith('s') && !rawItem.endsWith('ss')) rawItem = rawItem.slice(0, -1);
    rawItem = rawItem.replace(/_+/g, '_').replace(/^_|_$/g, '');
    if (!rawItem) return null;
    return {
        item: rawItem,
        qty,
        cmd: `!givePlayer("${username}", "${rawItem}", ${qty})`,
    };
}

/**
 * Declarative intent registry (Code Rule 1).
 * Each handler returns either `null` (no match) or a routing descriptor:
 *   {
 *     name: string,
 *     reply?: string,           // immediate friendly chat response
 *     commands?: string[],      // deterministic commands to execute
 *     stopSelfPrompter?: boolean,
 *     passToLlm?: boolean,      // true for parallel "Act Now, Chat Warmly"
 *     customAction?: async (agent, username, text) => string | void,
 *   }
 */
export const INTENT_HANDLERS = Object.freeze([
    // 1. Instant family query: "where are you?"
    {
        name: 'query_location',
        match: (msgLower) => /\b(where are you|where r u|what are your coords|what's your position|whats your position|your coordinates)\b/.test(msgLower),
        handle: (agent, username) => ({
            name: 'query_location',
            reply: formatBotLocation(agent, username),
        }),
    },

    // 2. Instant family query: "what are you doing?"
    {
        name: 'query_activity',
        match: (msgLower) => /\b(what are you doing|what r u doing|whatcha doing|what's your status|whats your status|what are you working on)\b/.test(msgLower),
        handle: (agent) => ({
            name: 'query_activity',
            reply: formatBotActivity(agent),
        }),
    },

    // 3. Instant family query: "how's your health / hunger?"
    {
        name: 'query_health',
        match: (msgLower) => /\b(how(?:'s| is) your health|how much health|are you hurt|are you okay|are you hungry|how's your hp|whats your hp)\b/.test(msgLower),
        handle: (agent) => ({
            name: 'query_health',
            reply: formatBotHealth(agent),
        }),
    },

    // 4. Instant family query: "do you have <item>?" / "how many <item> do you have?"
    {
        name: 'query_inventory_item',
        match: (msgLower) => /(?:do you have|got any|how many|how much)\s+(?:any\s+|some\s+|a\s+|an\s+)?([a-z][a-z\s_]{1,28}?)(?:\s+do you have|\s+left|\s+on you)?\s*\??$/.exec(msgLower),
        handle: (agent, _username, _raw, m) => {
            const rawPhrase = m[1].trim().replace(/\s+/g, '_');
            // Avoid catching broad social questions like "do you have time / a minute / fun"
            if (['time', 'a_minute', 'fun', 'any_idea', 'plans'].includes(rawPhrase)) return null;
            const singular = rawPhrase.endsWith('s') && !rawPhrase.endsWith('ss') && rawPhrase !== 'planks'
                ? rawPhrase.slice(0, -1)
                : rawPhrase;
            const canonical = normalizeItemName(singular);
            const count = countOwnedItems(agent?.bot, canonical);
            const display = canonical.replace(/_/g, ' ');
            const reply = count > 0
                ? `Yep! I have ${count} ${display}.`
                : `Nope, I don't have any ${display} right now.`;
            return { name: 'query_inventory_item', reply };
        },
    },

    // 5. Instant Structure Oracle query: "find a village / mansion / outpost / ..."
    {
        name: 'find_structure',
        match: (msgLower) => /\b(?:find|locate|where(?:'s| is)(?: the)?(?: nearest)?)\s+(?:a\s+|an\s+|the\s+)?(village|villager|outpost|pillager|woodland mansion|mansion|ocean monument|monument|ancient city|ancient_city|trail ruins|trail_ruins|fortress|bastion|stronghold)\b/.exec(msgLower),
        handle: (_agent, _username, _raw, m) => {
            const mapped = STRUCTURE_ALIASES[m[1].toLowerCase()];
            if (!mapped) return null;
            return {
                name: 'find_structure',
                commands: [`!findStructure("${mapped}")`],
            };
        },
    },

    // 6. Persistent fact capture: "remember that X is Y" / "remember X is at ..."
    {
        name: 'remember_fact',
        match: (msgLower) => /^remember(?:\s+that)?\s+(.{4,180})$/i.exec(msgLower),
        handle: (_agent, username, rawText) => {
            const fact = rawText.replace(/^remember(?:\s+that)?\s+/i, '').trim();
            if (!fact) return null;
            return {
                name: 'remember_fact',
                reply: `Got it, ${username}! I'll remember: "${fact}"`,
                customAction: async (agent) => {
                    if (agent?.long_term_memory?.store) {
                        await agent.long_term_memory.store(`${username} told me: ${fact}`, 'fact', {
                            source: 'player_fact',
                            username,
                        });
                    }
                    return `Remembered fact: ${fact}`;
                },
            };
        },
    },

    // 7. Parallel "Act Now, Chat Warmly": compound help requests ("come help me!")
    {
        name: 'parallel_come_help',
        match: (msgLower) => /\b(come help|come over and help|help me|come save me|need your help)\b/.test(msgLower),
        handle: (_agent, username) => ({
            name: 'parallel_come_help',
            commands: [`!goToPlayer("${username}", 3)`],
            stopSelfPrompter: true,
            passToLlm: true, // start moving immediately AND let LLM send a warm reply
        }),
    },

    // 8. Queue goal: "add a goal to..." / "queue goal..." / "next goal..."
    {
        name: 'queue_goal',
        match: (msgLower) => /(?:add (?:a )?goal|queue (?:a )?goal|next goal|new goal)[:\s]+["']?(.+?)["']?\s*$/.exec(msgLower),
        handle: (_agent, _username, _raw, m) => {
            const goalText = m[1].replace(/^(?:to |for )/i, '').trim();
            return {
                name: 'queue_goal',
                reply: `Got it, I'll queue that goal: "${goalText}"`,
                commands: [`!addGoal("${goalText}")`],
            };
        },
    },

    // 9. Set goal: "set goal to..." / "your goal is..." / "work on..."
    {
        name: 'set_goal',
        match: (msgLower) => /(?:set (?:a |your )?goal|your goal is|work on|start working on|go (?:do|mine|collect|craft|build|find|get))[:\s]+["']?(.+?)["']?\s*$/.exec(msgLower),
        handle: (_agent, _username, _raw, m) => {
            const goalText = m[1].replace(/^(?:to |for )/i, '').trim();
            return {
                name: 'set_goal',
                reply: `On it! Setting goal: "${goalText}"`,
                commands: [`!goal("${goalText}")`],
            };
        },
    },

    // 10. View goals
    {
        name: 'view_goals',
        match: (msgLower) => /(?:show|list|view|what are|what's in).*(?:goal|queue)/.test(msgLower),
        handle: (agent) => ({
            name: 'view_goals',
            reply: agent?.self_prompter?.viewGoals?.() || 'No goals active.',
        }),
    },

    // 11. Add persistent rule
    {
        name: 'add_rule',
        match: (msgLower) => /(?:add (?:a )?rule|whenever you (?:see|find|notice)|always (?:collect|mine|pick up|grab))[:\s]+["']?(.+?)["']?\s*$/.exec(msgLower),
        handle: (_agent, _username, _raw, m) => {
            const ruleText = m[1].trim().replace(/"/g, "'");
            const { defaultAction } = resolvePersistentRule(ruleText);
            return {
                name: 'add_rule',
                reply: `Rule added: "${ruleText}" → ${defaultAction}`,
                commands: [`!addRule("${ruleText}")`],
            };
        },
    },

    // 12. View rules
    {
        name: 'view_rules',
        match: (msgLower) => /(?:show|list|view|what are).*(?:rule)/.test(msgLower),
        handle: (agent) => ({
            name: 'view_rules',
            reply: agent?.self_prompter?.viewRules?.() || 'No persistent rules active.',
        }),
    },

    // 13. Remove rule #N
    {
        name: 'remove_rule',
        match: (msgLower) => /(?:remove|delete|clear) rule[:\s#]*(\d+)/.exec(msgLower),
        handle: (agent, _username, _raw, m) => {
            const ruleId = parseInt(m[1], 10);
            const removed = agent?.self_prompter?.removeRule?.(ruleId);
            return {
                name: 'remove_rule',
                reply: removed ? `Rule #${ruleId} removed.` : `No rule found with ID #${ruleId}`,
            };
        },
    },

    // 14. Urgent compound player commands: stop/endGoal, follow/come here, give me [item]
    {
        name: 'urgent_compound',
        match: (msgLower) => {
            const hasStop = /\b(stop|halt|stay|wait)\b/.test(msgLower);
            const hasFollow = /\b(follow me|come here|come with me|follow)\b/.test(msgLower);
            const hasGive = /(?:give me|hand over|pass me|drop me|toss me)\s+/.test(msgLower);
            return hasStop || hasFollow || hasGive;
        },
        handle: (_agent, username, _raw, _m, msgLower) => {
            const cmds = [];
            const replies = [];

            if (msgLower.includes('stop') && (msgLower.includes('goal') || msgLower.includes('everything') || msgLower.includes('what you') || msgLower.includes('doing'))) {
                cmds.push('!endGoal');
                replies.push('Alright, stopping my goal!');
            } else if (/\b(stop|halt|stay|wait)\b/.test(msgLower)) {
                cmds.push('!stop');
                replies.push('Stopping!');
            }

            if (/\b(follow me|come here|come with me|follow)\b/.test(msgLower)) {
                cmds.push(`!followPlayer("${username}", 3)`);
                replies.push("Sure, I'll follow you!");
            }

            const give = parseGiveRequest(msgLower, username);
            if (give) {
                cmds.push(give.cmd);
                replies.push(`Here, let me give you ${give.qty} ${give.item.replace(/_/g, ' ')}!`);
            }

            if (cmds.length === 0) return null;
            return {
                name: 'urgent_compound',
                reply: replies.join(' '),
                commands: cmds,
                stopSelfPrompter: true,
            };
        },
    },
]);

/**
 * Evaluate a player message against `INTENT_HANDLERS`.
 * Returns `{ matched: false }` when no deterministic intent applies (fall through to LLM),
 * `{ matched: true, ignored: true }` for system noise, or `{ matched: true, intent }` on hit.
 */
export function matchPlayerIntent(agent, username, message) {
    if (isSystemNoise(username, message)) {
        return { matched: true, ignored: true, reason: 'system_noise' };
    }
    const raw = String(message || '').trim();
    const msgLower = raw.toLowerCase();

    for (const handler of INTENT_HANDLERS) {
        const m = handler.match(msgLower, raw);
        if (!m) continue;
        const intent = handler.handle(agent, username, raw, m, msgLower);
        if (intent) {
            return { matched: true, ignored: false, intent };
        }
    }

    return { matched: false, ignored: false, intent: null };
}
