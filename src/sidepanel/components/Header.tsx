import { OctagonX, Play, ListChecks, Settings, Send } from 'lucide-react';
import type { RunPhase } from '../../utils/types.ts';

export type SidePanelTab = 'run' | 'settings' | 'logs';

interface HeaderProps {
  activeTab: SidePanelTab;
  onTabChange: (tab: SidePanelTab) => void;
  phase: RunPhase;
  isActive: boolean;
  logsCount: number;
  needsReviewCount: number;
  onEmergencyStop: () => void;
}

const PHASE_STYLES: Record<RunPhase, { label: string; className: string; dot: string }> = {
  idle: { label: 'Idle', className: 'bg-slate-100 text-slate-600', dot: 'bg-slate-400' },
  scanning: { label: 'Scanning', className: 'bg-indigo-50 text-indigo-700', dot: 'bg-indigo-500 animate-pulse' },
  scoring: { label: 'Scoring', className: 'bg-violet-50 text-violet-700', dot: 'bg-violet-500 animate-pulse' },
  applying: { label: 'Applying', className: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500 animate-pulse' },
  awaiting_review: { label: 'Review', className: 'bg-amber-50 text-amber-800', dot: 'bg-amber-500 animate-pulse' },
  paused_user_input: { label: 'Needs Input', className: 'bg-amber-50 text-amber-800', dot: 'bg-amber-500' },
  paused_captcha: { label: 'CAPTCHA', className: 'bg-rose-50 text-rose-700', dot: 'bg-rose-500 animate-pulse' },
  paused_manual: { label: 'Paused', className: 'bg-slate-100 text-slate-700', dot: 'bg-slate-500' },
  stopped: { label: 'Stopped', className: 'bg-rose-50 text-rose-700', dot: 'bg-rose-500' },
  completed: { label: 'Done', className: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' },
  error: { label: 'Error', className: 'bg-rose-50 text-rose-700', dot: 'bg-rose-500' },
};

export function Header({
  activeTab,
  onTabChange,
  phase,
  isActive,
  logsCount,
  needsReviewCount,
  onEmergencyStop,
}: HeaderProps) {
  const badge = PHASE_STYLES[phase] ?? PHASE_STYLES.idle;

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="flex items-center justify-between px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-blue-600 text-white shadow-xs">
            <Send className="h-3.5 w-3.5 -rotate-12" />
          </div>
          <div className="leading-tight">
            <h1 className="text-sm font-semibold tracking-tight text-slate-900">ApplyPilot</h1>
            <p className="text-[10px] text-slate-500">LinkedIn Easy Apply AI</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
            {badge.label}
          </span>
          {isActive && (
            <button
              type="button"
              onClick={onEmergencyStop}
              title="Emergency Stop"
              className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-1 text-[11px] font-medium text-white shadow-xs transition hover:bg-rose-700"
            >
              <OctagonX className="h-3 w-3" />
              Stop
            </button>
          )}
        </div>
      </div>

      <nav className="grid grid-cols-3 gap-1 px-2.5 pb-2">
        {(
          [
            { id: 'run', label: 'Run', icon: Play },
            { id: 'settings', label: 'Settings', icon: Settings },
            { id: 'logs', label: 'Logs', icon: ListChecks },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onTabChange(id)}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                active
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
              {id === 'logs' && logsCount > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0 text-[10px] font-semibold ${
                    active
                      ? 'bg-white/20 text-white'
                      : needsReviewCount > 0
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {logsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
