import React, { useState } from 'react';
import {
  Heart,
  Drumstick,
  MapPin,
  OctagonAlert,
  Play,
  Square,
  Send,
  Eye,
  EyeOff,
  Compass,
  HelpCircle,
  PauseCircle,
  Flag,
} from 'lucide-react';
import { StatusBadge } from './StatusBadge.jsx';

const QUICK_ACTIONS = [
  { label: 'Come Help Me', msg: 'come help me!', icon: Compass },
  { label: 'Where Are You?', msg: 'where are you?', icon: MapPin },
  { label: 'Health Check', msg: "how's your health?", icon: Heart },
  { label: 'Find Village', msg: 'find a village', icon: HelpCircle },
  { label: 'Pause / Stay', msg: '!stay(-1)', icon: PauseCircle },
];

export function CompanionOverview({
  agent,
  state,
  chatLog,
  onSendMessage,
  onSetMode,
  onEmergencyStop,
  onStart,
  onStop,
  children,
}) {
  const [messageInput, setMessageInput] = useState('');
  const [goalInput, setGoalInput] = useState('');
  const [showViewer, setShowViewer] = useState(false);

  const inGame = Boolean(agent?.in_game);
  const gameplay = state?.gameplay;
  const action = state?.action;
  const mp = state?.modeProfile;

  const hp = gameplay?.health ?? 20;
  const food = gameplay?.hunger ?? 20;
  const pos = gameplay?.position;
  const survivorPct =
    mp && mp.survivorTotal > 0 ? Math.min(100, Math.round((mp.survivorHeadIndex / mp.survivorTotal) * 100)) : 0;

  const handleChatSubmit = (e) => {
    e.preventDefault();
    const text = messageInput.trim();
    if (!text) return;
    onSendMessage(agent.name, text);
    setMessageInput('');
  };

  const handleGoalSubmit = (e) => {
    e.preventDefault();
    const g = goalInput.trim();
    if (!g) return;
    onSendMessage(agent.name, `!goal("${g.replace(/"/g, "'")}")`);
    setGoalInput('');
  };

  return (
    <div className="space-y-5">
      {/* Top Hero Card: Vitals, Mode Switcher, Controls */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-bold text-white">{agent.name}</h1>
            <StatusBadge
              kind={!inGame ? 'offline' : action?.kind || 'idle'}
              label={!inGame ? 'Offline' : action?.current || 'Idle'}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Mode Profile Switcher */}
            {inGame && (
              <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-xs">
                {['auto', 'survivor', 'assistant-server'].map((m) => {
                  const active = mp?.configured === m;
                  const shortLabel = m === 'assistant-server' ? 'Assistant' : m[0].toUpperCase() + m.slice(1);
                  return (
                    <button
                      key={m}
                      onClick={() => onSetMode(agent.name, m)}
                      className={`px-2.5 py-1 rounded-md font-medium transition ${
                        active
                          ? 'bg-emerald-600/25 text-emerald-300'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {shortLabel}
                    </button>
                  );
                })}
              </div>
            )}

            {agent.viewerPort && inGame && (
              <button
                onClick={() => setShowViewer((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
              >
                {showViewer ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                3D View
              </button>
            )}

            {inGame ? (
              <>
                <button
                  onClick={() => onEmergencyStop(agent.name)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600/20 hover:bg-rose-600/35 text-rose-300 border border-rose-500/30 transition"
                >
                  <OctagonAlert className="w-3.5 h-3.5" />
                  Emergency Stop
                </button>
                <button
                  onClick={() => onStop(agent.name)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                >
                  <Square className="w-3.5 h-3.5" />
                  Disconnect
                </button>
              </>
            ) : (
              <button
                onClick={() => onStart(agent.name)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition"
              >
                <Play className="w-3.5 h-3.5" />
                Start Companion
              </button>
            )}
          </div>
        </div>

        {/* Vitals Row */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Health</span>
              <Heart className="w-3.5 h-3.5 text-rose-400" />
            </div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-lg font-bold text-white">{hp}</span>
              <span className="text-xs text-slate-500">/ 20</span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-rose-500 transition-all"
                style={{ width: `${Math.max(0, Math.min(100, (hp / 20) * 100))}%` }}
              />
            </div>
          </div>

          <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Hunger</span>
              <Drumstick className="w-3.5 h-3.5 text-amber-400" />
            </div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-lg font-bold text-white">{food}</span>
              <span className="text-xs text-slate-500">/ 20</span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-amber-500 transition-all"
                style={{ width: `${Math.max(0, Math.min(100, (food / 20) * 100))}%` }}
              />
            </div>
          </div>

          <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Location</span>
              <MapPin className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="mt-1 text-sm font-mono font-semibold text-white truncate">
              {pos ? `${Math.round(pos.x)}, ${Math.round(pos.y)}, ${Math.round(pos.z)}` : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400 truncate">
              {gameplay?.dimension || 'overworld'} • {gameplay?.biome || 'unknown'}
            </div>
          </div>

          <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Survivor Ladder</span>
              <span className="text-[11px] font-mono text-emerald-300">
                {mp ? `${mp.survivorHeadIndex}/${mp.survivorTotal}` : '—'}
              </span>
            </div>
            <div className="mt-1 text-xs font-medium text-white truncate">
              {mp?.survivorCurrentGoal || (mp ? `Runtime: ${mp.runtime}` : 'Not active')}
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div className="h-full bg-emerald-500 transition-all" style={{ width: `${survivorPct}%` }} />
            </div>
          </div>
        </div>

        {/* Optional 3D Prismarine Viewer */}
        {showViewer && agent.viewerPort && inGame && (
          <div className="rounded-xl overflow-hidden border border-slate-800 bg-black aspect-video max-h-80 w-full">
            <iframe
              title={`${agent.name} 3D View`}
              src={`http://localhost:${agent.viewerPort}`}
              className="w-full h-full border-0"
            />
          </div>
        )}
      </div>

      {/* Chat + Family Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Chat & Quick Commands</h2>
            <span className="text-[11px] text-slate-500">Zero-LLM queries respond in &lt;50ms</span>
          </div>

          {/* Quick Family Action Pills */}
          <div className="flex flex-wrap gap-1.5">
            {QUICK_ACTIONS.map((qa) => {
              const Icon = qa.icon;
              return (
                <button
                  key={qa.label}
                  disabled={!inGame}
                  onClick={() => onSendMessage(agent.name, qa.msg)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800/80 hover:bg-slate-700 text-slate-200 border border-slate-700/70 disabled:opacity-40 transition"
                >
                  <Icon className="w-3.5 h-3.5 text-emerald-400" />
                  {qa.label}
                </button>
              );
            })}
          </div>

          {/* Live Chat Output */}
          <div className="h-52 overflow-y-auto rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-2 text-xs">
            {chatLog.length === 0 ? (
              <div className="h-full flex items-center justify-center text-slate-500">
                {inGame
                  ? 'Send a message or click a quick action above to talk with your companion.'
                  : 'Start this companion to chat and issue commands.'}
              </div>
            ) : (
              chatLog.map((entry, idx) => (
                <div
                  key={idx}
                  className={`flex gap-2 ${entry.from === 'You' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-3 py-1.5 ${
                      entry.from === 'You'
                        ? 'bg-emerald-600/20 border border-emerald-500/30 text-emerald-100'
                        : 'bg-slate-800/90 border border-slate-700/70 text-slate-200'
                    }`}
                  >
                    <span className="font-semibold text-[10px] uppercase tracking-wide opacity-70 block">
                      {entry.from}
                    </span>
                    <span className="whitespace-pre-wrap break-words">{entry.message}</span>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Chat Input */}
          <form onSubmit={handleChatSubmit} className="flex gap-2">
            <input
              value={messageInput}
              onChange={(e) => setMessageInput(e.target.value)}
              disabled={!inGame}
              placeholder={inGame ? `Message ${agent.name} (or type !command)...` : 'Companion is offline'}
              className="flex-1 px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!inGame || !messageInput.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40 transition"
            >
              <Send className="w-4 h-4" />
              Send
            </button>
          </form>
        </div>

        {/* Set Goal Card */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col justify-between gap-4">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Flag className="w-4 h-4 text-emerald-400" />
              Push Goal
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              In Survivor mode, manual goals jump to the head of the queue and resume the automatic tier-up ladder once finished.
            </p>
            <form onSubmit={handleGoalSubmit} className="space-y-2 pt-1">
              <input
                value={goalInput}
                onChange={(e) => setGoalInput(e.target.value)}
                disabled={!inGame}
                placeholder="e.g. Gather 32 oak logs"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!inGame || !goalInput.trim()}
                className="w-full py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 disabled:opacity-40 transition"
              >
                Set Active Goal
              </button>
            </form>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3 text-xs space-y-1">
            <div className="text-slate-400">Nearby Players</div>
            <div className="text-slate-200 font-medium">
              {state?.nearby?.humanPlayers?.length > 0
                ? state.nearby.humanPlayers.join(', ')
                : 'None in render distance'}
            </div>
          </div>
        </div>
      </div>

      {/* Lower Detail Tabs (Inventory / Chests / POIs / Queue) */}
      {children}
    </div>
  );
}
