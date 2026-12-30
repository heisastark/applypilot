import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileJson,
  Search,
  Trash2,
} from 'lucide-react';
import { computeLogStats } from '../../utils/storage.ts';
import type { ApplicationLogEntry, ApplicationStatus } from '../../utils/types.ts';
import { formatRelativeTime } from '../api.ts';

interface LogsTabProps {
  logs: ApplicationLogEntry[];
  onExportCsv: () => void;
  onExportJson: () => void;
  onClearLogs: () => void;
}

const STATUS_FILTERS: Array<'All' | ApplicationStatus> = [
  'All',
  'Applied',
  'Skipped',
  'Needs Review',
  'Failed',
];

const STATUS_BADGE: Record<ApplicationStatus, string> = {
  Applied: 'bg-emerald-100 text-emerald-800',
  Skipped: 'bg-slate-100 text-slate-600',
  'Needs Review': 'bg-amber-100 text-amber-800',
  Failed: 'bg-rose-100 text-rose-700',
};

export function LogsTab({ logs, onExportCsv, onExportJson, onClearLogs }: LogsTabProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | ApplicationStatus>('All');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const stats = useMemo(() => computeLogStats(logs), [logs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (statusFilter !== 'All' && entry.status !== statusFilter) return false;
      if (!q) return true;
      return (
        entry.company.toLowerCase().includes(q) ||
        entry.title.toLowerCase().includes(q) ||
        entry.location.toLowerCase().includes(q) ||
        entry.matchReason.toLowerCase().includes(q) ||
        (entry.note || '').toLowerCase().includes(q)
      );
    });
  }, [logs, query, statusFilter]);

  return (
    <div className="space-y-3 p-3.5">
      {/* Summary Counters */}
      <div className="grid grid-cols-4 gap-1.5">
        {[
          { label: 'Today', value: stats.appliedToday, color: 'text-emerald-700' },
          { label: 'Applied', value: stats.totalApplied, color: 'text-indigo-700' },
          { label: 'Skipped', value: stats.skipped, color: 'text-slate-700' },
          { label: 'Review', value: stats.needsReview, color: 'text-amber-700' },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-xl border border-slate-200 bg-white px-2 py-2 text-center shadow-2xs"
          >
            <div className={`text-base font-bold leading-none ${card.color}`}>{card.value}</div>
            <div className="mt-1 text-[10px] font-medium text-slate-500">{card.label}</div>
          </div>
        ))}
      </div>

      {/* Export & Clear Actions */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onExportCsv}
          disabled={logs.length === 0}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
        <button
          type="button"
          onClick={onExportJson}
          disabled={logs.length === 0}
          className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <FileJson className="h-3.5 w-3.5" />
          JSON
        </button>
        {confirmClear ? (
          <button
            type="button"
            onClick={() => {
              setConfirmClear(false);
              onClearLogs();
            }}
            className="inline-flex items-center justify-center rounded-lg bg-rose-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-700"
          >
            Confirm?
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            disabled={logs.length === 0}
            title="Clear all logs"
            className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Search & Status Filters */}
      <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search company, role, location..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-2.5 pl-8 text-xs outline-none focus:border-indigo-500 focus:bg-white"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {STATUS_FILTERS.map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium transition ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {st}
              </button>
            );
          })}
        </div>
      </div>

      {/* Entries */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center">
          <p className="text-xs font-medium text-slate-600">
            {logs.length === 0 ? 'No applications logged yet' : 'No matching log entries'}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            {logs.length === 0
              ? 'Run ApplyPilot on a LinkedIn Easy Apply search page to populate this log.'
              : 'Try clearing your search query or switching status filter.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((entry) => {
            const isExpanded = expandedId === entry.id;
            return (
              <article
                key={entry.id}
                className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                  className="flex w-full items-start gap-2 p-2.5 text-left transition hover:bg-slate-50"
                >
                  {isExpanded ? (
                    <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-1.5">
                      <p className="truncate text-xs font-semibold text-slate-900">
                        {entry.title || 'Untitled Role'}
                      </p>
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${STATUS_BADGE[entry.status]}`}
                      >
                        {entry.status}
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-slate-600">
                      {entry.company}
                      {entry.location ? ` · ${entry.location}` : ''}
                    </p>
                    <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-400">
                      <span>{formatRelativeTime(entry.timestamp)}</span>
                      {entry.matchScore !== null && (
                        <span className="font-semibold text-indigo-600">
                          Match {entry.matchScore}%
                        </span>
                      )}
                      <span className="uppercase">{entry.mode}</span>
                      {entry.qaHistory.length > 0 && (
                        <span>{entry.qaHistory.length} Q&amp;A</span>
                      )}
                    </div>
                  </div>
                </button>

                {isExpanded && (
                  <div className="space-y-2 border-t border-slate-100 bg-slate-50/70 p-2.5 text-[11px]">
                    {entry.matchReason && (
                      <div>
                        <span className="font-semibold text-slate-600">Match reason: </span>
                        <span className="text-slate-700">{entry.matchReason}</span>
                      </div>
                    )}
                    {entry.note && (
                      <div>
                        <span className="font-semibold text-slate-600">Note: </span>
                        <span className="text-slate-700">{entry.note}</span>
                      </div>
                    )}
                    {entry.url && (
                      <a
                        href={entry.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline"
                      >
                        Open LinkedIn Posting
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {entry.qaHistory.length > 0 && (
                      <div className="space-y-1">
                        <p className="font-semibold text-slate-600">Filled Q&amp;A History</p>
                        <ul className="space-y-1">
                          {entry.qaHistory.map((qa, idx) => (
                            <li
                              key={`${entry.id}-qa-${idx}`}
                              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5"
                            >
                              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                                <span className="uppercase">{qa.source}</span>
                                <span>{Math.round(qa.confidence * 100)}% conf</span>
                              </div>
                              <p className="font-medium text-slate-700">{qa.question}</p>
                              <p className="text-slate-600">→ {qa.answer}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {entry.coverLetterUsed && (
                      <div>
                        <p className="font-semibold text-slate-600">Cover Letter Used</p>
                        <pre className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-2 font-sans text-[10px] text-slate-600">
                          {entry.coverLetterUsed}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
