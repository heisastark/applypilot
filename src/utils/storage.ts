import type {
  ActivityEvent,
  ApplicationLogEntry,
  ApplyPilotSettings,
  DatePostedFilter,
  JobSearchTargets,
  RunStatus,
  WorkMode,
} from './types.ts';

export const STORAGE_KEYS = {
  SETTINGS: 'applypilot_settings_v1',
  LOGS: 'applypilot_logs_v1',
  RUN_STATUS: 'applypilot_run_status_v1',
} as const;

export const DEFAULT_SETTINGS: ApplyPilotSettings = {
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  matchThreshold: 70,
  minAnswerConfidence: 0.7,
  automationMode: 'review',
  delayMinMs: 1500,
  delayMaxMs: 4500,
  targets: {
    roles: [
      'Senior Software Engineer',
      'Backend Engineer',
      'Distributed Systems',
      'Cloud Infrastructure',
      'Full Stack',
    ],
    locations: ['Bangalore'],
    workModes: ['remote', 'hybrid'],
    minExperienceYears: 3,
    datePosted: 'week',
    blacklistedCompanies: [],
    maxApplicationsPerRun: 10,
    dailyCap: 25,
  },
  resume: {
    text: '',
    textFileName: '',
    textUpdatedAt: null,
    pdfBase64: null,
    pdfFileName: null,
    pdfSizeBytes: 0,
    pdfUpdatedAt: null,
  },
  profile: {
    fullName: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    phoneCountryCode: '+91',
    linkedinUrl: '',
    githubUrl: '',
    portfolioUrl: '',
    currentLocation: 'Bangalore, India',
    city: 'Bangalore',
    state: 'Karnataka',
    country: 'India',
    headline: '',
    experience: [],
    skillsYears: {
      Java: 4,
      Python: 3,
      'Distributed Systems': 5,
      Kubernetes: 3,
      Azure: 2,
      'C#': 2,
    },
    standardAnswers: {
      workAuthorization: 'Yes, authorized to work',
      sponsorshipRequired: 'No',
      noticePeriod: '30 days',
      currentCtc: '',
      expectedCtc: '',
      willingToRelocate: 'Open to discussion',
      willingForHybrid: 'Yes',
      totalYearsExperience: 5,
      highestEducation: "Bachelor's Degree in Computer Science",
      languages: 'English',
    },
  },
  coverLetter: {
    sourceType: 'template',
    googleDocsUrl: '',
    templateText: `Dear Hiring Team at {{COMPANY_NAME}},

I am excited to apply for the {{ROLE_TITLE}} role at {{COMPANY_NAME}}. With hands-on experience designing and scaling distributed backend systems and cloud infrastructure, I would love to bring my engineering background to your team.

Please find my resume attached. I look forward to the opportunity to discuss how I can contribute to {{COMPANY_NAME}}.

Best regards,`,
    exactReplacementOnly: true,
  },
};

export function createInitialRunStatus(settings?: ApplyPilotSettings): RunStatus {
  return {
    phase: 'idle',
    currentStepMessage: 'Ready to scan LinkedIn Easy Apply jobs.',
    currentJob: null,
    processedThisRun: 0,
    appliedThisRun: 0,
    skippedThisRun: 0,
    needsReviewThisRun: 0,
    maxApplicationsThisRun: settings?.targets.maxApplicationsPerRun ?? 10,
    appliedToday: 0,
    dailyCap: settings?.targets.dailyCap ?? 25,
    lastUpdated: new Date().toISOString(),
    pendingReview: null,
    recentEvents: [],
    activeTabId: null,
    activeTabUrl: null,
  };
}

function deepMergeSettings(partial?: Partial<ApplyPilotSettings>): ApplyPilotSettings {
  if (!partial) return structuredClone(DEFAULT_SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...partial,
    targets: {
      ...DEFAULT_SETTINGS.targets,
      ...(partial.targets ?? {}),
    },
    resume: {
      ...DEFAULT_SETTINGS.resume,
      ...(partial.resume ?? {}),
    },
    profile: {
      ...DEFAULT_SETTINGS.profile,
      ...(partial.profile ?? {}),
      skillsYears: {
        ...(partial.profile?.skillsYears ?? DEFAULT_SETTINGS.profile.skillsYears),
      },
      standardAnswers: {
        ...DEFAULT_SETTINGS.profile.standardAnswers,
        ...(partial.profile?.standardAnswers ?? {}),
      },
      experience: Array.isArray(partial.profile?.experience)
        ? partial.profile.experience
        : DEFAULT_SETTINGS.profile.experience,
    },
    coverLetter: {
      ...DEFAULT_SETTINGS.coverLetter,
      ...(partial.coverLetter ?? {}),
    },
  };
}

const MIGRATION_KEY = 'applypilot_migrated_model_35_flash_lite';

export async function getSettings(): Promise<ApplyPilotSettings> {
  const result = await chrome.storage.local.get([STORAGE_KEYS.SETTINGS, MIGRATION_KEY]);
  const merged = deepMergeSettings(result[STORAGE_KEYS.SETTINGS] as Partial<ApplyPilotSettings> | undefined);
  if (!result[MIGRATION_KEY] && merged.geminiModel === 'gemini-2.5-flash') {
    merged.geminiModel = DEFAULT_SETTINGS.geminiModel;
    await chrome.storage.local.set({
      [STORAGE_KEYS.SETTINGS]: merged,
      [MIGRATION_KEY]: true,
    });
  }
  return merged;
}

export async function saveSettings(settings: ApplyPilotSettings): Promise<ApplyPilotSettings> {
  const merged = deepMergeSettings(settings);
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: merged });
  return merged;
}

export async function getLogs(): Promise<ApplicationLogEntry[]> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.LOGS);
  const logs = result[STORAGE_KEYS.LOGS];
  return Array.isArray(logs) ? (logs as ApplicationLogEntry[]) : [];
}

export async function addLogEntry(entry: ApplicationLogEntry): Promise<ApplicationLogEntry[]> {
  const logs = await getLogs();
  const next = [entry, ...logs.filter((l) => !(l.jobId === entry.jobId && l.status === entry.status && entry.jobId))];
  // Cap at 1,500 entries to stay well within chrome.storage.local limits
  const trimmed = next.slice(0, 1500);
  await chrome.storage.local.set({ [STORAGE_KEYS.LOGS]: trimmed });
  return trimmed;
}

export async function clearLogs(): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.LOGS]: [] });
}

export async function getRunStatus(): Promise<RunStatus> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.RUN_STATUS);
  const existing = result[STORAGE_KEYS.RUN_STATUS] as RunStatus | undefined;
  if (!existing) {
    const settings = await getSettings();
    const logs = await getLogs();
    const init = createInitialRunStatus(settings);
    init.appliedToday = countAppliedToday(logs);
    return init;
  }
  return existing;
}

export async function saveRunStatus(
  patch: Partial<RunStatus>,
  event?: Omit<ActivityEvent, 'id' | 'timestamp'>,
): Promise<RunStatus> {
  const current = await getRunStatus();
  const nextEvents = event
    ? [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date().toISOString(),
          ...event,
        },
        ...current.recentEvents,
      ].slice(0, 80)
    : current.recentEvents;

  const updated: RunStatus = {
    ...current,
    ...patch,
    lastUpdated: new Date().toISOString(),
    recentEvents: nextEvents,
  };
  await chrome.storage.local.set({ [STORAGE_KEYS.RUN_STATUS]: updated });
  return updated;
}

export function isSameLocalDay(isoA: string, isoB: string): boolean {
  const a = new Date(isoA);
  const b = new Date(isoB);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function countAppliedToday(logs: ApplicationLogEntry[]): number {
  const nowIso = new Date().toISOString();
  return logs.filter((entry) => entry.status === 'Applied' && isSameLocalDay(entry.timestamp, nowIso)).length;
}

export function computeLogStats(logs: ApplicationLogEntry[]) {
  const nowIso = new Date().toISOString();
  let appliedToday = 0;
  let totalApplied = 0;
  let skipped = 0;
  let needsReview = 0;
  let failed = 0;

  for (const log of logs) {
    if (log.status === 'Applied') {
      totalApplied += 1;
      if (isSameLocalDay(log.timestamp, nowIso)) appliedToday += 1;
    } else if (log.status === 'Skipped') {
      skipped += 1;
    } else if (log.status === 'Needs Review') {
      needsReview += 1;
    } else if (log.status === 'Failed') {
      failed += 1;
    }
  }

  return { appliedToday, totalApplied, skipped, needsReview, failed, total: logs.length };
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '').replace(/\r?\n/g, ' ');
  if (/[",]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeLogsToCsv(logs: ApplicationLogEntry[]): string {
  const headers = [
    'timestamp',
    'jobId',
    'company',
    'title',
    'location',
    'url',
    'matchScore',
    'matchReason',
    'status',
    'mode',
    'coverLetterUsed',
    'qaHistory',
    'note',
  ];

  const rows = logs.map((log) => {
    const qaSerialized = log.qaHistory
      .map((qa) => `[${qa.source}|${Math.round(qa.confidence * 100)}%] ${qa.question} => ${qa.answer}`)
      .join(' || ');

    return [
      log.timestamp,
      log.jobId,
      log.company,
      log.title,
      log.location,
      log.url,
      log.matchScore ?? '',
      log.matchReason,
      log.status,
      log.mode,
      log.coverLetterUsed,
      qaSerialized,
      log.note ?? '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}

export function serializeLogsToJson(logs: ApplicationLogEntry[]): string {
  return JSON.stringify(logs, null, 2);
}

export function buildLinkedInSearchUrl(targets: JobSearchTargets): string {
  const params = new URLSearchParams();
  // Combine role keywords with OR for LinkedIn search syntax when multiple are configured
  const cleanedRoles = targets.roles.map((r) => r.trim()).filter(Boolean);
  if (cleanedRoles.length === 1) {
    params.set('keywords', cleanedRoles[0]);
  } else if (cleanedRoles.length > 1) {
    params.set('keywords', cleanedRoles.slice(0, 5).map((r) => `"${r}"`).join(' OR '));
  }

  const location = targets.locations.map((l) => l.trim()).find(Boolean);
  if (location) {
    params.set('location', location);
  }

  // Easy Apply filter
  params.set('f_AL', 'true');

  // Date posted filter
  const dateMap: Record<DatePostedFilter, string | null> = {
    any: null,
    '24h': 'r86400',
    week: 'r604800',
    month: 'r2592000',
  };
  const tpr = dateMap[targets.datePosted];
  if (tpr) params.set('f_TPR', tpr);

  // Work mode filter (1=On-site, 2=Remote, 3=Hybrid)
  const wtMap: Record<WorkMode, string> = {
    onsite: '1',
    remote: '2',
    hybrid: '3',
  };
  const wtValues = targets.workModes.map((m) => wtMap[m]).filter(Boolean);
  if (wtValues.length > 0 && wtValues.length < 3) {
    params.set('f_WT', wtValues.join(','));
  }

  // Sort by most recent
  params.set('sortBy', 'DD');

  return `https://www.linkedin.com/jobs/search/?${params.toString()}`;
}

export async function triggerDownload(filename: string, content: string, mimeType: string): Promise<void> {
  const encoded = `data:${mimeType};charset=utf-8,${encodeURIComponent(content)}`;
  if (typeof chrome !== 'undefined' && chrome.downloads?.download) {
    await chrome.downloads.download({
      url: encoded,
      filename,
      saveAs: true,
    });
    return;
  }

  // Fallback for preview environments without chrome.downloads
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
