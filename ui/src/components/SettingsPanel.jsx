import React, { useEffect, useState } from 'react';
import { Settings, KeyRound, Save, CheckCircle2, AlertCircle } from 'lucide-react';
import { api } from '../lib/api.js';

export function SettingsPanel({ settings, onSettingsSaved }) {
  const [form, setForm] = useState(settings || {});
  const [keys, setKeys] = useState([]);
  const [keyDrafts, setKeyDrafts] = useState({});
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (settings) setForm(settings);
  }, [settings]);

  const loadKeys = async () => {
    try {
      const data = await api.getKeyStatus();
      setKeys(data.keys || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadKeys();
  }, []);

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSaving(true);
    setStatus(null);
    try {
      const res = await api.saveSettings({
        host: form.host,
        port: Number(form.port) || 25565,
        minecraft_version: form.minecraft_version,
        auth: form.auth,
        load_memory: Boolean(form.load_memory),
        allow_vision: Boolean(form.allow_vision),
        render_bot_view: Boolean(form.render_bot_view),
        deterministic_survivor: Boolean(form.deterministic_survivor),
        structured_self_prompting: Boolean(form.structured_self_prompting),
      });
      onSettingsSaved?.(res.settings);
      setStatus({ ok: true, msg: 'Settings saved. Restart running companions for connection changes to take effect.' });
    } catch (err) {
      setStatus({ ok: false, msg: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveKey = async (envKey) => {
    const val = (keyDrafts[envKey] || '').trim();
    if (!val) return;
    try {
      if (window.mindcraftDesktop?.saveSecret) {
        await window.mindcraftDesktop.saveSecret(envKey, val);
        await api.updateApiKey(envKey, val, false);
      } else {
        await api.updateApiKey(envKey, val, true);
      }
      setKeyDrafts((d) => ({ ...d, [envKey]: '' }));
      await loadKeys();
      setStatus({ ok: true, msg: `${envKey} saved securely.` });
    } catch (err) {
      setStatus({ ok: false, msg: err.message });
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-200">
          <Settings className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-white">Settings & API Keys</h1>
          <p className="text-xs text-slate-400">
            Configure default Minecraft server connection, autonomy features, and optional cloud provider keys.
          </p>
        </div>
      </div>

      {status && (
        <div
          className={`flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs border ${
            status.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
          }`}
        >
          {status.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          {status.msg}
        </div>
      )}

      <form
        onSubmit={handleSaveSettings}
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4"
      >
        <h2 className="text-sm font-semibold text-white">Minecraft & Runtime Defaults</h2>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-400 mb-1">Server Host</label>
            <input
              value={form.host || ''}
              onChange={(e) => setForm({ ...form, host: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Port</label>
            <input
              type="number"
              value={form.port || 25565}
              onChange={(e) => setForm({ ...form, port: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">MC Version</label>
            <input
              value={form.minecraft_version || ''}
              onChange={(e) => setForm({ ...form, minecraft_version: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          {[
            { key: 'deterministic_survivor', label: 'Zero-LLM Deterministic Survivor Ladder' },
            { key: 'structured_self_prompting', label: 'Constrained JSON-Schema Self-Prompting' },
            { key: 'load_memory', label: 'Resume Saved Memory Across Restarts' },
            { key: 'render_bot_view', label: 'Enable Live 3D Prismarine Viewer' },
            { key: 'allow_vision', label: 'Enable Vision Camera (requires optional native addons)' },
          ].map((opt) => (
            <label key={opt.key} className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form[opt.key])}
                onChange={(e) => setForm({ ...form, [opt.key]: e.target.checked })}
                className="rounded border-slate-600 bg-slate-950 text-emerald-500"
              />
              {opt.label}
            </label>
          ))}
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Saving...' : 'Save Defaults'}
        </button>
      </form>

      {/* Cloud API Keys */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-sky-400" />
          <h2 className="text-sm font-semibold text-white">Cloud Provider API Keys</h2>
          <span className="text-[11px] text-slate-500 ml-auto">
            {window.mindcraftDesktop?.saveSecret ? 'Protected by OS Keychain' : 'Stored in local data directory'}
          </span>
        </div>
        <div className="divide-y divide-slate-800/80">
          {keys.map((k) => (
            <div key={k.envKey} className="py-2.5 flex flex-wrap items-center gap-2 justify-between">
              <div className="min-w-[180px]">
                <div className="text-xs font-medium text-white">{k.label}</div>
                <div className="text-[11px] font-mono text-slate-500">{k.envKey}</div>
              </div>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full ${
                  k.configured
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-500'
                }`}
              >
                {k.configured ? 'Configured' : 'Not set'}
              </span>
              <div className="flex gap-1.5 flex-1 max-w-sm">
                <input
                  type="password"
                  value={keyDrafts[k.envKey] || ''}
                  onChange={(e) => setKeyDrafts((d) => ({ ...d, [k.envKey]: e.target.value }))}
                  placeholder={k.configured ? 'Replace key...' : 'Paste API key...'}
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                />
                <button
                  onClick={() => handleSaveKey(k.envKey)}
                  disabled={!(keyDrafts[k.envKey] || '').trim()}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-40 transition"
                >
                  Save
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
