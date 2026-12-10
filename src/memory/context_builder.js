/**
 * Context Builder — Token-budgeted, KV-cache-friendly prompt assembly.
 *
 * Replaces the "dump everything" approach in prompter.replaceStrings() with
 * an intelligent prompt assembler that fits content into a token budget while
 * keeping the system message strictly static across turns so local inference
 * servers (LM Studio / llama.cpp / MLX) can reuse the KV-cache prefix.
 *
 * Layout:
 *   - `systemPrompt` (STATIC prefix): Bot identity + rules + response guidelines.
 *   - `messages` (conversation + trailing `dynamicContext`):
 *       Earlier conversation turns stay untouched in prefix order (preserving
 *       KV-cache hits across turns), with per-turn dynamic state (goal, action,
 *       delta state, nearby blocks, POIs, filtered command docs, retrieved
 *       memories, examples) injected right before the final user/self-prompt
 *       turn. Conversation turns are NEVER duplicated inside `systemPrompt`.
 *
 * Priority order (highest to lowest):
 *   1. Static bot identity + rules (always in `systemPrompt`)
 *   1b. Active goal + goal queue (in `dynamicContext`)
 *   2. Current action status
 *   3. Delta state (compact game state changes)
 *   3.5 Nearby notable blocks
 *   3.6 Known POIs
 *   4. Command docs (goal-filtered, fewer = better for small models)
 *   5. Recent conversation turns (filtered & budgeted — passed as `messages`, NOT duplicated)
 *   6. Episodic + long-term memories (replaces legacy 500-char summary)
 *   7. Few-shot examples (0 when self-prompting, 1-2 with players)
 *
 * Token estimation uses a simple chars/4 heuristic (good enough for
 * most models; LM Studio with Gemma averages ~3.5 chars/token).
 */

export class ContextBuilder {
    constructor(options = {}) {
        // Token budget (chars ≈ tokens * 4)
        this.maxTokens = options.maxTokens || 4096;
        this.charsPerToken = options.charsPerToken || 4;
        this.maxChars = this.maxTokens * this.charsPerToken;

        // Reserve space for the LLM response
        this.responseReserve = options.responseReserve || 512;
        this.availableChars = this.maxChars - (this.responseReserve * this.charsPerToken);

        // Minimum allocations (chars) for each section
        this.minConversation = options.minConversation || 800;  // ~200 tokens for recent turns
        this.minState = options.minState || 400;                // ~100 tokens for state
        this.minCommands = options.minCommands || 600;          // ~150 tokens for command docs

        // Stats
        this.lastBuild = null;
    }

    /**
     * Build a complete prompt context within the token budget.
     *
     * @param {object} params
     * @param {string} params.botName - Bot's name
     * @param {string} params.goal - Current self-prompt goal (or null)
     * @param {Array}  params.goalQueue - Queued follow-up goals
     * @param {string} params.action - Current action label
     * @param {string} params.deltaState - Output from DeltaStateTracker
     * @param {string} params.nearbyBlocks - Output from !nearbyBlocks
     * @param {string} params.poiContext - Output from getPoiContext
     * @param {Array}  params.turns - Recent conversation turns
     * @param {string} params.commandDocs - Filtered command docs string
     * @param {string} params.episodicMemory - Formatted episodic memories
     * @param {string} params.longTermMemory - Formatted long-term knowledge
     * @param {string} params.examples - Formatted few-shot examples
     * @param {boolean} params.isSelfPrompting - Whether the bot is in self-prompt mode
     * @param {object} params.profile - Bot profile JSON (for identity/rules)
     * @returns {object} { systemPrompt: string, dynamicContext: string, turns: Array, messages: Array, stats: object }
     */
    build(params) {
        const dynamicSections = [];
        let usedChars = 0;
        const isSP = params.isSelfPrompting || false;
        const stats = {
            totalBudget: this.availableChars,
            sections: {}
        };

        // --- PRIORITY 1: Static Identity + Rules (immutable across turns for KV cache) ---
        const systemPrompt = this._buildStaticIdentity(params.botName, params.profile);
        usedChars += systemPrompt.length;
        stats.sections.identity = systemPrompt.length;

        // --- PRIORITY 1b: Active Goal + Goal Queue (dynamic per session/goal) ---
        const goalBlock = this._buildGoalBlock(params.goal, params.goalQueue);
        if (goalBlock.length > 0) {
            dynamicSections.push(goalBlock);
            usedChars += goalBlock.length;
            stats.sections.goal = goalBlock.length;
        }

        // --- PRIORITY 2: Current action (small, always included) ---
        if (params.action && params.action !== 'Idle') {
            const actionStr = `Current action: ${params.action}\n`;
            dynamicSections.push(actionStr);
            usedChars += actionStr.length;
            stats.sections.action = actionStr.length;
        }

        // --- PRIORITY 3: Delta state (compact, high value) ---
        const stateStr = params.deltaState || '';
        if (stateStr.length > 0) {
            const stateBudget = Math.max(this.minState, stateStr.length);
            const trimmedState = stateStr.substring(0, stateBudget);
            dynamicSections.push(trimmedState + '\n');
            usedChars += trimmedState.length + 1;
            stats.sections.state = trimmedState.length + 1;
        }

        // --- PRIORITY 3.5: Nearby notable blocks (high value for mining decisions) ---
        const nearbyStr = params.nearbyBlocks || '';
        if (nearbyStr.length > 0) {
            dynamicSections.push(nearbyStr + '\n');
            usedChars += nearbyStr.length + 1;
            stats.sections.nearbyBlocks = nearbyStr.length + 1;
        }

        // --- PRIORITY 3.6: Known POIs (BT-31 — auto-captured world features) ---
        const poiStr = params.poiContext || '';
        if (poiStr.length > 0) {
            dynamicSections.push(poiStr + '\n');
            usedChars += poiStr.length + 1;
            stats.sections.poiContext = poiStr.length + 1;
        }

        // --- PRIORITY 4: Command docs (goal-filtered, high value) ---
        const cmdBudget = Math.min(
            this.minCommands + Math.floor((this.availableChars - usedChars) * 0.25),
            this.availableChars - usedChars - this.minConversation
        );
        if (params.commandDocs && cmdBudget > 200) {
            const cmdStr = this._trimToFit(params.commandDocs, cmdBudget);
            // T1: commands truncated when _trimToFit shrunk the input
            if (cmdStr.length < params.commandDocs.length) {
                console.log(`[ContextBuilder] truncated=commands ${params.commandDocs.length}→${cmdStr.length} chars (budget)`);
            }
            dynamicSections.push(cmdStr + '\n');
            usedChars += cmdStr.length + 1;
            stats.sections.commands = cmdStr.length + 1;
        } else if (params.commandDocs) {
            // D1: commands requested but budget too small to include
            console.log(`[ContextBuilder] dropped=commands (budget=${cmdBudget})`);
        }

        // --- PRIORITY 5: Conversation turns (budgeted & sent ONCE in messages, never duplicated in systemPrompt) ---
        const remaining = this.availableChars - usedChars;
        const convoBudget = Math.max(this.minConversation, Math.floor(remaining * 0.45));
        const { turns: selectedTurns, chars: convoChars } = this._selectTurns(params.turns, convoBudget, isSP);
        if (convoChars > 0) {
            usedChars += convoChars;
            stats.sections.conversation = convoChars;
        }

        // --- PRIORITY 6: Episodic + long-term memory (replaces legacy summary) ---
        const memBudget = Math.min(
            Math.floor((this.availableChars - usedChars) * 0.6),
            this.availableChars - usedChars
        );
        if (memBudget > 100) {
            let memParts = [];
            if (params.episodicMemory) memParts.push(params.episodicMemory);
            if (params.longTermMemory) memParts.push(params.longTermMemory);
            // NOTE: legacy memory intentionally excluded — episodic replaces it

            let memStr = memParts.join('\n');
            if (memStr.length > 0) {
                const memOrig = memStr.length;
                memStr = this._trimToFit(memStr, memBudget);
                // T3: memory truncated when _trimToFit shrunk the input
                if (memStr.length < memOrig) {
                    console.log(`[ContextBuilder] truncated=memory ${memOrig}→${memStr.length} chars (budget)`);
                }
                dynamicSections.push(memStr + '\n');
                usedChars += memStr.length + 1;
                stats.sections.memory = memStr.length + 1;
            }
        } else if (params.episodicMemory || params.longTermMemory) {
            // D2: memory requested but budget too small to include
            console.log(`[ContextBuilder] dropped=memory (budget=${memBudget})`);
        }

        // --- PRIORITY 7: Examples (skip during self-prompting, use 1-2 with players) ---
        // When self-prompting, episodic memories serve as better "examples" than static ones.
        // Only include examples when talking to a player and episodic memory is thin.
        const hasEpisodicContext = (params.episodicMemory || '').length > 50;
        const includeExamples = !isSP && (!hasEpisodicContext || !params.episodicMemory);

        if (includeExamples && params.examples) {
            const exBudget = this.availableChars - usedChars;
            if (exBudget > 200) {
                const exStr = this._trimToFit(params.examples, exBudget);
                // T4: examples truncated when _trimToFit shrunk the input
                if (exStr.length < params.examples.length) {
                    console.log(`[ContextBuilder] truncated=examples ${params.examples.length}→${exStr.length} chars (budget)`);
                }
                dynamicSections.push(exStr);
                usedChars += exStr.length;
                stats.sections.examples = exStr.length;
            } else {
                // D3: examples requested but budget too small to include
                console.log(`[ContextBuilder] dropped=examples (budget=${exBudget})`);
            }
        }

        // Assemble trailing dynamic context and splice right before the final turn
        // so prior turns stay prefix-stable for KV caching while the model still sees
        // fresh world state right next to the message it is responding to.
        const dynamicContext = dynamicSections.join('\n').trim();
        const messages = this._assembleMessages(selectedTurns, dynamicContext);

        stats.usedChars = usedChars;
        stats.usedTokens = Math.ceil(usedChars / this.charsPerToken);
        stats.remainingTokens = Math.ceil((this.availableChars - usedChars) / this.charsPerToken);
        stats.selfPrompting = isSP;

        this.lastBuild = stats;

        return {
            systemPrompt,
            dynamicContext,
            turns: selectedTurns,
            messages,
            stats
        };
    }

    /**
     * Build the static, turn-invariant identity/rules block for the system message.
     * Kept free of per-turn state so LM Studio / llama.cpp can cache its KV prefix.
     */
    _buildStaticIdentity(botName, profile) {
        let identity = `You are a Minecraft bot named ${botName}. Use commands to act.\n`;

        const rules = profile?.context_rules ||
            `RULES: Tool progression: wood→stone→iron→diamond pickaxe. Need pickaxe for stone/ore. Need crafting_table for tools (craft from 4 planks). Diamond ore only below y=16. Smelt raw_iron in furnace→iron_ingot before crafting. If inventory full: !autoDiscard(5). Use !getCraftingPlan to check requirements before crafting.`;
        identity += rules + '\n';

        identity += `Be brief. Use commands, don't describe actions. Respond only as ${botName}. Only use tab '\\t' when self-prompting and there's nothing to do.\n`;
        identity += `IMPORTANT: When a player talks to you, ALWAYS respond to them conversationally FIRST (in plain text), then optionally add a command after. Never ignore a player message. If they ask you to do something, acknowledge it before acting.\n`;

        return identity;
    }

    /**
     * Build the dynamic goal + goal-queue block placed inside dynamicContext.
     */
    _buildGoalBlock(goal, goalQueue = []) {
        let block = '';
        if (goal) {
            block += `GOAL: "${goal}"\n`;
        }
        if (goalQueue && goalQueue.length > 0) {
            block += `QUEUED GOALS (work on these in order after current goal):\n`;
            goalQueue.forEach((g, i) => { block += `  ${i + 1}. ${g}\n`; });
        }
        return block;
    }

    /**
     * Select and filter conversation turns to fit within `budget` characters.
     * Returns shallow-cloned `{ role, content }` objects so downstream formatters
     * (e.g., strictFormat) cannot mutate History's internal turn list.
     */
    _selectTurns(turns, budget, selfPrompting = false) {
        if (!turns || turns.length === 0) return { turns: [], chars: 0 };

        const selected = [];
        let totalLen = 0;
        // T2: track turns dropped due to budget pressure (distinct from turns skipped
        // by self-prompt filters below, which continue rather than break the loop)
        let budgetDroppedTurns = 0;

        for (let i = turns.length - 1; i >= 0; i--) {
            const turn = turns[i];
            let content = typeof turn.content === 'string' ? turn.content : String(turn.content ?? '');

            if (selfPrompting) {
                // Always keep the most recent turn (the active self-prompt trigger);
                // strip repeated older self-prompt reminders to save tokens.
                if (i < turns.length - 1 && turn.role === 'system' && content.includes('self-prompting with the goal')) {
                    continue;
                }

                // Strip older assistant turns that are just chatter (no command)
                if (turn.role === 'assistant' && !content.includes('!') && content !== '\\t') continue;

                // Compress system action output — strip "Action output:\n" prefix
                if (turn.role === 'system' && content.startsWith('Action output:\n')) {
                    content = content.replace('Action output:\n', '');
                }
            }

            // Account for role/prefix overhead (~10 chars) + content length
            const turnCost = content.length + 10;

            if (selected.length > 0 && totalLen + turnCost > budget) {
                budgetDroppedTurns = i + 1;
                break;
            }

            // Always include at least the latest turn (trimmed if oversized) so the model
            // always sees what it is responding to.
            if (selected.length === 0 && turnCost > budget && budget > 40) {
                content = this._trimToFit(content, budget - 10);
            }

            selected.unshift({ role: turn.role, content });
            totalLen += content.length + 10;
        }

        if (budgetDroppedTurns > 0) {
            console.log(`[ContextBuilder] truncated=conversation dropped=${budgetDroppedTurns} turns (budget)`);
        }

        return { turns: selected, chars: totalLen };
    }

    /**
     * Splice dynamic per-turn context into the message array right before the
     * final user/system message (or at the end if turns is empty / ends with assistant).
     */
    _assembleMessages(selectedTurns, dynamicContext) {
        if (!dynamicContext) {
            return selectedTurns.map(t => ({ role: t.role, content: t.content }));
        }
        const ctxMsg = { role: 'system', content: `[Current Context]\n${dynamicContext}` };
        if (selectedTurns.length === 0) {
            return [ctxMsg];
        }
        const last = selectedTurns[selectedTurns.length - 1];
        if (last.role === 'user' || last.role === 'system') {
            return [
                ...selectedTurns.slice(0, -1).map(t => ({ role: t.role, content: t.content })),
                ctxMsg,
                { role: last.role, content: last.content }
            ];
        }
        return [
            ...selectedTurns.map(t => ({ role: t.role, content: t.content })),
            ctxMsg
        ];
    }

    /**
     * Trim content to fit within a character budget, breaking at line boundaries.
     */
    _trimToFit(text, budget) {
        if (text.length <= budget) return text;

        // Try to break at a newline
        const trimmed = text.substring(0, budget);
        const lastNewline = trimmed.lastIndexOf('\n');
        if (lastNewline > budget * 0.5) {
            return trimmed.substring(0, lastNewline);
        }
        return trimmed;
    }

    /**
     * Get stats from the last build for monitoring.
     */
    getLastBuildStats() {
        return this.lastBuild;
    }
}
