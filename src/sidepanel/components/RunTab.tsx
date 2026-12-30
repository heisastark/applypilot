import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Eye,
  OctagonX,
  Pause,
  Play,
  ShieldAlert,
  SkipForward,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { ApplyPilotSettings, AutomationMode, RunStatus } from '../../utils/types.ts';
import { formatRelativeTime } from '../api.ts';

interface RunTabProps {
  settings: ApplyPilotSettings;
  runStatus: RunStatus;
  isActive: boolean;
  errorBanner: string | null;
  onModeChange: (mode: AutomationMode) => void;
  onStart: (navigateToSearch: boolean) => void;
  onPause: () => void;
  onResume: (userAnswer?: string) => void;
  onStop: () => void;
  onApproveSubmit: () => void;
  onSkipJob: (reason?: string) => void;
  onOpenSearch: () => void;
  onGoToSettings: () => void;
}

const MODE_OPTIONS: Array<{
  id: AutomationMode;
  label: string;
  desc: string;
  icon: typeof Eye;
}> = [
  { id: 'dry-run', label: 'Dry Run', desc: 'Fill & log only', icon: Eye },
  { id: 'review', label: 'Review', desc: 'Pause at submit', icon: ShieldAlert },
  { id: 'auto', label: 'Auto Apply', desc: 'Submit >= score', icon: Zap },
];

export function RunTab({
  settings,
  runStatus,
  isActive,
  errorBanner,
  onModeChange,
  onStart,
  onPause,
  onResume,
  onStop,
  onApproveSubmit,
  onSkipJob,
  onOpenSearch,
  onGoToSettings,
}: RunTabProps) {
  const [userAnswer, setUserAnswer] = useState('');

  const missingKey = !settings.geminiApiKey.trim();
  const missingResume = !settings.resume.text.trim();
  const missingProfile = !settings.profile.email.trim() || !settings.profile.phone.trim();
  const isPausedForAction =
    runStatus.phase === 'awaiting_review' ||
    runStatus.phase === 'paused_user_input' ||
    runStatus.phase === 'paused_captcha' ||
    runStatus.phase === 'paused_manual';

  const progressPct = Math.min(
    100,
    Math.round(
      ((settings.automationMode === 'dry-run' ? runStatus.processedThisRun : runStatus.appliedThisRun) /
        Math.max(1, runStatus.maxApplicationsThisRun)) *
        100,
    ),
  );

  const dailyPct = Math.min(
    100,
    Math.round((runStatus.appliedToday / Math.max(1, runStatus.dailyCap)) * 100),
  );

  return (
    <div className="space-y-3 p-3.5">
      {/* Setup Readiness Checklist */}
      {(missingKey || missingResume || missingProfile) && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="flex-1 text-xs text-amber-900">
              <p className="font-semibold">Finish quick setup</p>
              <ul className="mt-1 space-y-0.5 text-[11px] text-amber-800">
                {missingKey && <li>• Add your Gemini API key (`{settings.geminiModel || 'gemini-3.5-flash-lite'}`)</li>}
                {missingResume && <li>• Upload or paste your `resume.md` / `.txt`</li>}
                {missingProfile && <li>• Fill email & phone in Structured Profile</li>}
              </ul>
              <button
                type="button"
                onClick={onGoToSettings}
                className="mt-2 inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
              >
                Open Settings
              </button>
            </div>
          </div>
        </div>
      )}

      {errorBanner && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {errorBanner}
        </div>
      )}

      {/* Automation Mode Quick Switch */}
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Automation Mode
          </span>
          <span className="text-[11px] text-slate-500">
            Match &ge; <strong className="text-slate-800">{settings.matchThreshold}</strong>
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {MODE_OPTIONS.map(({ id, label, desc, icon: Icon }) => {
            const active = settings.automationMode === id;
            return (
              <button
                key={id}
                type="button"
                disabled={isActive}
                onClick={() => onModeChange(id)}
                className={`rounded-lg border px-2 py-2 text-left transition ${
                  active
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-900 shadow-2xs'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                } ${isActive ? 'cursor-not-allowed opacity-70' : ''}`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-indigo-600' : 'text-slate-500'}`} />
                <div className="mt-1 text-[11px] font-semibold leading-tight">{label}</div>
                <div className="text-[10px] leading-tight text-slate-500">{desc}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Primary Action Controls */}
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        {!isActive ? (
          <div className="space-y-2">
            <button
              type="button"
              disabled={missingKey}
              onClick={() => onStart(false)}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Start on Current LinkedIn Tab
            </button>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={missingKey}
                onClick={() => onStart(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2 py-2 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Search & Run
              </button>
              <button
                type="button"
                onClick={onOpenSearch}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-2 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open Search
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {isPausedForAction ? (
              <button
                type="button"
                onClick={() => onResume()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Resume
              </button>
            ) : (
              <button
                type="button"
                onClick={onPause}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-600"
              >
                <Pause className="h-3.5 w-3.5" />
                Pause
              </button>
            )}
            <button
              type="button"
              onClick={onStop}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700"
            >
              <OctagonX className="h-3.5 w-3.5" />
              Emergency Stop
            </button>
          </div>
        )}

        <p className="mt-2 truncate text-[11px] text-slate-500">{runStatus.currentStepMessage}</p>
      </section>

      {/* Interactive Review / Human Input / CAPTCHA Card */}
      {runStatus.pendingReview && (
        <section
          className={`rounded-xl border p-3 shadow-xs ${
            runStatus.pendingReview.reason === 'captcha'
              ? 'border-rose-300 bg-rose-50'
              : 'border-amber-300 bg-amber-50'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p
                className={`text-xs font-semibold ${
                  runStatus.pendingReview.reason === 'captcha' ? 'text-rose-900' : 'text-amber-900'
                }`}
              >
                {runStatus.pendingReview.reason === 'review_mode' && 'Ready for Final Review'}
                {runStatus.pendingReview.reason === 'low_confidence' && 'Input Needed (Low Confidence)'}
                {runStatus.pendingReview.reason === 'sensitive_field' && 'Sensitive Question — Manual Input'}
                {runStatus.pendingReview.reason === 'validation_error' && 'LinkedIn Form Validation Error'}
                {runStatus.pendingReview.reason === 'captcha' && 'Security Check Detected'}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-700">
                {runStatus.pendingReview.title} · <strong>{runStatus.pendingReview.company}</strong>
              </p>
            </div>
            {runStatus.pendingReview.matchScore !== null && (
              <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-indigo-700 shadow-2xs">
                {runStatus.pendingReview.matchScore}%
              </span>
            )}
          </div>

          <p className="mt-2 text-[11px] leading-relaxed text-slate-700">
            {runStatus.pendingReview.message}
          </p>

          {runStatus.pendingReview.blockingQuestion && (
            <div className="mt-2.5 space-y-2 rounded-lg border border-amber-200 bg-white p-2.5">
              <p className="text-[11px] font-medium text-slate-800">
                {runStatus.pendingReview.blockingQuestion}
              </p>
              {runStatus.pendingReview.blockingOptions &&
              runStatus.pendingReview.blockingOptions.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {runStatus.pendingReview.blockingOptions.slice(0, 8).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        setUserAnswer('');
                        onResume(opt);
                      }}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700"
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={userAnswer}
                    onChange={(e) => setUserAnswer(e.target.value)}
                    placeholder="Type answer or fill on LinkedIn..."
                    className="flex-1 rounded-md border border-slate-300 px-2 py-1 text-xs outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const val = userAnswer.trim() || undefined;
                      setUserAnswer('');
                      onResume(val);
                    }}
                    className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
                  >
                    Apply
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="mt-2.5 flex gap-1.5">
            {runStatus.pendingReview.reason === 'review_mode' ? (
              <button
                type="button"
                onClick={onApproveSubmit}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Approve & Submit
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const val = userAnswer.trim() || undefined;
                  setUserAnswer('');
                  onResume(val);
                }}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                <Play className="h-3.5 w-3.5" />
                {runStatus.pendingReview.reason === 'captcha' ? 'I Solved It — Resume' : 'Continue'}
              </button>
            )}
            {runStatus.pendingReview.reason !== 'captcha' && (
              <button
                type="button"
                onClick={() => onSkipJob('Skipped during manual review')}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <SkipForward className="h-3.5 w-3.5" />
                Skip
              </button>
            )}
          </div>
        </section>
      )}

      {/* Queue & Daily Cap Progress */}
      <section className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs">
          <div className="flex items-baseline justify-between">
            <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
              This Run
            </span>
            <span className="text-xs font-bold text-slate-900">
              {settings.automationMode === 'dry-run' ? runStatus.processedThisRun : runStatus.appliedThisRun}/
              {runStatus.maxApplicationsThisRun}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-indigo-600 transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="mt-1.5 flex justify-between text-[10px] text-slate-500">
            <span>Skip {runStatus.skippedThisRun}</span>
            <span>Review {runStatus.needsReviewThisRun}</span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs">
          <div className="flex items-baseline justify-between">
            <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
              Daily Cap
            </span>
            <span className="text-xs font-bold text-slate-900">
              {runStatus.appliedToday}/{runStatus.dailyCap}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full transition-all ${dailyPct >= 90 ? 'bg-rose-500' : 'bg-emerald-500'}`}
              style={{ width: `${dailyPct}%` }}
            />
          </div>
          <div className="mt-1.5 text-[10px] text-slate-500">
            Delay {(settings.delayMinMs / 1000).toFixed(1)}–{(settings.delayMaxMs / 1000).toFixed(1)}s
          </div>
        </div>
      </section>

      {/* Current Job Card */}
      {runStatus.currentJob && (
        <section className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-900">
                {runStatus.currentJob.title}
              </p>
              <p className="truncate text-[11px] text-slate-600">
                {runStatus.currentJob.company}
                {runStatus.currentJob.location ? ` · ${runStatus.currentJob.location}` : ''}
              </p>
            </div>
            {runStatus.currentJob.matchScore !== null && (
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  runStatus.currentJob.matchScore >= settings.matchThreshold
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {runStatus.currentJob.matchScore}/100
              </span>
            )}
          </div>
          {runStatus.currentJob.matchReason && (
            <p className="mt-1.5 text-[11px] text-slate-600">{runStatus.currentJob.matchReason}</p>
          )}
        </section>
      )}

      {/* Live Activity Feed */}
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Live Activity
          </h2>
          <span className="text-[10px] text-slate-400">{runStatus.recentEvents.length} events</span>
        </div>
        {runStatus.recentEvents.length === 0 ? (
          <p className="py-4 text-center text-[11px] text-slate-400">
            Events will appear here as ApplyPilot scans and fills applications.
          </p>
        ) : (
          <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {runStatus.recentEvents.map((ev) => (
              <li
                key={ev.id}
                className="flex items-start gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px]"
              >
                <span
                  className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${
                    ev.level === 'success'
                      ? 'bg-emerald-500'
                      : ev.level === 'warn'
                        ? 'bg-amber-500'
                        : ev.level === 'error'
                          ? 'bg-rose-500'
                          : 'bg-indigo-500'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <p className="leading-snug text-slate-700">{ev.message}</p>
                  <p className="text-[10px] text-slate-400">{formatRelativeTime(ev.timestamp)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
