import React, { useEffect, useState } from 'react';
import { Package, Archive, Map, ListChecks, RefreshCw } from 'lucide-react';
import { api } from '../lib/api.js';

function ItemIcon({ agentName, itemName }) {
  const [failed, setFailed] = useState(false);
  if (!itemName || failed) {
    return (
      <div className="w-7 h-7 rounded bg-slate-800 border border-slate-700 flex items-center justify-center text-[10px] text-slate-400">
        {itemName ? itemName.slice(0, 2).toUpperCase() : '—'}
      </div>
    );
  }
  return (
    <img
      src={`/assets/item/${encodeURIComponent(agentName)}/${encodeURIComponent(itemName)}.png`}
      alt={itemName}
      className="w-7 h-7 object-contain [image-rendering:pixelated]"
      onError={() => setFailed(true)}
    />
  );
}

export function InventoryWorldPanel({ agentName, state }) {
  const [tab, setTab] = useState('inventory');
  const [stateFiles, setStateFiles] = useState(null);
  const [loading, setLoading] = useState(false);

  const loadFiles = async () => {
    if (!agentName) return;
    setLoading(true);
    try {
      const data = await api.getBotStateFiles(agentName);
      setStateFiles(data);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFiles();
  }, [agentName, tab]);

  const inventory = state?.inventory;
  const equipment = inventory?.equipment || {};
  const counts = Object.entries(inventory?.counts || {}).sort((a, b) => b[1] - a[1]);

  const containerEntries = [];
  if (stateFiles?.containers?.dimensions) {
    for (const [dim, coordsMap] of Object.entries(stateFiles.containers.dimensions)) {
      for (const [coord, entry] of Object.entries(coordsMap || {})) {
        containerEntries.push({ dim, coord, ...entry });
      }
    }
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
      {/* Tabs Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800 bg-slate-950/40">
        <div className="flex flex-wrap gap-1">
          {[
            { id: 'inventory', label: 'Inventory & Armor', icon: Package },
            { id: 'chests', label: `Known Chests (${containerEntries.length})`, icon: Archive },
            { id: 'pois', label: `Structures & POIs (${stateFiles?.pois?.length || 0})`, icon: Map },
            { id: 'queue', label: 'Survivor Queue & Rules', icon: ListChecks },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  tab === t.id
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
        <button
          onClick={loadFiles}
          disabled={loading}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-800 transition"
          title="Refresh saved state"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Tab Content */}
      <div className="p-4">
        {tab === 'inventory' && (
          <div className="space-y-4">
            {/* Equipped Armor + Main Hand */}
            <div className="flex flex-wrap items-center gap-2">
              {['helmet', 'chestplate', 'leggings', 'boots', 'mainHand'].map((slot) => (
                <div
                  key={slot}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-950/70 border border-slate-800"
                >
                  <ItemIcon agentName={agentName} itemName={equipment[slot]} />
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">{slot}</div>
                    <div className="text-xs font-medium text-slate-200">
                      {equipment[slot] ? equipment[slot].replaceAll('_', ' ') : 'Empty'}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Inventory Grid */}
            {counts.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">Inventory empty or companion offline.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
                {counts.map(([name, qty]) => (
                  <div
                    key={name}
                    className="flex items-center gap-2 p-2 rounded-xl bg-slate-950/70 border border-slate-800/90"
                    title={`${name} x${qty}`}
                  >
                    <ItemIcon agentName={agentName} itemName={name} />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-slate-200 truncate">
                        {name.replaceAll('_', ' ')}
                      </div>
                      <div className="text-[11px] font-mono text-emerald-400">x{qty}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'chests' && (
          <div className="space-y-2.5">
            {containerEntries.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No chests recorded yet. As your companion opens chests or barrels, ContainerMemory caches them here.
              </p>
            ) : (
              containerEntries.map((c) => (
                <div
                  key={`${c.dim}:${c.coord}`}
                  className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-white capitalize">
                      {(c.type || 'chest').replaceAll('_', ' ')}
                    </span>
                    <span className="font-mono text-slate-400">
                      {c.dim} • ({c.coord})
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(c.items || {}).map(([item, count]) => (
                      <span
                        key={item}
                        className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[11px] text-slate-300"
                      >
                        {item.replaceAll('_', ' ')} <strong className="text-emerald-400">×{count}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'pois' && (
          <div>
            {!stateFiles?.pois?.length ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No POIs or structures discovered yet. Use "Find Village" or let the Structure Oracle sweep on spawn.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {stateFiles.pois.map((poi, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between"
                  >
                    <div>
                      <div className="text-xs font-semibold text-white capitalize">
                        {(poi.subtype || poi.type || 'POI').replaceAll('_', ' ')}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {poi.dimension} {poi.source ? `• ${poi.source}` : ''}
                      </div>
                    </div>
                    <span className="text-xs font-mono text-emerald-300">
                      {Array.isArray(poi.pos) ? poi.pos.map((n) => Math.round(n)).join(', ') : '—'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'queue' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Survivor Tier-Up Queue ({stateFiles?.survivorQueue?.queue?.length || 0})
              </h3>
              <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                {(stateFiles?.survivorQueue?.queue || []).length === 0 ? (
                  <p className="text-xs text-slate-500">Queue seeds automatically when Survivor mode activates.</p>
                ) : (
                  stateFiles.survivorQueue.queue.map((item, idx) => {
                    const head = stateFiles.survivorQueue.headIndex || 0;
                    const done = idx < head;
                    const current = idx === head;
                    return (
                      <div
                        key={idx}
                        className={`px-3 py-1.5 rounded-lg text-xs flex items-center justify-between border ${
                          current
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                            : done
                            ? 'bg-slate-950/30 border-slate-800/50 text-slate-500 line-through'
                            : 'bg-slate-950/60 border-slate-800 text-slate-300'
                        }`}
                      >
                        <span className="truncate">{item.goal}</span>
                        <span className="text-[10px] font-mono opacity-75 ml-2">
                          {done ? 'DONE' : current ? 'ACTIVE' : `#${idx + 1}`}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Persistent Rules ({stateFiles?.rules?.length || 0})
              </h3>
              <div className="space-y-1.5">
                {(stateFiles?.rules || []).length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No persistent rules yet. Chat &ldquo;add rule: replace armor when durability is low&rdquo; to add one.
                  </p>
                ) : (
                  stateFiles.rules.map((r, i) => (
                    <div
                      key={i}
                      className="px-3 py-2 rounded-lg bg-slate-950/60 border border-slate-800 text-xs text-slate-200"
                    >
                      {typeof r === 'string' ? r : r.text || r.description || JSON.stringify(r)}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
