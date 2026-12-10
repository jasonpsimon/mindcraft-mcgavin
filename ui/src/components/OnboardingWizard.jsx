import React, { useEffect, useState } from 'react';
import {
  Cpu,
  Globe,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Wifi,
  Sparkles,
  ChevronRight,
  ChevronLeft,
  Rocket,
  X,
} from 'lucide-react';
import { api, CLOUD_PROVIDER_MODELS, PERSONALITY_PRESETS } from '../lib/api.js';

export function OnboardingWizard({
  initialSettings,
  onComplete,
  onCancel,
  canCancel = false,
}) {
  const [step, setStep] = useState(1);

  // Step 1: AI Engine
  const [engineTab, setEngineTab] = useState('local'); // 'local' | 'cloud'
  const [localEngines, setLocalEngines] = useState([]);
  const [probing, setProbing] = useState(false);
  const [customUrl, setCustomUrl] = useState('http://127.0.0.1:11434/v1');
  const [selectedLocalModel, setSelectedLocalModel] = useState('');
  const [testResult, setTestResult] = useState(null);
  const [testing, setTesting] = useState(false);

  const [keyStatuses, setKeyStatuses] = useState([]);
  const [cloudProvider, setCloudProvider] = useState(CLOUD_PROVIDER_MODELS[0].provider);
  const [cloudModel, setCloudModel] = useState(CLOUD_PROVIDER_MODELS[0].defaultModel);
  const [cloudApiKey, setCloudApiKey] = useState('');
  const [savingKey, setSavingKey] = useState(false);

  // Step 2: Minecraft Server
  const [host, setHost] = useState(initialSettings?.host || 'localhost');
  const [port, setPort] = useState(initialSettings?.port || 25565);
  const [mcVersion, setMcVersion] = useState(initialSettings?.minecraft_version || '1.21.4');
  const [authMode, setAuthMode] = useState(initialSettings?.auth || 'offline');
  const [lanWorlds, setLanWorlds] = useState([]);
  const [lanScanning, setLanScanning] = useState(false);
  const [lanNote, setLanNote] = useState('');

  // Step 3: Companion Profile
  const [botName, setBotName] = useState('Buddy');
  const [presetId, setPresetId] = useState('friendly');
  const [modeProfile, setModeProfile] = useState('auto');
  const [assistantUser, setAssistantUser] = useState('');
  const [launchNow, setLaunchNow] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const runProbe = async (urlOverride = '') => {
    setProbing(true);
    setTestResult(null);
    try {
      const data = await api.probeLocalEngines(urlOverride);
      const list = data.engines || [];
      setLocalEngines(list);
      const firstOnline = list.find((e) => e.status === 'online');
      if (firstOnline) {
        setCustomUrl(firstOnline.baseUrl);
        if (firstOnline.models?.length > 0 && !selectedLocalModel) {
          setSelectedLocalModel(firstOnline.models[0]);
        }
      }
    } catch {
      // ignore transient probe errors
    } finally {
      setProbing(false);
    }
  };

  const loadKeyStatus = async () => {
    try {
      const data = await api.getKeyStatus();
      setKeyStatuses(data.keys || []);
    } catch {
      // ignore
    }
  };

  const scanLan = async () => {
    setLanScanning(true);
    setLanNote('');
    try {
      const data = await api.discoverLanWorlds();
      setLanWorlds(data.worlds || []);
      if (data.error) setLanNote(`LAN discovery note: ${data.error}`);
      else if ((data.worlds || []).length === 0) {
        setLanNote('No LAN worlds heard yet. In Minecraft, pause and click "Open to LAN", then rescan.');
      }
    } catch (err) {
      setLanNote(err.message);
    } finally {
      setLanScanning(false);
    }
  };

  useEffect(() => {
    runProbe();
    loadKeyStatus();
  }, []);

  const handleSelectEngine = (eng) => {
    setCustomUrl(eng.baseUrl);
    if (eng.models?.length > 0) {
      setSelectedLocalModel(eng.models[0]);
    }
    setTestResult(null);
  };

  const handleTestLocal = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testLlmConnection({
        baseUrl: customUrl,
        model: selectedLocalModel,
        testJsonSchema: true,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({ ok: false, error: err.message });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveCloudKey = async () => {
    const providerInfo = CLOUD_PROVIDER_MODELS.find((p) => p.provider === cloudProvider);
    if (!providerInfo || !cloudApiKey.trim()) return;
    setSavingKey(true);
    try {
      // If running inside Electron desktop shell with OS keychain bridge, use it;
      // otherwise persist cleanly to MindServer data dir.
      if (window.mindcraftDesktop?.saveSecret) {
        await window.mindcraftDesktop.saveSecret(providerInfo.envKey, cloudApiKey.trim());
        await api.updateApiKey(providerInfo.envKey, cloudApiKey.trim(), false);
      } else {
        await api.updateApiKey(providerInfo.envKey, cloudApiKey.trim(), true);
      }
      setCloudApiKey('');
      await loadKeyStatus();
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingKey(false);
    }
  };

  const handleFinish = async () => {
    setError('');
    const cleanName = botName.trim();
    if (!cleanName) {
      setError('Please enter a companion name.');
      return;
    }
    if (modeProfile === 'assistant-user' && !assistantUser.trim()) {
      setError('Assistant-user mode requires a Minecraft username.');
      return;
    }

    setSubmitting(true);
    try {
      // 1. Persist app/server settings
      const savedSettingsResp = await api.saveSettings({
        host: host.trim() || 'localhost',
        port: Number(port) || 25565,
        minecraft_version: mcVersion.trim() || 'auto',
        auth: authMode,
        onboarding_completed: true,
      });

      // 2. Build engine-agnostic model profile
      const providerInfo = CLOUD_PROVIDER_MODELS.find((p) => p.provider === cloudProvider);
      const modelConfig =
        engineTab === 'local'
          ? {
              api: 'openai-compatible',
              url: customUrl.trim(),
              model: selectedLocalModel.trim() || 'local-model',
            }
          : {
              api: providerInfo?.api || 'openai',
              model: cloudModel.trim() || providerInfo?.defaultModel || 'gpt-4o-mini',
            };

      const preset = PERSONALITY_PRESETS.find((p) => p.id === presetId) || PERSONALITY_PRESETS[0];
      const profileId = cleanName.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 48) || 'companion';

      const profilePayload = {
        name: cleanName,
        model: modelConfig,
        mode_profile: modeProfile,
        assistant_user: modeProfile === 'assistant-user' ? assistantUser.trim() : '',
        conversing: preset.conversing,
      };

      const savedProfile = await api.createProfile(profileId, profilePayload);

      await onComplete({
        settings: savedSettingsResp.settings,
        profile: savedProfile,
        launchNow,
      });
    } catch (err) {
      setError(err.message || 'Setup failed');
    } finally {
      setSubmitting(false);
    }
  };

  const currentProviderInfo = CLOUD_PROVIDER_MODELS.find((p) => p.provider === cloudProvider);
  const currentKeyConfigured = keyStatuses.find((k) => k.envKey === currentProviderInfo?.envKey)?.configured;
  const activeLocalEngine = localEngines.find((e) => e.baseUrl === customUrl);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-900/90">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Companion Setup Wizard</h2>
              <p className="text-xs text-slate-400">Step {step} of 3 — Zero JSON editing required</p>
            </div>
          </div>
          {canCancel && (
            <button
              onClick={onCancel}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
              title="Close"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-3 border-b border-slate-800 text-xs font-medium bg-slate-950/40">
          {[
            { n: 1, label: '1. AI Engine' },
            { n: 2, label: '2. Minecraft World' },
            { n: 3, label: '3. Companion' },
          ].map((s) => (
            <button
              key={s.n}
              onClick={() => setStep(s.n)}
              className={`py-2.5 text-center transition border-b-2 ${
                step === s.n
                  ? 'border-emerald-400 text-emerald-300 bg-emerald-500/5'
                  : step > s.n
                  ? 'border-emerald-700/50 text-slate-300'
                  : 'border-transparent text-slate-500'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 max-h-[65vh] overflow-y-auto">
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex gap-2 p-1 rounded-xl bg-slate-950 border border-slate-800">
                <button
                  onClick={() => setEngineTab('local')}
                  className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition ${
                    engineTab === 'local'
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Cpu className="w-4 h-4" />
                  Local Engine (BYO)
                </button>
                <button
                  onClick={() => setEngineTab('cloud')}
                  className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition ${
                    engineTab === 'cloud'
                      ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Globe className="w-4 h-4" />
                  Cloud API
                </button>
              </div>

              {engineTab === 'local' ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-300">
                      Detected Local OpenAI-Compatible Servers
                    </span>
                    <button
                      onClick={() => runProbe(customUrl)}
                      disabled={probing}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 transition disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
                      {probing ? 'Scanning...' : 'Rescan'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    {localEngines.map((eng) => {
                      const online = eng.status === 'online';
                      const selected = customUrl === eng.baseUrl;
                      return (
                        <button
                          key={eng.id}
                          onClick={() => handleSelectEngine(eng)}
                          className={`text-left p-3 rounded-xl border transition ${
                            selected
                              ? 'border-emerald-500/60 bg-emerald-500/10'
                              : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-medium text-white">{eng.name}</span>
                            <span
                              className={`text-[11px] px-2 py-0.5 rounded-full ${
                                online
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-slate-800 text-slate-500'
                              }`}
                            >
                              {online ? `${eng.models.length} model${eng.models.length === 1 ? '' : 's'}` : 'offline'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-1 truncate">{eng.baseUrl}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Server Base URL</label>
                      <input
                        value={customUrl}
                        onChange={(e) => setCustomUrl(e.target.value)}
                        placeholder="http://127.0.0.1:11434/v1"
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Model ID</label>
                      {activeLocalEngine?.models?.length > 0 ? (
                        <select
                          value={selectedLocalModel}
                          onChange={(e) => setSelectedLocalModel(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                        >
                          {activeLocalEngine.models.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          value={selectedLocalModel}
                          onChange={(e) => setSelectedLocalModel(e.target.value)}
                          placeholder="e.g. gemma3:12b or qwen3:8b"
                          className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                        />
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      onClick={handleTestLocal}
                      disabled={testing || !customUrl.trim() || !selectedLocalModel.trim()}
                      className="px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 disabled:opacity-50 transition"
                    >
                      {testing ? 'Testing connection...' : 'Test Connection'}
                    </button>
                    {testResult && (
                      <div
                        className={`flex items-center gap-1.5 text-xs ${
                          testResult.ok ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {testResult.ok ? (
                          <>
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>
                              Connected ({testResult.latencyMs}ms) • JSON Schema:{' '}
                              {testResult.jsonSchemaOk ? 'Supported' : 'Auto-fallback'}
                            </span>
                          </>
                        ) : (
                          <>
                            <AlertCircle className="w-4 h-4 shrink-0" />
                            <span>{testResult.error}</span>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Provider</label>
                      <select
                        value={cloudProvider}
                        onChange={(e) => {
                          const p = CLOUD_PROVIDER_MODELS.find((x) => x.provider === e.target.value);
                          setCloudProvider(e.target.value);
                          if (p) setCloudModel(p.defaultModel);
                        }}
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-sky-500"
                      >
                        {CLOUD_PROVIDER_MODELS.map((p) => (
                          <option key={p.provider} value={p.provider}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Model</label>
                      <input
                        value={cloudModel}
                        onChange={(e) => setCloudModel(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs text-slate-400">
                        API Key ({currentProviderInfo?.envKey})
                      </label>
                      <span
                        className={`text-[11px] font-medium ${
                          currentKeyConfigured ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {currentKeyConfigured ? '✓ Key saved' : 'Not configured yet'}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={cloudApiKey}
                        onChange={(e) => setCloudApiKey(e.target.value)}
                        placeholder={currentKeyConfigured ? 'Enter new key to replace...' : 'Paste API key...'}
                        className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-sky-500"
                      />
                      <button
                        onClick={handleSaveCloudKey}
                        disabled={savingKey || !cloudApiKey.trim()}
                        className="px-4 py-2 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50 transition"
                      >
                        {savingKey ? 'Saving...' : 'Save Key'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
                    <Wifi className="w-4 h-4 text-emerald-400" />
                    Local LAN World Auto-Discovery
                  </div>
                  <button
                    onClick={scanLan}
                    disabled={lanScanning}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${lanScanning ? 'animate-spin' : ''}`} />
                    Scan LAN
                  </button>
                </div>
                {lanWorlds.length > 0 ? (
                  <div className="space-y-1.5">
                    {lanWorlds.map((w) => (
                      <button
                        key={`${w.host}:${w.port}`}
                        onClick={() => {
                          setHost(w.host);
                          setPort(w.port);
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-left transition"
                      >
                        <span className="text-sm font-medium text-emerald-200">{w.motd}</span>
                        <span className="text-xs text-emerald-300 font-mono">
                          {w.host}:{w.port}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    {lanNote || 'Click "Scan LAN" to detect single-player worlds shared via "Open to LAN", or enter a server address below.'}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">Minecraft Server Host</label>
                  <input
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="localhost or 192.168.1.50"
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Port</label>
                  <input
                    type="number"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Minecraft Version</label>
                  <input
                    value={mcVersion}
                    onChange={(e) => setMcVersion(e.target.value)}
                    placeholder="1.21.4 or auto"
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Authentication</label>
                  <select
                    value={authMode}
                    onChange={(e) => setAuthMode(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="offline">Offline (LAN / Local Server)</option>
                    <option value="microsoft">Microsoft Account</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Companion Name</label>
                  <input
                    value={botName}
                    onChange={(e) => setBotName(e.target.value)}
                    placeholder="Buddy"
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Mode Profile</label>
                  <select
                    value={modeProfile}
                    onChange={(e) => setModeProfile(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="auto">Auto (Assistant when chatting, Survivor when idle)</option>
                    <option value="survivor">Survivor (Autonomous zero-LLM tier-up)</option>
                    <option value="assistant-server">Assistant (Pause self-play when anyone is online)</option>
                    <option value="assistant-user">Assistant for Specific Player</option>
                  </select>
                </div>
              </div>

              {modeProfile === 'assistant-user' && (
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Target Player Username</label>
                  <input
                    value={assistantUser}
                    onChange={(e) => setAssistantUser(e.target.value)}
                    placeholder="Minecraft username to assist"
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs text-slate-400 mb-2">Personality Preset</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {PERSONALITY_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => setPresetId(p.id)}
                      className={`text-left p-3 rounded-xl border transition ${
                        presetId === p.id
                          ? 'border-emerald-500/60 bg-emerald-500/10'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-sm font-medium text-white">{p.label}</div>
                      <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">{p.description}</p>
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={launchNow}
                  onChange={(e) => setLaunchNow(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950 text-emerald-500 focus:ring-emerald-500"
                />
                Launch companion into Minecraft immediately after saving
              </label>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-800 bg-slate-950/50">
          <button
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            disabled={step === 1}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-30 transition"
          >
            <ChevronLeft className="w-4 h-4" />
            Back
          </button>

          {step < 3 ? (
            <button
              onClick={() => setStep((s) => Math.min(3, s + 1))}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition"
            >
              Next
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              onClick={handleFinish}
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition"
            >
              <Rocket className="w-4 h-4" />
              {submitting ? 'Saving...' : launchNow ? 'Save & Launch' : 'Save Companion'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
