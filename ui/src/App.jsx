import React, { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { Bot, Sparkles } from 'lucide-react';
import { api } from './lib/api.js';
import { CompanionSidebar } from './components/CompanionSidebar.jsx';
import { CompanionOverview } from './components/CompanionOverview.jsx';
import { InventoryWorldPanel } from './components/InventoryWorldPanel.jsx';
import { ProtectedZonesPanel } from './components/ProtectedZonesPanel.jsx';
import { TelemetryPanel } from './components/TelemetryPanel.jsx';
import { SettingsPanel } from './components/SettingsPanel.jsx';
import { OnboardingWizard } from './components/OnboardingWizard.jsx';

export default function App() {
  const socketRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const [agents, setAgents] = useState([]);
  const [agentStates, setAgentStates] = useState({});
  const [chatLogs, setChatLogs] = useState({});
  const [profiles, setProfiles] = useState([]);
  const [settings, setSettings] = useState(null);

  const [activeView, setActiveView] = useState('companion'); // 'companion' | 'zones' | 'telemetry' | 'settings'
  const [selectedAgent, setSelectedAgent] = useState(null);
  const [showWizard, setShowWizard] = useState(false);
  const [toast, setToast] = useState(null);

  const notify = useCallback((msg, tone = 'info') => {
    setToast({ msg, tone, id: Date.now() });
    setTimeout(() => {
      setToast((cur) => (cur && Date.now() - cur.id >= 3400 ? null : cur));
    }, 3500);
  }, []);

  const refreshMetadata = useCallback(async () => {
    try {
      const [settingsRes, profilesRes, agentsRes] = await Promise.all([
        api.getSettings(),
        api.listProfiles(),
        api.listAgents(),
      ]);
      setSettings(settingsRes.settings);
      setProfiles(profilesRes.profiles || []);
      const list = agentsRes.agents || [];
      setAgents(list);
      if (list.length > 0) {
        setSelectedAgent((cur) => cur || list[0].name);
      } else if (settingsRes.settings && !settingsRes.settings.onboarding_completed) {
        setShowWizard(true);
      }
    } catch (err) {
      notify(`Could not load MindServer data: ${err.message}`, 'error');
    }
  }, [notify]);

  useEffect(() => {
    refreshMetadata();

    const socket = io();
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('listen-to-agents');
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('agents-status', (list) => {
      const next = Array.isArray(list) ? list : [];
      setAgents(next);
      if (next.length > 0) {
        setSelectedAgent((cur) => (cur && next.some((a) => a.name === cur) ? cur : next[0].name));
      }
    });

    socket.on('state-update', (states) => {
      if (states && typeof states === 'object') {
        setAgentStates(states);
      }
    });

    socket.on('bot-output', (agentName, message) => {
      if (!agentName || !message) return;
      setChatLogs((prev) => {
        const current = prev[agentName] || [];
        return {
          ...prev,
          [agentName]: [...current.slice(-99), { from: agentName, message: String(message) }],
        };
      });
    });

    return () => {
      socket.disconnect();
    };
  }, [refreshMetadata]);

  const launchProfile = useCallback(
    (profileEntry, settingsOverride = null) => {
      const socket = socketRef.current;
      if (!socket) {
        notify('Not connected to MindServer socket.', 'error');
        return Promise.resolve(false);
      }
      const cfg = settingsOverride || settings || {};
      const payload = {
        profile: profileEntry.profile || profileEntry,
        profile_fp: profileEntry.path || undefined,
        host: cfg.host || 'localhost',
        port: Number(cfg.port) || 25565,
        minecraft_version: cfg.minecraft_version || 'auto',
        auth: cfg.auth || 'offline',
        load_memory: cfg.load_memory ?? true,
        allow_vision: Boolean(cfg.allow_vision),
        render_bot_view: Boolean(cfg.render_bot_view),
        deterministic_survivor: cfg.deterministic_survivor ?? true,
        structured_self_prompting: cfg.structured_self_prompting ?? true,
        use_context_builder: cfg.use_context_builder ?? true,
      };

      return new Promise((resolve) => {
        socket.emit('create-agent', payload, (resp) => {
          if (resp?.success) {
            const name = payload.profile?.name;
            notify(`Launched ${name}!`, 'ok');
            if (name) {
              setSelectedAgent(name);
              setActiveView('companion');
            }
            resolve(true);
          } else {
            notify(resp?.error || 'Failed to launch companion', 'error');
            resolve(false);
          }
        });
      });
    },
    [settings, notify]
  );

  const handleWizardComplete = async ({ settings: nextSettings, profile, launchNow }) => {
    setSettings(nextSettings);
    setShowWizard(false);
    await refreshMetadata();
    if (launchNow && profile) {
      await launchProfile(profile, nextSettings);
    } else {
      notify(`Saved companion "${profile?.name}".`, 'ok');
    }
  };

  const handleSendMessage = async (agentName, message) => {
    setChatLogs((prev) => ({
      ...prev,
      [agentName]: [...(prev[agentName] || []).slice(-99), { from: 'You', message }],
    }));
    try {
      await api.sendAgentMessage(agentName, message, 'DesktopUI');
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleSetMode = async (agentName, mode) => {
    try {
      await api.setAgentMode(agentName, mode);
      notify(`Switched ${agentName} to ${mode} mode.`, 'ok');
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleEmergencyStop = async (agentName) => {
    try {
      await api.emergencyStop(agentName, 'ui_emergency_stop');
      notify(`Emergency stop sent to ${agentName}.`, 'error');
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleEmergencyStopAll = async () => {
    const active = agents.filter((a) => a.in_game);
    await Promise.allSettled(active.map((a) => api.emergencyStop(a.name, 'ui_emergency_stop_all')));
    notify(`Emergency stop sent to ${active.length} companion(s).`, 'error');
  };

  const handleStartAgent = async (agentName) => {
    try {
      await api.startAgent(agentName);
      notify(`Starting ${agentName}...`, 'info');
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleStopAgent = async (agentName) => {
    try {
      await api.stopAgent(agentName);
      notify(`Stopping ${agentName}...`, 'info');
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const currentAgent = agents.find((a) => a.name === selectedAgent) || agents[0] || null;

  return (
    <div className="h-screen w-screen flex bg-slate-950 text-slate-100 overflow-hidden">
      <CompanionSidebar
        agents={agents}
        agentStates={agentStates}
        profiles={profiles}
        activeView={activeView}
        selectedAgent={currentAgent?.name || null}
        onSelectAgent={setSelectedAgent}
        onSelectView={setActiveView}
        onOpenWizard={() => setShowWizard(true)}
        onLaunchProfile={(p) => launchProfile(p)}
        onStartAgent={handleStartAgent}
        onStopAgent={handleStopAgent}
        onEmergencyStopAll={handleEmergencyStopAll}
      />

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Subtle Status Topbar */}
        <header className="h-11 shrink-0 border-b border-slate-800/80 bg-slate-950/80 px-5 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 text-slate-400">
            <span className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-rose-400'}`} />
            <span>{connected ? 'Connected to MindServer' : 'Reconnecting to MindServer...'}</span>
            {settings?.host && (
              <span className="text-slate-600 hidden sm:inline">
                • MC Target: <span className="text-slate-400 font-mono">{settings.host}:{settings.port}</span>
              </span>
            )}
          </div>
          <button
            onClick={() => setShowWizard(true)}
            className="inline-flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 font-medium transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Setup Wizard
          </button>
        </header>

        {/* Scrollable Workspace */}
        <div className="flex-1 overflow-y-auto p-6">
          {activeView === 'companion' &&
            (currentAgent ? (
              <CompanionOverview
                agent={currentAgent}
                state={agentStates[currentAgent.name]}
                chatLog={chatLogs[currentAgent.name] || []}
                onSendMessage={handleSendMessage}
                onSetMode={handleSetMode}
                onEmergencyStop={handleEmergencyStop}
                onStart={handleStartAgent}
                onStop={handleStopAgent}
              >
                <InventoryWorldPanel
                  agentName={currentAgent.name}
                  state={agentStates[currentAgent.name]}
                />
              </CompanionOverview>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-4">
                <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                  <Bot className="w-9 h-9" />
                </div>
                <h2 className="text-xl font-bold text-white">Welcome to mindcraft-mcgavin</h2>
                <p className="text-sm text-slate-400 leading-relaxed">
                  Launch a saved companion from the sidebar or run the 3-step Setup Wizard to connect your AI engine and Minecraft world.
                </p>
                <button
                  onClick={() => setShowWizard(true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition"
                >
                  <Sparkles className="w-4 h-4" />
                  Launch Setup Wizard
                </button>
              </div>
            ))}

          {activeView === 'zones' && <ProtectedZonesPanel />}
          {activeView === 'telemetry' && <TelemetryPanel />}
          {activeView === 'settings' && (
            <SettingsPanel
              settings={settings}
              onSettingsSaved={(next) => setSettings(next)}
            />
          )}
        </div>
      </main>

      {/* Onboarding / New Companion Modal */}
      {showWizard && (
        <OnboardingWizard
          initialSettings={settings}
          canCancel={true}
          onCancel={() => setShowWizard(false)}
          onComplete={handleWizardComplete}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl text-xs font-medium shadow-xl border backdrop-blur ${
            toast.tone === 'error'
              ? 'bg-rose-950/90 border-rose-500/40 text-rose-200'
              : toast.tone === 'ok'
              ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
              : 'bg-slate-900/95 border-slate-700 text-slate-200'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
