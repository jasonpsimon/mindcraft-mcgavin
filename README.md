<h1 align="center">mindcraft-mcgavin</h1>

<p align="center"><b>A heavily modified <a href="https://github.com/mindcraft-bots/mindcraft">Mindcraft</a> fork engineered to lean on deterministic code first and LLMs second — fast, engine-agnostic, and built to run smoothly on small local models and modest hardware.</b></p>

<p align="center">
  Designed to run on everyday hardware (like a 16GB M1 Mac Mini) with <b>any</b> inference backend — <code>llama.cpp</code> (<code>llama-server</code>), <code>mlx_lm.server</code>, Ollama, vLLM, SGLang, LM Studio, or cloud APIs. Combines zero-LLM deterministic tech-tree execution, Baritone-inspired mining safety, AltoClef-style survival &amp; container memory, instant kid-friendly chat routing, and KV-cache-friendly prompt assembly.
</p>

<p align="center">
  <a href="https://github.com/jasonpsimon/mindcraft-mcgavin/releases/latest"><b>Download Desktop App</b></a> · <a href="./WHITEBOARD.md"><b>Project Whiteboard</b></a> · <a href="./docs/DESKTOP_ROADMAP.md"><b>Desktop Roadmap</b></a> · <a href="./DESIGN_PHILOSOPHY.md"><b>Design Philosophy</b></a> · <a href="./CODE_RULES.md"><b>Code Rules</b></a>
</p>

---

## What Is This?

**mindcraft-mcgavin** started as a fork of [mindcraft](https://github.com/mindcraft-bots/mindcraft) and has evolved into a code-first autonomous Minecraft companion. Where upstream Mindcraft relies heavily on large cloud LLMs (32K+ context) to reason through every mechanical step, **mindcraft-mcgavin** offloads deterministic Minecraft logic (tool progression, crafting/smelting trees, container lookup, mining safety, survival reflexes, and common player queries) into fast, tested JavaScript — reserving the LLM for social conversation, creativity, and genuinely open-ended goals.

It is completely **engine-agnostic**: use `llama.cpp`, MLX, Ollama, vLLM, LM Studio, or cloud providers interchangeably via a unified OpenAI-compatible adapter.

---

## Key Differences from Upstream

| Area | Upstream Mindcraft | mindcraft-mcgavin |
|---|---|---|
| **LLM Backend** | Cloud APIs or per-vendor adapters | **Engine-agnostic** (`OpenAICompatible` for `llama.cpp`, MLX, Ollama `/v1`, vLLM, SGLang, LM Studio, plus cloud APIs) |
| **Context & Caching** | Template-based (`$STATS`), repeated history | Token-budgeted `ContextBuilder` with **static KV-cacheable prefix**, single-send turns, and **1 shared query embedding/turn** |
| **Tech-Tree Progression** | Multi-turn LLM guessing | **Zero-LLM deterministic `obtainItem`** waterfall (`inventory → ground drops → chests → craft/smelt/mine/hunt`) wired into `ModeProfile` `SEED_LADDER` |
| **Chat & Family UX** | Every chat message waits on LLM | Table-driven **`intent_router.js`**: instant (<50ms) zero-LLM family queries, system-noise filter, and **parallel "Act Now, Chat Warmly"** |
| **Self-Prompting** | Free-text commands prone to hallucinations | Capability-gated **engine-agnostic `json_schema`** constrained decoding + truncated-JSON recovery + **`ReplanGovernor`** anti-stall backoff |
| **Memory & Containers** | Basic conversation history | Multi-tier: episodic, long-term, procedural (`ConfidenceEngine`), seed, **persistent `ContainerMemory`**, and **POI + cubiomes-WASM Structure Oracle** |
| **Mining & Pathfinding** | Stock `mineflayer-pathfinder` defaults | **Baritone safety heuristics** (5-neighbor lava/gravel guard, 5-step lookahead, diagonal hazards), vein coalescing, Y-level branch mining, demand-driven **`BlockTracker`** |
| **Survival & Maintenance** | Reactive modes only | `PriorityArbiter` + cascading teardown, out-of-band **`emergencyStop`**, per-goal damage threshold, **HP-weighted food scorer**, zero-LLM **`hygiene_watchdog` / `auto_sleep` / `auto_maintenance`** |
| **Protected Zones** | None | Unified spawn (250-block), village auto-detection, and manual `player_structures.json` protection + `NATURAL_TERRAIN_CLEARABLE` build guard |
| **Inventory Mgmt** | Manual | 5-tier goal-aware auto-discard + AltoClef **`BehaviourStack`** scoped task protection + post-death **`InventoryFreshness`** gate |
| **Observability & UI** | Minimal console logs + single HTML page | Structured JSONL telemetry (`StateTicker`, `DamageStream`, `LLM`, `MemoryRecall`, `Skill`, `Path`, `BootSnapshot`) + **modern Vite + React + Tailwind Companion Control Center** & **Windows / macOS / Linux AppImage desktop app** |

---

## Core Systems

### Engine-Agnostic Inference & Constrained Self-Prompting
- **`OpenAICompatible` adapter (`src/models/openai_compatible.js`)** — first-class support for any `/v1/chat/completions` + `/v1/embeddings` server (`openai-compatible/`, `llamacpp/`, `llama-server/`, `mlx/`, `local-openai/`, plus `lmstudio/` and `vllm/` presets and automatic routing when a profile sets `url`).
- **Capability-gated `json_schema` self-prompting** — on unattended `Priority.SELF` ticks, constrains output to `{ "cmd": "<valid !command>", "args": [...] }` with a low token cap and truncated-JSON recovery parser. Automatically fails fast and falls back to unconstrained text on engines without grammar/JSON-schema support.
- **`GenerationLock`** — priority-aware mutex (`PLAYER` > `SELF` > `MEMORY`) preventing concurrent generations from saturating local inference servers.

### Deterministic Resource Planner (`obtainItem` + `BehaviourStack` + `ContainerMemory`)
- **5-stage `obtainItem` waterfall** — resolves `wood → stone → iron → shield → diamond` (and any vanilla recipe via `minecraft-data`) with **zero LLM calls**:
  1. Inventory check (all slots including armor & offhand)
  2. Nearby ground drop pickup
  3. Known **`ContainerMemory`** withdrawal (`bots/<name>/containers.json`, with lazy broken-chest eviction)
  4. Recursive prerequisite resolution (crafting table first, 2-pass shared-ingredient top-up, pickaxe tier progression, furnace + overshoot-minimizing fuel)
  5. Hardened craft / smelt / mine / hunt execution (Voyager exact shortfall feedback + timeout-safe placement confirmation + guaranteed furnace/chest window cleanup)
- **`BehaviourStack`** — AltoClef-style scoped protection frames ensure active crafting/smelting prerequisites are never discarded as junk mid-task.
- **Mode Profiles (`!botMode`)** — supports `survivor`, `assistant-server`, `assistant-user <name>`, and `auto` (flips to assistant on player chat/join and drops back to survivor after 30 minutes of inactivity). Structured `SEED_LADDER` items execute via `obtainItem` deterministically, escalating to the LLM only after 2 dead-ends or for free-form manual `!goal` requests.

### Kid-Friendly Instant Chat (`intent_router.js`)
- **System-noise filter** — drops `[Server]`/`[Console]`/join/leave/advancement/death broadcasts before they waste LLM cycles.
- **Zero-LLM instant family queries (<50ms):**
  - *"Where are you?"* → coordinates, dimension, and distance to player
  - *"What are you doing?"* → mode profile, active goal, and current action
  - *"How's your health?"* → HP and hunger readout
  - *"Do you have iron / food / wood?"* → live inventory count
  - *"Find a village / mansion / outpost / ancient city"* → client-side cubiomes-WASM **Structure Oracle** (`!findStructure`)
  - *"Remember that our base is at ..."* → persists directly to `long_term_memory`
- **Parallel "Act Now, Chat Warmly"** — compound help calls (*"Come help me!"*) dispatch `!goToPlayer` immediately while letting the LLM reply warmly in parallel.

### Anti-Stuck, Replan Governor & Freshness Gate
- **`ReplanGovernor`** — parameter-stripped action fingerprinting + 2-step oscillation detection, cycle-settled progress gating (never fooled by query-only commands), graduated `[5s, 10s, 20s, 30s]` backoff, corrective replan hints, and per-tool concurrency caps.
- **`InventoryFreshness` gate** — marks inventory stale on `death`, `respawn`, and goal advances until server slot sync completes so `ModeProfile` never falsely advances on pre-death slots.
- **Dual-axis `unstuck` + `AdaptiveBlockBlacklist` + 2× target hysteresis** — pauses stuck timers while eating/drinking, requires real block-break progress (block turning to air), auto-unblacklists blocks when moving closer or upgrading pickaxes, and stops cross-ravine target oscillation.

### Baritone-Inspired Underground Safety & Mining
- **5-neighbor `avoidBreaking`** (`+Y, +X, -X, +Z, -Z`) — refuses to break blocks adjacent to lava/water pockets, ceiling sand/gravel/dripstone, or unsupported horizontal falling blocks; applied automatically across `createMovements` and `breakBlockAt`.
- **Diagonal corner hazards + 5-step path lookahead + `isSafeToCancel`** — aborts paths immediately if lava flows ahead, without canceling mid-air over drops.
- **Smart vein coalescing & Y-level branch mining** — mines stacked/adjacent ores together in one pass (downgrading gravel-topped blocks), navigates optimal ore Y-levels (`diamond -59`, `iron 16`, `ancient_debris 15`), and uses a demand-driven incremental **`BlockTracker`** instead of repeated wide chunk scans.
- **Build & mount safety** — `placeBlock` only auto-clears natural terrain (`NATURAL_TERRAIN_CLEARABLE`), never smashing player-placed chests/furnaces/walls; unexpected mounts auto-dismount to prevent `physicsTick` stalls.

### Clean Survival Preemption & Zero-LLM Maintenance
- **`PriorityArbiter` + cascading `onExit` teardown + out-of-band `emergencyStop`** — halts movement, digging, and queued actions immediately on heavy non-combat damage bursts (6 HP default; disabled for intentional combat goals).
- **HP-weighted food scorer** — 8× saturation weight when `health < 8` (prioritizing fast regen foods and saving golden apples for real emergencies).
- **Zero-LLM idle maintenance modes** — `hygiene_watchdog` (releases stuck sneak/windows/cursor items + auto-equips better armor), `auto_sleep` (safe `3×2×1` bed placement outside protected zones + dawn reclaim), and `auto_maintenance` (crafts sticks/torches and smelts ore/meat near furnaces).

### Multi-Tier Memory & KV-Cached Prompts
- **`ContextBuilder`** — static KV-cacheable system prompt prefix + dynamic turn message, single shared query embedding reused across episodic memory, long-term memory, and command filtering, plus compact `"underground"` biome override.
- **`ConfidenceEngine` + `ProceduralMemory`** — caches reliable command patterns (`≥ 0.78` Wilson lower bound) with queue-depth and volatile biome/time stripped from active goal keys.

---

## Architecture

```
Player Chat ──→ System Noise? ──yes──→ Drop (0 LLM)
                    │ no
                    ▼
           IntentRouter (table) ──instant──→ Answer / !findStructure / Remember (0 LLM)
                    │              └─parallel─→ Dispatch !goToPlayer + fall through to LLM
                    ▼
           ModeProfile (survivor) ──structured SEED_LADDER──→ obtainItem() (0 LLM)
                    │                                          (BehaviourStack + ContainerMemory)
                    ▼ (manual !goal / escalation / open chat)
           ConfidenceEngine ──HIGH (≥0.78)──→ Replay cached command (0 LLM)
                    │ miss
                    ▼
         ┌─── GenerationLock ───┐
         │ PLAYER > SELF > MEM  │
         └──────────┬───────────┘
                    ▼
       KV-Cached ContextBuilder ──→ Any OpenAI-Compatible / Cloud LLM ──→ Parse & Execute
         ▲   (1 shared embed)        (optional json_schema on SELF)            │
         │                                                                Stall / Fail?
   BlockTracker + ContainerMemory                                              ▼
   + POI / Structure Oracle                                     ReplanGovernor + AutoRecovery
```

---

## Setup

### Requirements
- Node.js v18, v20, or v22
- Minecraft Java Edition (tested up to v1.21.4+ / ViaBackwards)
- Any local or cloud LLM server:
  - [`llama.cpp` (`llama-server`)](https://github.com/ggml-org/llama.cpp)
  - [`mlx-lm` (`mlx_lm.server`)](https://github.com/ml-explore/mlx-lm)
  - [Ollama](https://ollama.com/)
  - [vLLM](https://github.com/vllm-project/vllm) / [SGLang](https://github.com/sgl-project/sglang)
  - [LM Studio](https://lmstudio.ai/)
  - Cloud APIs (OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, etc.)

### Desktop App (Windows `.exe`, macOS `.dmg`, Linux `.AppImage`)

Prefer a point-and-click app with zero JSON editing? **mindcraft-mcgavin** ships a cross-platform Electron desktop app featuring a 3-step Setup Wizard (local LLM auto-detection + Minecraft LAN world auto-discovery), OS Keychain API key storage, system tray background mode, and the shared Companion Control Center UI.

- **Prebuilt Releases ([Latest Release](https://github.com/jasonpsimon/mindcraft-mcgavin/releases/latest)):**
  - **Windows:** `...-win-x64-setup.exe` (installer) or `...-win-x64-portable.exe` (portable)
  - **macOS:** `...-mac-arm64.dmg` (Apple Silicon M1–M4) or `...-mac-x64.dmg` (Intel)
  - **Linux:** `...-linux-x86_64.AppImage` (`chmod +x` and run)
  - *(Unsigned builds: on first run, Windows SmartScreen → **More info → Run anyway**; macOS Gatekeeper → **Right-click → Open** or allow in Privacy & Security.)*
- **Run or Build Locally from Source:**
```bash
npm install --omit=optional
npm run ui:install && npm run ui:build
npm run desktop:install
npm run desktop:start         # launch Electron desktop app locally

# Package native installers into dist/
npm run desktop:build:linux   # Linux .AppImage
npm run desktop:build:win     # Windows NSIS installer + portable .exe
npm run desktop:build:mac     # macOS .dmg (arm64 + x64)
```

### Quick Start (CLI / Headless Server)

```bash
git clone https://github.com/jasonpsimon/mindcraft-mcgavin.git
cd mindcraft-mcgavin
npm install
npm test   # runs the Vitest suite
```

Configure your bot profile (e.g., `McGavin.json`) using **any** engine:

**Example 1 — Engine-agnostic local server (`llama-server`, `mlx_lm.server`, Ollama `/v1`, vLLM, etc.):**
```json
{
    "name": "McGavin",
    "mode_profile": "auto",
    "model": {
        "api": "openai-compatible",
        "url": "http://localhost:8080/v1",
        "model": "qwen2.5-7b-instruct"
    },
    "embedding": {
        "api": "openai-compatible",
        "url": "http://localhost:8080/v1",
        "model": "nomic-embed-text"
    }
}
```
*(Shorthand prefixes also work: `"llamacpp/your-model"`, `"mlx/your-model"`, `"ollama/your-model"`, `"lmstudio/your-model"`, `"vllm/your-model"`, `"openai/gpt-5.4-mini"`, `"anthropic/claude-sonnet-4-6"`, `"google/gemini-flash-latest"`.)*

Update `settings.js` with your Minecraft server host/port and profile path, then start the bot from any directory:
```bash
node main.js
```

### In-Game Commands

Direct commands execute immediately without waiting on the LLM:
```
!obtainItem("iron_pickaxe", 1)
!botMode("auto")
!findStructure("village")
!goal("Build a cozy cottage by the river")
!addGoal("Craft diamond armor")
!addRule("Collect any visible diamond ore")
!viewGoals
!viewRules
!stop
```

Natural language & instant family queries:
```
Where are you?
What are you doing?
How's your health?
Do you have iron ingots?
Find a village
Remember that our main base is at 420 64 -180
Come help me!
Stop your goal and follow me
Give me 4 cooked beef
```

---

## Project Structure

```
src/
├── agent/
│   ├── agent.js                    # Core agent lifecycle, events, command dispatch
│   ├── intent_router.js            # Table-driven zero-LLM family queries, noise filter & parallel chat
│   ├── mode_profile.js             # survivor / assistant-server / assistant-user / auto + SEED_LADDER
│   ├── self_prompter.js            # Goal queue, persistent rules, ReplanGovernor-gated loop
│   ├── replan_governor.js          # Cycle-settled progress gate & graduated [5s..30s] backoff
│   ├── inventory_freshness.js      # Post-death/respawn inventory sync gate
│   ├── container_memory.js         # Persistent chest/barrel/shulker/ender-chest tracker
│   ├── block_tracker.js            # Ref-counted, event-driven spatial block cache
│   ├── auto_recovery.js            # GOAP-inspired prerequisite recovery engine
│   ├── generation_lock.js          # Priority-aware LLM mutex (PLAYER > SELF > MEMORY)
│   ├── modes.js                    # Reactive survival reflexes + zero-LLM maintenance modes
│   ├── planner/
│   │   ├── item_catalogue.js       # Declarative item aliases, groups, mine/smelt/craft tables
│   │   ├── obtain_item.js          # 5-stage deterministic recursive item acquisition engine
│   │   ├── behaviour_stack.js      # Scoped task material protection frames
│   │   ├── adaptive_blacklist.js   # Distance/pickaxe-aware blacklist + 2× target hysteresis
│   │   └── mining_helpers.js       # Vein coalescing & Y-level branch-mining planner
│   ├── navigation/
│   │   └── baritone_safety.js      # 5-neighbor avoidBreaking, diagonal hazards, lookahead, standing costs
│   ├── survival/
│   │   ├── priority_arbiter.js     # Preemptible behavior arbiter, cascading teardown & emergencyStop
│   │   ├── food_scorer.js          # HP-weighted food utility scorer (8× saturation at HP < 8)
│   │   └── maintenance.js          # Hygiene watchdog, safe auto-sleep, zero-LLM auto-craft/smelt
│   ├── commands/                   # Command registry, actions, queries
│   └── library/
│       ├── full_state.js           # Rich dashboard status & underground biome override
│       ├── world.js                # BlockTracker-accelerated world queries
│       └── skills/                 # Modularized skills (blocks, combat, crafting, exploration, inventory, movement, social, zones)
├── memory/
│   ├── context_builder.js          # Static KV-cached prefix & token-budgeted prompt assembly
│   ├── compact_observations.js     # Compact voxels, nearest entities, inventory diffs
│   ├── confidence_engine.js        # Procedural bypass engine (0.78 Wilson lower bound)
│   ├── episodic_memory.js          # Vector episodic memory (Vectra)
│   ├── long_term_memory.js         # Persistent facts & places (Vectra)
│   └── procedural_memory.js        # Normalized command pattern tracking
├── models/
│   ├── openai_compatible.js        # Engine-agnostic OpenAI-compatible adapter + structured output fallback
│   ├── structured_command.js       # json_schema command builder & truncated-JSON recovery parser
│   ├── prompter.js                 # Prompt orchestration, shared embeddings & model routing
│   └── _model_map.js               # Dynamic provider discovery + engine-agnostic aliases
├── oracle/                         # Client-side cubiomes-WASM structure oracle + level.dat seed discovery
├── observability/                  # Structured JSONL telemetry streams (StateTicker, Damage, LLM, Recall, Skill, Path)
└── mindcraft/                      # MindServer web dashboard & REST control plane
desktop/                            # Electron desktop shell, OS keychain secret store & tray
ui/                                 # Shared Vite + React + Tailwind Companion Control Center UI
tests/                              # Vitest suites covering planner, safety, models, skills, API & desktop shell
```

---

## Why I Forked This Project

If you made it this far, I owe you an explanation. This project was forked for a very personal reason: my children.

My daughter has always loved playing Minecraft and often wanted to play with me. But like many parents, I couldn't always be there. Sometimes I had to travel for work, and other times there were responsibilities at home that needed my attention. That being said, no one really wants to play alone. They want someone to share the experience with. To interact with.

Forking this project gave me a way to create that interaction, even when I couldn't be physically present. It allowed me to build something that could keep her company in the game world and make Minecraft feel more alive and social.

There was another important motivation as well. My youngest child, my son, has been working to improve his reading comprehension in school. Because interacting with the bot involves reading and responding to text, I saw an opportunity to turn playtime into gentle, natural practice. Instead of worksheets or drills, he can learn through conversation and exploration in a game he already enjoys.

And finally, this project simply makes Minecraft more fun for our whole family. It turns the game into a shared experience, encourages creativity, and creates moments of connection, even when life gets busy.

This fork exists because technology can be more than code. It can be a way to show up for the people you love.

If you like what I have done and it has benefit you in some way, any way, please feel free, not obligated, to send me a tip at https://ko-fi.com/jpsimon

## Credits

Forked from [mindcraft](https://github.com/mindcraft-bots/mindcraft) by [@kolbytn](https://github.com/kolbytn), [@MaxRobinsonTheGreat](https://github.com/MaxRobinsonTheGreat), and the Mindcraft team.

Architectural ideas for deterministic resource planning, underground safety, container memory, anti-stuck recovery, and survival preemption were inspired by open-source Minecraft bots including AltoClef, Baritone, Voyager, Odyssey, MemorySmith, and `mineflayer-statemachine`.

## License

Same as upstream Mindcraft.
