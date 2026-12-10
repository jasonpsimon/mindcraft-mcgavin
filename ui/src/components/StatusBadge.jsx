import React from 'react';

const STATUS_STYLES = {
  acting: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  chatting: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  thinking: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  stopped: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  idle: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  offline: 'bg-slate-800 text-slate-400 border-slate-700',
};

const DOT_STYLES = {
  acting: 'bg-emerald-400 animate-pulse',
  chatting: 'bg-sky-400 animate-pulse',
  thinking: 'bg-amber-400 animate-pulse',
  stopped: 'bg-rose-400',
  idle: 'bg-slate-400',
  offline: 'bg-slate-600',
};

export function StatusBadge({ kind = 'offline', label = 'Offline' }) {
  const k = STATUS_STYLES[kind] ? kind : 'offline';
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${STATUS_STYLES[k]}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${DOT_STYLES[k]}`} />
      {label}
    </span>
  );
}
