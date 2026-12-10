import React, { useEffect, useState } from 'react';
import { Shield, Plus, Trash2, Save, CheckCircle2, AlertCircle } from 'lucide-react';
import { api } from '../lib/api.js';

export function ProtectedZonesPanel() {
  const [zones, setZones] = useState([]);
  const [name, setName] = useState('');
  const [x, setX] = useState('');
  const [z, setZ] = useState('');
  const [radius, setRadius] = useState('32');
  const [yMin, setYMin] = useState('');
  const [yMax, setYMax] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);

  useEffect(() => {
    api
      .getProtectedZones()
      .then((d) => setZones(d.structures || []))
      .catch((e) => setStatus({ ok: false, msg: e.message }));
  }, []);

  const persist = async (nextZones) => {
    setSaving(true);
    setStatus(null);
    try {
      const res = await api.saveProtectedZones(nextZones);
      setZones(res.structures || []);
      setStatus({ ok: true, msg: 'Protected zones saved to player_structures.json' });
    } catch (err) {
      setStatus({ ok: false, msg: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    const entry = {
      name: name.trim(),
      x: Number(x),
      z: Number(z),
      radius: Number(radius),
      ...(yMin !== '' ? { yMin: Number(yMin) } : {}),
      ...(yMax !== '' ? { yMax: Number(yMax) } : {}),
    };
    const next = [...zones, entry];
    await persist(next);
    setName('');
    setX('');
    setZ('');
    setYMin('');
    setYMax('');
  };

  const handleDelete = async (idx) => {
    const next = zones.filter((_, i) => i !== idx);
    await persist(next);
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
          <Shield className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-white">Protected Zones</h1>
          <p className="text-xs text-slate-400">
            Companions never break, place, or dig blocks inside your spawn zone (250 blocks), auto-detected villages, or these custom areas.
          </p>
        </div>
      </div>

      {/* Add Zone Form */}
      <form
        onSubmit={handleAdd}
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3"
      >
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Add Protected Structure</div>
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Zone Name (e.g. Family House)"
            className="col-span-2 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
          />
          <input
            required
            type="number"
            value={x}
            onChange={(e) => setX(e.target.value)}
            placeholder="Center X"
            className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
          />
          <input
            required
            type="number"
            value={z}
            onChange={(e) => setZ(e.target.value)}
            placeholder="Center Z"
            className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
          />
          <input
            required
            type="number"
            min="1"
            value={radius}
            onChange={(e) => setRadius(e.target.value)}
            placeholder="Radius"
            className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition"
          >
            <Plus className="w-4 h-4" />
            Add Zone
          </button>
        </div>
        <div className="flex flex-wrap gap-2.5 items-center text-xs text-slate-400">
          <span>Optional Y bounds:</span>
          <input
            type="number"
            value={yMin}
            onChange={(e) => setYMin(e.target.value)}
            placeholder="yMin (optional)"
            className="w-32 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white"
          />
          <input
            type="number"
            value={yMax}
            onChange={(e) => setYMax(e.target.value)}
            placeholder="yMax (optional)"
            className="w-32 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white"
          />
        </div>
      </form>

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

      {/* Existing Zones Table */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
        {zones.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No custom protected zones configured yet. Spawn (250 blocks) and villages are still protected automatically.
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {zones.map((zone, idx) => (
              <div key={idx} className="flex items-center justify-between px-4 py-3">
                <div>
                  <div className="text-sm font-medium text-white">{zone.name}</div>
                  <div className="text-xs font-mono text-slate-400">
                    X: {zone.x}, Z: {zone.z} • Radius: {zone.radius}
                    {zone.yMin !== undefined || zone.yMax !== undefined
                      ? ` • Y: [${zone.yMin ?? '-∞'}, ${zone.yMax ?? '+∞'}]`
                      : ''}
                  </div>
                </div>
                <button
                  onClick={() => handleDelete(idx)}
                  disabled={saving}
                  className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition"
                  title="Remove zone"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
