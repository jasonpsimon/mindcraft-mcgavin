# Desktop App & Shared Modern UI Roadmap

Cross-platform desktop packaging plan for **mindcraft-mcgavin** targeting **Windows (`.exe`)**, **macOS (`.dmg` arm64/x64)**, and **Linux (`.AppImage`)** so non-technical and family users can run a companion bot without installing Node.js, editing JSON files, or using a terminal.

---

## Key Product & Architecture Decisions

1. **Local-First Execution:** The desktop app launches `MindServer` and Mineflayer agent worker processes locally on the user's PC. *(Connecting to a remote headless `MindServer` is a planned follow-up once local mode is stable.)*
2. **Bring-Your-Own-Engine (Engine-Agnostic):** No bundled model weights or vendor lock-in. The app auto-detects running local OpenAI-compatible servers (`Ollama :11434`, `LM Studio :1234`, `llama-server :8080`, `vLLM :8000`) and supports cloud API keys stored securely in the OS keychain.
3. **Single Shared Modern UI (`ui/` → `src/mindcraft/public/`):** A modular **Vite + React + Tailwind CSS** single-page app compiled into static assets served by `MindServer`. Both headless browser users (`http://localhost:8080`) and the Electron desktop shell use the exact same UI, with zero frontend build step required at runtime.
4. **Electron + `electron-builder`:** Electron bundles Node.js natively so Mineflayer, Express, Socket.IO, and `agent_process` workers run without maintaining an external Node sidecar across three operating systems.
5. **Headless CLI Remains First-Class:** `node main.js` continues to work unchanged for Linux servers, `tmux`, and developer workflows.

```text
┌─────────────────────────────────────────────────────────────┐
│  Desktop Shell (Electron — desktop/)                        │
│  • Native window + System Tray (minimize-to-tray)           │
│  • OS Keychain (electron.safeStorage) for cloud API keys    │
│  • Sets MINDCRAFT_DATA_DIR = OS userData folder             │
│  • Single-instance lock + graceful shutdown on Quit         │
├─────────────────────────────────────────────────────────────┤
│  Shared Modern Web UI (ui/ → builds to src/mindcraft/public)│
│  • Served by MindServer for BOTH desktop & browser users    │
│  • 3-step onboarding wizard + Companion Dashboard           │
│  • Future remote mode = point this UI at another host       │
├─────────────────────────────────────────────────────────────┤
│  Core Engine (src/ — unchanged CLI compatibility)           │
│  • MindServer (Express + Socket.IO + REST config APIs)      │
│  • Local LLM prober + Minecraft LAN UDP auto-discovery      │
│  • AgentProcess workers (Mineflayer + Phases 0–5 runtime)   │
└─────────────────────────────────────────────────────────────┘
```

---

## Phased Delivery Plan

### Phase D0 — Runtime & Packaging Prep (`#43`, Stage 1)
Prepare the Node runtime to operate cleanly inside read-only application bundles (Linux `.AppImage` SquashFS, macOS `.app`, Windows Program Files) without breaking CLI usage.

- **Central Writable Data Resolver (`src/utils/paths.js`):**
  - `getDataDir()` returns `process.env.MINDCRAFT_DATA_DIR` when set (with automatic directory creation on write), or `process.cwd()` in CLI/dev mode.
  - Helpers: `resolveDataPath(...)`, `resolveBotDir(agentName, ...)`, `resolveTelemetryPath(filename)`.
  - Migrate all mutable read/write sites: `history.js`, `container_memory.js`, `poi_memory.js`, `mode_profile.js`, `coder.js`, `vision_interpreter.js`, `episodic_memory.js`, `long_term_memory.js`, `procedural_memory.js`, `prompter.js`, `keys.js`, `zones.js` (`player_structures.json`), `tasks.js`, `structure_oracle.js`, and all `src/observability/*` JSONL/snapshot sinks.
- **Optional Native C++ Vision Dependencies:**
  - Move `canvas` and `node-canvas-webgl` in `package.json` from `dependencies` to `optionalDependencies`.
  - Lazy-load `camera.js` (`node-canvas-webgl` / `prismarine-viewer` headless renderer) inside `VisionInterpreter` only when `allow_vision` is enabled, degrading cleanly with a clear log line if native addons aren't installed.
- **Graceful Shutdown & Flush Hooks:**
  - Add `Mindcraft.shutdownAll({ timeoutMs })` returning a Promise that stops all agent processes, awaits clean exits (with timeout fallback), and closes `MindServer` HTTP/Socket.IO handles.
  - Wire `SIGINT`/`SIGTERM` handlers in `src/process/init_agent.js` so agent workers flush `history`, `container_memory`, and `mode_profile` and stop `state_ticker` before exiting.
  - Ensure `AgentProcess` forwards `MINDCRAFT_DATA_DIR` and `ELECTRON_RUN_AS_NODE=1` (when spawned from Electron) so packaged desktop workers always execute as Node scripts.

### Phase D1 — MindServer Control & Discovery APIs (`#43`, Stage 2)
Upgrade `MindServer` into a complete local backend for the shared UI:
- **Local LLM Engine Prober:** `GET /api/llm/probe` scans common local OpenAI-compatible ports (`Ollama :11434`, `LM Studio :1234`, `llama-server :8080`, `vLLM :8000`), queries `/v1/models`, and `POST /api/llm/test` validates chat + `json_schema` support.
- **Minecraft LAN Auto-Discovery:** `GET /api/mc/lan` listens on Minecraft's UDP multicast `224.0.2.60:4445` so local *"Open to LAN"* worlds appear automatically.
- **Config & State REST APIs:** CRUD for profiles, settings, `player_structures.json` protected zones, persistent `!addRule` rules, `survivorQueue`, plus read views for `ContainerMemory` and `#7f` Structure Oracle POIs.
- **Live Telemetry & Log Channel:** Socket.IO event stream for vitals, Survivor ladder progress, and filterable structured logs (`[Skill]`, `[LLM]`, `[ModeProfile]`, `[Damage]`).

### Phase D2 — Shared Modern Web UI (`#43`, Stage 3)
Build the Vite + React + Tailwind frontend in `ui/` compiling to `src/mindcraft/public/`:
- **First-Run 3-Step Onboarding Wizard:** Connect AI Engine → Connect Minecraft Server/LAN → Create Companion Profile.
- **Companion Dashboard:**
  - Sidebar with live status pills (`Acting` / `Chatting` / `Thinking` / `Idle` / `Offline`), Start / Stop / Emergency Stop, and `Auto / Survivor / Assistant` mode switcher.
  - Vitals bar + visual **Survivor Ladder progress tracker** (`Wood → Stone → Iron → Diamond → Netherite`).
  - Interactive chat + family quick-action pills (`Come Help Me`, `Where Are You?`, `Find Village`, `Pause`, `Set Goal`).
  - Visual Inventory & Armor grid (using `/assets/item/:agent/:name.png`), **Known Chests**, **Structures/POIs**, **Protected Zones Editor**, **Rules & Memory**, and **Live Telemetry**.

### Phase D3 — Electron Desktop Shell (`#43`, Stage 4)
Wrap the local runtime in a lightweight Electron shell (`desktop/`):
- Launches `MindServer` on `127.0.0.1` (ephemeral or configurable port) with `MINDCRAFT_DATA_DIR = app.getPath('userData')`.
- **OS Keychain Secret Store:** Encrypts cloud API keys via `electron.safeStorage` and passes them to the local runtime in-memory (no plaintext `keys.json` required).
- **System Tray:** Minimize-to-tray on window close, with *Open Dashboard*, *Pause All*, *Emergency Stop*, and *Quit* actions.
- Single-instance lock and OS-browser delegation for external links (e.g., Microsoft account sign-in).

### Phase D4 — Cross-Platform Packaging & Release Automation (`#43`, Stage 5)
- `electron-builder` configuration targeting:
  - **Windows:** NSIS installer (`.exe`) + portable `.exe`
  - **macOS:** `.dmg` (`arm64` + `x64`)
  - **Linux:** `.AppImage` (`x86_64`)
- GitHub Actions workflow (`.github/workflows/release-desktop.yml`) building all three OS artifacts automatically on `v*` tags and uploading them to GitHub Releases.

---

## Deferred Follow-Ups
- **Remote Client Mode:** Point the desktop UI at a headless `MindServer` running on a LAN/home server (with bearer-token auth).
- **Code Signing & Auto-Updates:** Apple notarization + Windows Authenticode signing via GitHub Secrets when ready for public distribution.
