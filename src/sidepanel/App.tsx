import { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  buildLinkedInSearchUrl,
  computeLogStats,
  createInitialRunStatus,
} from '../utils/storage.ts';
import type {
  ApplicationLogEntry,
  ApplyPilotSettings,
  AutomationMode,
  ExtensionMessage,
  RunStatus,
} from '../utils/types.ts';
import { sendMessage } from './api.ts';
import { Header, type SidePanelTab } from './components/Header.tsx';
import { LogsTab } from './components/LogsTab.tsx';
import { RunTab } from './components/RunTab.tsx';
import { SettingsTab } from './components/SettingsTab.tsx';

export function App() {
  const [activeTab, setActiveTab] = useState<SidePanelTab>('run');
  const [settings, setSettings] = useState<ApplyPilotSettings>(DEFAULT_SETTINGS);
  const [logs, setLogs] = useState<ApplicationLogEntry[]>([]);
  const [runStatus, setRunStatus] = useState<RunStatus>(() => createInitialRunStatus(DEFAULT_SETTINGS));
  const [loaded, setLoaded] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    async function hydrate() {
      const [sRes, lRes, rRes] = await Promise.all([
        sendMessage<ApplyPilotSettings>({ type: 'GET_SETTINGS' }),
        sendMessage<ApplicationLogEntry[]>({ type: 'GET_LOGS' }),
        sendMessage<RunStatus>({ type: 'GET_RUN_STATUS' }),
      ]);
      if (!mounted) return;
      if (sRes.ok && sRes.data) setSettings(sRes.data);
      if (lRes.ok && lRes.data) setLogs(lRes.data);
      if (rRes.ok && rRes.data) setRunStatus(rRes.data);
      setLoaded(true);
    }
    void hydrate();

    const listener = (message: ExtensionMessage) => {
      if (message.type === 'RUN_STATUS_CHANGED') {
        setRunStatus(message.status);
      } else if (message.type === 'LOGS_CHANGED') {
        setLogs(message.logs);
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => {
      mounted = false;
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, []);

  const isActive =
    runStatus.phase === 'scanning' ||
    runStatus.phase === 'scoring' ||
    runStatus.phase === 'applying' ||
    runStatus.phase === 'awaiting_review' ||
    runStatus.phase === 'paused_user_input' ||
    runStatus.phase === 'paused_captcha' ||
    runStatus.phase === 'paused_manual';

  const stats = useMemo(() => computeLogStats(logs), [logs]);

  const handleSaveSettings = async (next: ApplyPilotSettings) => {
    const res = await sendMessage<ApplyPilotSettings>({ type: 'SAVE_SETTINGS', settings: next });
    if (res.ok && res.data) {
      setSettings(res.data);
      setErrorBanner(null);
    } else {
      setErrorBanner(res.error || 'Failed to save settings.');
    }
  };

  const handleModeChange = async (mode: AutomationMode) => {
    const updated = { ...settings, automationMode: mode };
    await handleSaveSettings(updated);
  };

  const handleStart = async (navigateToSearch: boolean) => {
    setErrorBanner(null);
    const res = await sendMessage({ type: 'START_RUN', navigateToSearch });
    if (!res.ok) {
      setErrorBanner(res.error || 'Could not start automation.');
    }
  };

  const handlePause = async () => {
    await sendMessage({ type: 'PAUSE_RUN' });
  };

  const handleResume = async (userAnswer?: string) => {
    await sendMessage({ type: 'RESUME_RUN', userAnswer });
  };

  const handleStop = async () => {
    await sendMessage({ type: 'STOP_RUN' });
  };

  const handleApproveSubmit = async () => {
    await sendMessage({ type: 'APPROVE_SUBMIT' });
  };

  const handleSkipJob = async (reason?: string) => {
    await sendMessage({ type: 'SKIP_CURRENT_JOB', reason });
  };

  const handleOpenSearch = async () => {
    const url = buildLinkedInSearchUrl(settings.targets);
    await sendMessage({ type: 'OPEN_LINKEDIN_SEARCH', url });
  };

  const handleExportCsv = async () => {
    await sendMessage({ type: 'EXPORT_CSV' });
  };

  const handleExportJson = async () => {
    await sendMessage({ type: 'EXPORT_JSON' });
  };

  const handleClearLogs = async () => {
    await sendMessage({ type: 'CLEAR_LOGS' });
  };

  if (!loaded) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 text-xs text-slate-500">
        Loading ApplyPilot...
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col bg-slate-50">
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        phase={runStatus.phase}
        isActive={isActive}
        logsCount={logs.length}
        needsReviewCount={stats.needsReview}
        onEmergencyStop={handleStop}
      />

      <main className="flex-1 overflow-y-auto">
        {activeTab === 'run' && (
          <RunTab
            settings={settings}
            runStatus={runStatus}
            isActive={isActive}
            errorBanner={errorBanner}
            onModeChange={handleModeChange}
            onStart={handleStart}
            onPause={handlePause}
            onResume={handleResume}
            onStop={handleStop}
            onApproveSubmit={handleApproveSubmit}
            onSkipJob={handleSkipJob}
            onOpenSearch={handleOpenSearch}
            onGoToSettings={() => setActiveTab('settings')}
          />
        )}
        {activeTab === 'settings' && (
          <SettingsTab settings={settings} onSave={handleSaveSettings} />
        )}
        {activeTab === 'logs' && (
          <LogsTab
            logs={logs}
            onExportCsv={handleExportCsv}
            onExportJson={handleExportJson}
            onClearLogs={handleClearLogs}
          />
        )}
      </main>
    </div>
  );
}
