import React from 'react';
import {
  Bot,
  Plus,
  Shield,
  Activity,
  Settings,
  Play,
  Square,
  OctagonAlert,
  Sparkles,
} from 'lucide-react';
import { StatusBadge } from './StatusBadge.jsx';

export function CompanionSidebar({
  agents,
  agentStates,
  profiles,
  activeView,
  selectedAgent,
  onSelectAgent,
  onSelectView,
  onOpenWizard,
  onLaunchProfile,
  onStartAgent,
  onStopAgent,
  onEmergencyStopAll,
}) {
  const registeredNames = new Set(agents.map((a) => a.name));
  const unlaunchedProfiles = profiles.filter((p) => !registeredNames.has(p.name));

  return (
    <aside className="w-72 shrink-0 border-r border-slate-800 bg-slate-900/70 flex flex-col h-full">
      {/* Brand Header */}
      <div className="px-4 py-4 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-white tracking-tight">mindcraft-mcgavin</div>
            <div className="text-[11px] text-slate-400">Companion Control Center</div>
          </div>
        </div>
        <button
          onClick={onOpenWizard}
          className="p-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/30 transition"
          title="New Companion / Setup Wizard"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {/* Companions List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        <div>
          <div className="px-2 mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Active Companions ({agents.length})
          </div>
          {agents.length === 0 ? (
            <div className="px-3 py-4 rounded-xl border border-dashed border-slate-800 text-center">
              <p className="text-xs text-slate-400">No companions running yet.</p>
              <button
                onClick={onOpenWizard}
                className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Setup Companion
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {agents.map((agent) => {
                const st = agentStates[agent.name];
                const kind = !agent.in_game ? 'offline' : st?.action?.kind || 'idle';
                const label = !agent.in_game ? 'Offline' : st?.action?.current || 'Idle';
                const isSelected = activeView === 'companion' && selectedAgent === agent.name;
                return (
                  <div
                    key={agent.name}
                    onClick={() => {
                      onSelectAgent(agent.name);
                      onSelectView('companion');
                    }}
                    className={`group cursor-pointer rounded-xl p-2.5 border transition ${
                      isSelected
                        ? 'bg-emerald-500/10 border-emerald-500/40'
                        : 'bg-slate-950/40 border-slate-800/80 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-white truncate">{agent.name}</span>
                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        {agent.in_game ? (
                          <button
                            onClick={() => onStopAgent(agent.name)}
                            className="p-1 rounded-md text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition"
                            title="Stop companion"
                          >
                            <Square className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            onClick={() => onStartAgent(agent.name)}
                            className="p-1 rounded-md text-slate-400 hover:text-emerald-300 hover:bg-emerald-500/15 transition"
                            title="Start companion"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <StatusBadge kind={kind} label={label} />
                      {st?.gameplay?.position && agent.in_game && (
                        <span className="text-[10px] font-mono text-slate-500">
                          {Math.round(st.gameplay.position.x)}, {Math.round(st.gameplay.position.z)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Saved Profiles ready to launch */}
        {unlaunchedProfiles.length > 0 && (
          <div>
            <div className="px-2 mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Saved Profiles
            </div>
            <div className="space-y-1.5">
              {unlaunchedProfiles.map((p) => (
                <div
                  key={`${p.source}:${p.id}`}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/40 border border-slate-800/70"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-200 truncate">{p.name}</div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {p.mode_profile || 'auto'} • {p.source}
                    </div>
                  </div>
                  <button
                    onClick={() => onLaunchProfile(p)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/30 transition"
                    title={`Launch ${p.name}`}
                  >
                    <Play className="w-3 h-3" />
                    Launch
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Global Navigation */}
      <div className="p-3 border-t border-slate-800 space-y-1">
        {[
          { id: 'zones', label: 'Protected Zones', icon: Shield },
          { id: 'telemetry', label: 'Live Telemetry', icon: Activity },
          { id: 'settings', label: 'Settings & Keys', icon: Settings },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectView(item.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition ${
                active
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
              }`}
            >
              <Icon className="w-4 h-4" />
              {item.label}
            </button>
          );
        })}

        {agents.some((a) => a.in_game) && (
          <button
            onClick={onEmergencyStopAll}
            className="w-full mt-2 flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition"
          >
            <OctagonAlert className="w-4 h-4" />
            Emergency Stop All
          </button>
        )}
      </div>
    </aside>
  );
}
