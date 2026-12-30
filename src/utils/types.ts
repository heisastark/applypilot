export type AutomationMode = 'dry-run' | 'review' | 'auto';

export type WorkMode = 'remote' | 'hybrid' | 'onsite';

export type DatePostedFilter = 'any' | '24h' | 'week' | 'month';

export type ApplicationStatus = 'Applied' | 'Skipped' | 'Needs Review' | 'Failed';

export type RunPhase =
  | 'idle'
  | 'scanning'
  | 'scoring'
  | 'applying'
  | 'awaiting_review'
  | 'paused_user_input'
  | 'paused_captcha'
  | 'paused_manual'
  | 'stopped'
  | 'completed'
  | 'error';

export type QuestionFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'multiselect'
  | 'date'
  | 'unknown';

export interface WorkExperience {
  id: string;
  company: string;
  title: string;
  startDate: string; // e.g. "2022-06" or "Jun 2022"
  endDate: string; // e.g. "Present" or "2024-03"
  current?: boolean;
  location?: string;
  highlights?: string;
}

export interface StandardAnswers {
  workAuthorization: string; // e.g. "Authorized to work in India"
  sponsorshipRequired: 'Yes' | 'No';
  noticePeriod: string; // e.g. "30 days"
  currentCtc: string; // e.g. "28 LPA"
  expectedCtc: string; // e.g. "38 LPA"
  willingToRelocate: 'Yes' | 'No' | 'Open to discussion';
  willingForHybrid: 'Yes' | 'No' | 'Open to discussion';
  totalYearsExperience: number;
  highestEducation: string; // e.g. "B.Tech in Computer Science"
  languages: string; // e.g. "English (Fluent)"
}

export interface ProfileDetails {
  fullName: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  phoneCountryCode: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  currentLocation: string;
  city: string;
  state: string;
  country: string;
  headline?: string;
  experience: WorkExperience[];
  skillsYears: Record<string, number>;
  standardAnswers: StandardAnswers;
}

export interface JobSearchTargets {
  roles: string[];
  locations: string[];
  workModes: WorkMode[];
  minExperienceYears: number;
  datePosted: DatePostedFilter;
  blacklistedCompanies: string[];
  maxApplicationsPerRun: number;
  dailyCap: number;
}

export interface ResumeCache {
  text: string;
  textFileName: string;
  textUpdatedAt: string | null;
  pdfBase64: string | null;
  pdfFileName: string | null;
  pdfSizeBytes: number;
  pdfUpdatedAt: string | null;
}

export interface CoverLetterConfig {
  sourceType: 'template' | 'google-docs';
  googleDocsUrl: string;
  templateText: string;
  exactReplacementOnly: boolean;
}

export interface ApplyPilotSettings {
  geminiApiKey: string;
  geminiModel: string;
  matchThreshold: number; // 0-100
  minAnswerConfidence: number; // 0-1
  automationMode: AutomationMode;
  delayMinMs: number;
  delayMaxMs: number;
  targets: JobSearchTargets;
  resume: ResumeCache;
  profile: ProfileDetails;
  coverLetter: CoverLetterConfig;
}

export interface QAEntry {
  question: string;
  fieldType: QuestionFieldType;
  options?: string[];
  answer: string;
  confidence: number;
  source: 'profile' | 'cover_letter' | 'ai' | 'user';
  needsHumanReview?: boolean;
}

export interface ApplicationLogEntry {
  id: string;
  timestamp: string;
  jobId: string;
  company: string;
  title: string;
  location: string;
  url: string;
  matchScore: number | null;
  matchReason: string;
  status: ApplicationStatus;
  mode: AutomationMode;
  coverLetterUsed: string;
  qaHistory: QAEntry[];
  note?: string;
}

export interface PendingReviewState {
  jobId: string;
  title: string;
  company: string;
  location: string;
  url: string;
  matchScore: number | null;
  matchReason: string;
  qaHistory: QAEntry[];
  reason: 'review_mode' | 'low_confidence' | 'sensitive_field' | 'validation_error' | 'captcha';
  blockingQuestion?: string;
  blockingOptions?: string[];
  blockingFieldType?: QuestionFieldType;
  blockingConfidence?: number;
  message: string;
}

export interface ActivityEvent {
  id: string;
  timestamp: string;
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

export interface RunStatus {
  phase: RunPhase;
  currentStepMessage: string;
  currentJob: {
    jobId: string;
    title: string;
    company: string;
    location: string;
    url: string;
    matchScore: number | null;
    matchReason?: string;
  } | null;
  processedThisRun: number;
  appliedThisRun: number;
  skippedThisRun: number;
  needsReviewThisRun: number;
  maxApplicationsThisRun: number;
  appliedToday: number;
  dailyCap: number;
  lastUpdated: string;
  pendingReview: PendingReviewState | null;
  recentEvents: ActivityEvent[];
  activeTabId: number | null;
  activeTabUrl: string | null;
}

export interface MatchScoreResult {
  score: number;
  reason: string;
  matchedSkills: string[];
  missingSkills: string[];
}

export interface ScreeningAnswerResult {
  answer: string;
  confidence: number;
  needsHumanReview: boolean;
  reasoning?: string;
}

export interface ExtractedJob {
  jobId: string;
  title: string;
  company: string;
  location: string;
  url: string;
  description: string;
  isEasyApply: boolean;
  alreadyApplied: boolean;
}

// Runtime message contracts between Side Panel <-> Background Service Worker <-> Content Script
export type ExtensionMessage =
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: ApplyPilotSettings }
  | { type: 'GET_LOGS' }
  | { type: 'ADD_LOG'; entry: ApplicationLogEntry }
  | { type: 'CLEAR_LOGS' }
  | { type: 'GET_RUN_STATUS' }
  | { type: 'UPDATE_RUN_STATUS'; status: Partial<RunStatus>; event?: Omit<ActivityEvent, 'id' | 'timestamp'> }
  | { type: 'START_RUN'; mode?: AutomationMode; navigateToSearch?: boolean }
  | { type: 'STOP_RUN' }
  | { type: 'PAUSE_RUN' }
  | { type: 'RESUME_RUN'; userAnswer?: string }
  | { type: 'APPROVE_SUBMIT' }
  | { type: 'SKIP_CURRENT_JOB'; reason?: string }
  | { type: 'TEST_GEMINI'; apiKey?: string; model?: string }
  | { type: 'FETCH_GOOGLE_DOC'; url: string }
  | { type: 'LLM_SCORE_JOB'; job: ExtractedJob }
  | {
      type: 'LLM_ANSWER_QUESTION';
      question: string;
      fieldType: QuestionFieldType;
      options?: string[];
      jobTitle?: string;
      company?: string;
    }
  | {
      type: 'LLM_CUSTOMIZE_COVER_LETTER';
      template: string;
      job: ExtractedJob;
    }
  | { type: 'OPEN_LINKEDIN_SEARCH'; url: string }
  | { type: 'EXPORT_CSV' }
  | { type: 'EXPORT_JSON' }
  // Messages forwarded directly to content script
  | { type: 'CS_START_AUTOMATION'; settings: ApplyPilotSettings; appliedJobIds: string[]; appliedToday: number }
  | { type: 'CS_STOP_AUTOMATION' }
  | { type: 'CS_PAUSE_AUTOMATION' }
  | { type: 'CS_RESUME_AUTOMATION'; userAnswer?: string }
  | { type: 'CS_APPROVE_SUBMIT' }
  | { type: 'CS_SKIP_JOB'; reason?: string }
  | { type: 'CS_PING' }
  // Broadcast events pushed from background to side panel
  | { type: 'RUN_STATUS_CHANGED'; status: RunStatus }
  | { type: 'LOGS_CHANGED'; logs: ApplicationLogEntry[] };

export interface MessageResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}
