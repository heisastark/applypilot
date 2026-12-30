import {
  answerScreeningQuestion,
  customizeCoverLetter,
  fetchGoogleDocPlainText,
  scoreJobMatch,
  testGeminiConnection,
} from '../utils/llm.ts';
import {
  addLogEntry,
  buildLinkedInSearchUrl,
  clearLogs,
  countAppliedToday,
  getLogs,
  getRunStatus,
  getSettings,
  saveRunStatus,
  saveSettings,
  serializeLogsToCsv,
  serializeLogsToJson,
  triggerDownload,
} from '../utils/storage.ts';
import type {
  ApplicationLogEntry,
  ExtensionMessage,
  MessageResponse,
  RunStatus,
} from '../utils/types.ts';

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true });
});

chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {
  // Ignore on browsers that don't support setPanelBehavior
});

function broadcast(message: ExtensionMessage): void {
  chrome.runtime.sendMessage(message).catch(() => {
    // Side panel may be closed; safely ignore.
  });
}

function isLinkedInJobsUrl(url?: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname.endsWith('linkedin.com') && parsed.pathname.startsWith('/jobs');
  } catch {
    return false;
  }
}

async function getTargetLinkedInTab(preferredTabId?: number | null): Promise<chrome.tabs.Tab | null> {
  if (preferredTabId) {
    try {
      const tab = await chrome.tabs.get(preferredTabId);
      if (tab?.id && isLinkedInJobsUrl(tab.url)) {
        return tab;
      }
    } catch {
      // Tab may have been closed
    }
  }

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (activeTab?.id && isLinkedInJobsUrl(activeTab.url)) {
    return activeTab;
  }

  const allLinkedInJobsTabs = await chrome.tabs.query({ url: 'https://*.linkedin.com/jobs/*' });
  if (allLinkedInJobsTabs.length > 0 && allLinkedInJobsTabs[0].id) {
    return allLinkedInJobsTabs[0];
  }

  return null;
}

async function waitForTabComplete(tabId: number, timeoutMs = 20000): Promise<chrome.tabs.Tab> {
  const existing = await chrome.tabs.get(tabId);
  if (existing.status === 'complete' && isLinkedInJobsUrl(existing.url)) {
    return existing;
  }

  return new Promise<chrome.tabs.Tab>((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error('Timed out waiting for LinkedIn Jobs page to load.'));
    }, timeoutMs);

    function onUpdated(updatedId: number, info: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) {
      if (updatedId === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve(tab);
      }
    }

    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

const EXPECTED_CS_VERSION = 2;

async function ensureContentScriptReady(tabId: number): Promise<void> {
  try {
    const res = (await chrome.tabs.sendMessage(tabId, { type: 'CS_PING' } satisfies ExtensionMessage)) as
      | MessageResponse<{ ready?: boolean; version?: number }>
      | undefined;
    if (res?.ok && res.data?.version === EXPECTED_CS_VERSION) return;
  } catch {
    // Content script not yet loaded or invalidated — inject it below
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content/linkedin.js'],
  });

  // Brief settle for listener registration
  await new Promise((r) => setTimeout(r, 250));
}

async function sendToContentScript<T = unknown>(
  tabId: number,
  message: ExtensionMessage,
): Promise<MessageResponse<T>> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as MessageResponse<T>;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach LinkedIn content script.',
    };
  }
}

async function handleMessage(message: ExtensionMessage): Promise<MessageResponse> {
  switch (message.type) {
    case 'GET_SETTINGS': {
      const settings = await getSettings();
      return { ok: true, data: settings };
    }

    case 'SAVE_SETTINGS': {
      const saved = await saveSettings(message.settings);
      const logs = await getLogs();
      const updatedStatus = await saveRunStatus({
        maxApplicationsThisRun: saved.targets.maxApplicationsPerRun,
        dailyCap: saved.targets.dailyCap,
        appliedToday: countAppliedToday(logs),
      });
      broadcast({ type: 'RUN_STATUS_CHANGED', status: updatedStatus });
      return { ok: true, data: saved };
    }

    case 'GET_LOGS': {
      const logs = await getLogs();
      return { ok: true, data: logs };
    }

    case 'ADD_LOG': {
      const logs = await addLogEntry(message.entry);
      const appliedToday = countAppliedToday(logs);
      const status = await saveRunStatus({ appliedToday });
      broadcast({ type: 'LOGS_CHANGED', logs });
      broadcast({ type: 'RUN_STATUS_CHANGED', status });
      return { ok: true, data: logs };
    }

    case 'CLEAR_LOGS': {
      await clearLogs();
      const logs: ApplicationLogEntry[] = [];
      const status = await saveRunStatus({ appliedToday: 0 });
      broadcast({ type: 'LOGS_CHANGED', logs });
      broadcast({ type: 'RUN_STATUS_CHANGED', status });
      return { ok: true, data: logs };
    }

    case 'GET_RUN_STATUS': {
      const [status, logs, settings] = await Promise.all([getRunStatus(), getLogs(), getSettings()]);
      const synced: RunStatus = {
        ...status,
        appliedToday: countAppliedToday(logs),
        dailyCap: settings.targets.dailyCap,
        maxApplicationsThisRun: settings.targets.maxApplicationsPerRun,
      };
      return { ok: true, data: synced };
    }

    case 'UPDATE_RUN_STATUS': {
      const updated = await saveRunStatus(message.status, message.event);
      broadcast({ type: 'RUN_STATUS_CHANGED', status: updated });
      return { ok: true, data: updated };
    }

    case 'TEST_GEMINI': {
      const settings = await getSettings();
      const key = (message.apiKey ?? settings.geminiApiKey).trim();
      const model = (message.model ?? settings.geminiModel ?? 'gemini-3.5-flash-lite').trim();
      const result = await testGeminiConnection(key, model);
      return { ok: true, data: result };
    }

    case 'FETCH_GOOGLE_DOC': {
      const text = await fetchGoogleDocPlainText(message.url);
      return { ok: true, data: { text } };
    }

    case 'LLM_SCORE_JOB': {
      const settings = await getSettings();
      const result = await scoreJobMatch({
        apiKey: settings.geminiApiKey,
        model: settings.geminiModel || 'gemini-3.5-flash-lite',
        resumeText: settings.resume.text,
        profile: settings.profile,
        job: message.job,
      });
      return { ok: true, data: result };
    }

    case 'LLM_ANSWER_QUESTION': {
      const settings = await getSettings();
      const result = await answerScreeningQuestion({
        apiKey: settings.geminiApiKey,
        model: settings.geminiModel || 'gemini-3.5-flash-lite',
        question: message.question,
        fieldType: message.fieldType,
        options: message.options,
        resumeText: settings.resume.text,
        profile: settings.profile,
        jobTitle: message.jobTitle,
        company: message.company,
      });
      return { ok: true, data: result };
    }

    case 'LLM_CUSTOMIZE_COVER_LETTER': {
      const settings = await getSettings();
      const result = await customizeCoverLetter({
        apiKey: settings.geminiApiKey,
        model: settings.geminiModel || 'gemini-3.5-flash-lite',
        template: message.template,
        resumeText: settings.resume.text,
        profile: settings.profile,
        job: message.job,
      });
      return { ok: true, data: result };
    }

    case 'OPEN_LINKEDIN_SEARCH': {
      const existing = await getTargetLinkedInTab();
      let tab: chrome.tabs.Tab | undefined;
      if (existing?.id) {
        tab = await chrome.tabs.update(existing.id, { url: message.url, active: true });
      } else {
        tab = await chrome.tabs.create({ url: message.url, active: true });
      }
      return { ok: true, data: { tabId: tab?.id, url: message.url } };
    }

    case 'START_RUN': {
      const settings = await getSettings();
      if (message.mode) {
        settings.automationMode = message.mode;
        await saveSettings(settings);
      }

      if (!settings.geminiApiKey.trim()) {
        return { ok: false, error: 'Please add your Gemini API key in Settings before starting.' };
      }

      const logs = await getLogs();
      const appliedToday = countAppliedToday(logs);
      if (appliedToday >= settings.targets.dailyCap) {
        const capped = await saveRunStatus(
          {
            phase: 'stopped',
            appliedToday,
            dailyCap: settings.targets.dailyCap,
            currentStepMessage: `Hard daily cap reached (${appliedToday}/${settings.targets.dailyCap}).`,
            pendingReview: null,
          },
          { level: 'warn', message: `Daily cap reached (${appliedToday}/${settings.targets.dailyCap}). Run blocked.` },
        );
        broadcast({ type: 'RUN_STATUS_CHANGED', status: capped });
        return { ok: false, error: `Daily cap reached (${appliedToday}/${settings.targets.dailyCap}).` };
      }

      let tab = await getTargetLinkedInTab();
      if (message.navigateToSearch || !tab) {
        const searchUrl = buildLinkedInSearchUrl(settings.targets);
        if (tab?.id) {
          tab = (await chrome.tabs.update(tab.id, { url: searchUrl, active: true })) ?? tab;
        } else {
          tab = await chrome.tabs.create({ url: searchUrl, active: true });
        }
        if (tab?.id) {
          await waitForTabComplete(tab.id);
          await new Promise((r) => setTimeout(r, 1500));
        }
      }

      if (!tab?.id) {
        return { ok: false, error: 'Could not open a LinkedIn Jobs tab.' };
      }

      await ensureContentScriptReady(tab.id);

      const appliedJobIds = logs
        .filter((l) => l.status === 'Applied' && l.jobId)
        .map((l) => l.jobId);

      const startingStatus = await saveRunStatus(
        {
          phase: 'scanning',
          currentStepMessage: 'Scanning LinkedIn Easy Apply results...',
          currentJob: null,
          processedThisRun: 0,
          appliedThisRun: 0,
          skippedThisRun: 0,
          needsReviewThisRun: 0,
          maxApplicationsThisRun: settings.targets.maxApplicationsPerRun,
          appliedToday,
          dailyCap: settings.targets.dailyCap,
          pendingReview: null,
          activeTabId: tab.id,
          activeTabUrl: tab.url ?? null,
        },
        {
          level: 'info',
          message: `Started run in ${settings.automationMode === 'dry-run' ? 'Dry Run' : settings.automationMode === 'review' ? 'Review & Pause' : 'Auto Apply'} mode (limit ${settings.targets.maxApplicationsPerRun}).`,
        },
      );
      broadcast({ type: 'RUN_STATUS_CHANGED', status: startingStatus });

      const csRes = await sendToContentScript(tab.id, {
        type: 'CS_START_AUTOMATION',
        settings,
        appliedJobIds,
        appliedToday,
      });

      if (!csRes.ok) {
        const errStatus = await saveRunStatus(
          { phase: 'error', currentStepMessage: csRes.error || 'Failed to start automation.' },
          { level: 'error', message: csRes.error || 'Failed to start automation on LinkedIn tab.' },
        );
        broadcast({ type: 'RUN_STATUS_CHANGED', status: errStatus });
        return csRes;
      }

      return { ok: true, data: startingStatus };
    }

    case 'STOP_RUN': {
      const current = await getRunStatus();
      const tab = await getTargetLinkedInTab(current.activeTabId);
      if (tab?.id) {
        await sendToContentScript(tab.id, { type: 'CS_STOP_AUTOMATION' });
      }
      const updated = await saveRunStatus(
        {
          phase: 'stopped',
          currentStepMessage: 'Stopped by user (emergency stop).',
          pendingReview: null,
        },
        { level: 'warn', message: 'Emergency stop triggered. Automation halted.' },
      );
      broadcast({ type: 'RUN_STATUS_CHANGED', status: updated });
      return { ok: true, data: updated };
    }

    case 'PAUSE_RUN': {
      const current = await getRunStatus();
      const tab = await getTargetLinkedInTab(current.activeTabId);
      if (tab?.id) {
        await sendToContentScript(tab.id, { type: 'CS_PAUSE_AUTOMATION' });
      }
      const updated = await saveRunStatus(
        { phase: 'paused_manual', currentStepMessage: 'Paused by user.' },
        { level: 'warn', message: 'Automation paused.' },
      );
      broadcast({ type: 'RUN_STATUS_CHANGED', status: updated });
      return { ok: true, data: updated };
    }

    case 'RESUME_RUN': {
      const current = await getRunStatus();
      const tab = await getTargetLinkedInTab(current.activeTabId);
      if (!tab?.id) return { ok: false, error: 'LinkedIn Jobs tab is not open.' };
      const res = await sendToContentScript(tab.id, {
        type: 'CS_RESUME_AUTOMATION',
        userAnswer: message.userAnswer,
      });
      if (res.ok) {
        const updated = await saveRunStatus(
          { phase: 'applying', currentStepMessage: 'Resuming automation...', pendingReview: null },
          { level: 'info', message: message.userAnswer ? 'Resumed with your provided answer.' : 'Resumed automation.' },
        );
        broadcast({ type: 'RUN_STATUS_CHANGED', status: updated });
      }
      return res;
    }

    case 'APPROVE_SUBMIT': {
      const current = await getRunStatus();
      const tab = await getTargetLinkedInTab(current.activeTabId);
      if (!tab?.id) return { ok: false, error: 'LinkedIn Jobs tab is not open.' };
      return sendToContentScript(tab.id, { type: 'CS_APPROVE_SUBMIT' });
    }

    case 'SKIP_CURRENT_JOB': {
      const current = await getRunStatus();
      const tab = await getTargetLinkedInTab(current.activeTabId);
      if (!tab?.id) return { ok: false, error: 'LinkedIn Jobs tab is not open.' };
      return sendToContentScript(tab.id, { type: 'CS_SKIP_JOB', reason: message.reason });
    }

    case 'EXPORT_CSV': {
      const logs = await getLogs();
      const csv = serializeLogsToCsv(logs);
      const stamp = new Date().toISOString().slice(0, 10);
      await triggerDownload(`applypilot-logs-${stamp}.csv`, csv, 'text/csv');
      return { ok: true, data: { count: logs.length } };
    }

    case 'EXPORT_JSON': {
      const logs = await getLogs();
      const json = serializeLogsToJson(logs);
      const stamp = new Date().toISOString().slice(0, 10);
      await triggerDownload(`applypilot-logs-${stamp}.json`, json, 'application/json');
      return { ok: true, data: { count: logs.length } };
    }

    default:
      return { ok: true };
  }
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  // Ignore broadcast messages meant for side panel
  if (message.type === 'RUN_STATUS_CHANGED' || message.type === 'LOGS_CHANGED') {
    return false;
  }

  handleMessage(message)
    .then((res) => sendResponse(res))
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });

  return true; // keep channel open for async response
});
