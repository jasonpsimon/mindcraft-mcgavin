import React, { useEffect, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { api } from '../lib/api.js';

const STREAMS = ['skill', 'path', 'damage', 'state', 'recall', 'poi', 'oracle', 'door', 'placement'];

export function TelemetryPanel() {
  const [stream, setStream] = useState('skill');
  const [entries, setEntries] = useState([]);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const data = await api.getTelemetry(stream, 100);
      setEntries((data.entries || []).slice().reverse());
    } catch {
      setEntries([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [stream]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(load, 3000);
    return () => clearInterval(id);
  }, [stream, autoRefresh]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">Live Telemetry</h1>
            <p className="text-xs text-slate-400">Structured JSONL event streams from your local data directory.</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded border-slate-600 bg-slate-950 text-emerald-500"
            />
            Auto-refresh (3s)
          </label>
          <button
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Stream Selector Pills */}
      <div className="flex flex-wrap gap-1.5">
        {STREAMS.map((s) => (
          <button
            key={s}
            onClick={() => setStream(s)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition ${
              stream === s
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      {/* Events List */}
      <div className="rounded-2xl border border-slate-800 bg-slate-950/90 overflow-hidden">
        <div className="max-h-[65vh] overflow-y-auto divide-y divide-slate-800/70 font-mono text-xs">
          {entries.length === 0 ? (
            <div className="p-8 text-center text-slate-500 font-sans">
              No events recorded in <code className="text-slate-300">{stream}-stream.jsonl</code> yet.
            </div>
          ) : (
            entries.map((ev, idx) => (
              <div key={idx} className="px-3.5 py-2 hover:bg-slate-900/60 flex items-start gap-3">
                <span className="text-slate-500 shrink-0">
                  {ev.t ? new Date(ev.t).toLocaleTimeString() : `#${entries.length - idx}`}
                </span>
                <span className="text-slate-200 break-all">{JSON.stringify(ev)}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
