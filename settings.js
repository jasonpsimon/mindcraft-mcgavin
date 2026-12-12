const settings = {
    "minecraft_version": "1.21.4", // or specific version like "1.21.6"
    "host": "localhost", // or "127.0.0.1", "your.ip.address.here"
    "port": 55916, // set to -1 to automatically scan for open ports
    "auth": "offline", // "offline" or "microsoft"

    // the mindserver manages all agents and hosts the UI
    "mindserver_port": 8080,
    "auto_open_ui": false, // opens UI in browser on startup
    
    "base_profile": "survival", // survival, assistant, creative, or god_mode
    "profiles": [
        "./andy.json",
        // "./ThatCoolGuyDude.json",
        // "./profiles/gpt.json",
        // "./profiles/claude.json",
        // "./profiles/gemini.json",
        // "./profiles/llama.json",
        // "./profiles/qwen.json",
        // "./profiles/grok.json",
        // "./profiles/mistral.json",
        // "./profiles/deepseek.json",
        // "./profiles/mercury.json",
        // "./profiles/andy-4.json", // Supports up to 75 messages!

        // using more than 1 profile requires you to /msg each bot indivually
        // individual profiles override values from the base profile
    ],

    "load_memory": true, // load memory from previous session
    "init_message": "Respond with hello world and your name", // sends to all on spawn
    "only_chat_with": [], // users that the bots listen to and send general messages to. if empty it will chat publicly

    "speak": false,
    // allows all bots to speak through text-to-speech. 
    // specify speech model inside each profile with format: {provider}/{model}/{voice}.
    // if set to "system" it will use basic system text-to-speech. 
    // Works on windows and mac, but linux requires you to install the espeak package through your package manager eg: `apt install espeak` `pacman -S espeak`.

    "chat_ingame": true, // bot responses are shown in minecraft chat
    "language": "en", // translate to/from this language. Supports these language names: https://cloud.google.com/translate/docs/languages
    "render_bot_view": false, // show bot's view in browser at localhost:3000, 3001...

    "allow_insecure_coding": false, // allows newAction command and model can write/run code on your computer. enable at own risk
    "allow_vision": false, // allows vision model to interpret screenshots as inputs
    "blocked_actions" : ["!checkBlueprint", "!checkBlueprintLevel", "!getBlueprint", "!getBlueprintLevel"] , // commands to disable and remove from docs. Ex: ["!setMode"]
    "code_timeout_mins": -1, // minutes code is allowed to run. -1 for no timeout
    "relevant_docs_count": 5, // number of relevant code function docs to select for prompting. -1 for all

    "max_messages": 15, // max number of messages to keep in context
    "num_examples": 2, // number of examples to give to the model
    "max_commands": -1, // max number of commands that can be used in consecutive responses. -1 for no limit
    "show_command_syntax": "full", // "full", "shortened", or "none"
    "narrate_behavior": true, // chat simple automatic actions ('Picking up item!')
    "chat_bot_messages": true, // publicly chat messages to other bots

    "spawn_timeout": 30, // num seconds allowed for the bot to spawn before throwing error. Increase when spawning takes a while.
    "block_place_delay": 0, // delay between placing blocks (ms) if using newAction. helps avoid bot being kicked by anti-cheat mechanisms on servers.
  
    "log_all_prompts": false, // log ALL prompts to file

    // --- McGavin Optimizations ---
    "use_delta_state": true, // send compact state diffs instead of full dumps. saves tokens per cycle
    "use_filtered_commands": true, // embed-filter command docs to ~8 relevant instead of all 35+
    "relevant_commands_count": 8, // number of commands to select when use_filtered_commands is true

    // Confidence Engine: bypasses LLM for high-confidence repeated actions
    "confidence_engine": {
        "highThreshold": 0.78, // ≥ this (78% Wilson lower bound) → execute cached action directly, no LLM call
        "mediumThreshold": 0.5, // ≥ this → call LLM but provide cached action as hint
        "maxEntries": 1000, // max procedural memory entries before eviction
        "decayRate": 0.01, // confidence decay per hour unused
        "minSuccessesForBypass": 3 // require N successes before allowing LLM bypass
    },

    // Episodic Memory: vector-embedded event storage replacing lossy 500-char summary
    "episodic_memory": {
        "maxEpisodes": 200, // max stored episodes before eviction
        "retrieveCount": 3 // default number of memories to retrieve per query
    },

    // Long-Term Memory: persistent knowledge via Vectra (places, resources, strategies)
    "long_term_memory": {
        "maxEntries": 500, // max entries before eviction
        "duplicateThreshold": 0.92 // similarity threshold for dedup
    },

    // Event Pipeline: hybrid event-driven + polling architecture
    "polling_interval": 300, // base polling interval in ms (backwards compatible default)
    "adaptive_polling": true, // auto-adjust: faster when active, slower when idle
    "active_polling_interval": 300, // ms between updates during active gameplay
    "idle_polling_interval": 1000, // ms between updates when idle (saves CPU)

    // Model Routing (engine-agnostic: works with llama.cpp, MLX, Ollama, vLLM, LM Studio, cloud APIs)
    "use_fast_model": true, // route MEDIUM confidence responses to fast_model when available
    // To configure, add "fast_model" to your bot profile (e.g., andy.json):
    //   "fast_model": { "api": "openai-compatible", "url": "http://localhost:8080/v1", "model": "your-small-model" }
    //   or shorthand: "llamacpp/your-small-model", "mlx/your-small-model", "ollama/your-small-model"

    // Deterministic Survivor Execution (Phase 1 / #37):
    // Execute structured SEED_LADDER items via obtainItem() with zero LLM calls,
    // escalating to LLM self_prompter only after repeated dead-ends or for free-form manual !goal entries.
    "deterministic_survivor": true,

    // Engine-Agnostic Constrained Self-Prompting (Phase 5 / #41):
    // On unattended self-prompt ticks, passes standard OpenAI-compatible `json_schema`
    // response_format with automatic graceful fallback if the configured engine doesn't support it.
    "structured_self_prompting": true,

    // Context Builder: token-budgeted prompt assembly (experimental)
    "use_context_builder": true, // set true to replace template-based prompts with ContextBuilder
    "context_builder": {
        "maxTokens": 7500, // total token budget for the prompt
        "charsPerToken": 4, // character-to-token ratio estimate
        "responseReserve": 592 // tokens reserved for LLM response
    },

    // State Ticker (BT-1): structured bot-state pulse for observability.
    // Emits one JSON record per tick on [StateTicker] log line + JSONL file.
    // Purely additive and read-only — see src/observability/state_ticker.js.
    "state_ticker": {
        "enabled": true,             // master on/off switch
        "interval_ms": 1000,         // emit cadence; <= 0 disables
        "log_to_console": true,      // emit [StateTicker] {...} log lines
        "log_to_file": true,         // append JSONL to data/state-stream.jsonl
        "file_path": "data/state-stream.jsonl"
    },

}

export default settings;
