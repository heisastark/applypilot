import { useState, type ReactNode } from 'react';
import {
  Briefcase,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  FileText,
  KeyRound,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  User,
  Eye,
  EyeOff,
} from 'lucide-react';
import { renderCoverLetterTemplate } from '../../utils/profileMatcher.ts';
import type {
  ApplyPilotSettings,
  AutomationMode,
  DatePostedFilter,
  ProfileDetails,
  WorkMode,
} from '../../utils/types.ts';
import { formatBytes, sendMessage } from '../api.ts';

interface SettingsTabProps {
  settings: ApplyPilotSettings;
  onSave: (next: ApplyPilotSettings) => Promise<void>;
}

type SectionKey = 'ai' | 'targets' | 'resume' | 'profile' | 'cover';

function SectionCard({
  title,
  subtitle,
  icon: Icon,
  open,
  onToggle,
  children,
}: {
  title: string;
  subtitle: string;
  icon: typeof KeyRound;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition hover:bg-slate-50"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <Icon className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-xs font-semibold text-slate-900">{title}</h3>
            <p className="truncate text-[10px] text-slate-500">{subtitle}</p>
          </div>
        </div>
        {open ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
        )}
      </button>
      {open && <div className="space-y-3 border-t border-slate-100 p-3">{children}</div>}
    </section>
  );
}

const inputCls =
  'w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white';
const labelCls = 'mb-1 block text-[10px] font-semibold uppercase tracking-wide text-slate-500';

export function SettingsTab({ settings, onSave }: SettingsTabProps) {
  const [draft, setDraft] = useState<ApplyPilotSettings>(() => structuredClone(settings));
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    ai: true,
    targets: false,
    resume: false,
    profile: false,
    cover: false,
  });
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [testState, setTestState] = useState<{ loading: boolean; ok?: boolean; msg?: string }>({
    loading: false,
  });
  const [docFetchState, setDocFetchState] = useState<{ loading: boolean; msg?: string; ok?: boolean }>({
    loading: false,
  });

  // Form vs JSON editor for structured profile
  const [profileView, setProfileView] = useState<'form' | 'json'>('form');
  const [profileJsonText, setProfileJsonText] = useState('');
  const [profileJsonError, setProfileJsonError] = useState<string | null>(null);

  // Temporary inputs for skills map
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillYears, setNewSkillYears] = useState('2');

  const toggle = (key: SectionKey) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const handleSave = async () => {
    let next = draft;
    if (profileView === 'json' && profileJsonText.trim()) {
      try {
        const parsed = JSON.parse(profileJsonText) as ProfileDetails;
        next = { ...draft, profile: parsed };
        setProfileJsonError(null);
      } catch (err) {
        setProfileJsonError(err instanceof Error ? err.message : 'Invalid JSON');
        setOpenSections((p) => ({ ...p, profile: true }));
        return;
      }
    }
    setSaving(true);
    try {
      await onSave(next);
      setDraft(next);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const handleTestGemini = async () => {
    setTestState({ loading: true });
    const res = await sendMessage<{ ok: boolean; model: string; latencyMs: number }>({
      type: 'TEST_GEMINI',
      apiKey: draft.geminiApiKey,
      model: draft.geminiModel,
    });
    if (res.ok && res.data) {
      setTestState({
        loading: false,
        ok: true,
        msg: `Connected to ${res.data.model} (${res.data.latencyMs}ms)`,
      });
    } else {
      setTestState({ loading: false, ok: false, msg: res.error || 'Connection failed' });
    }
  };

  const handleResumeTextFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    setDraft((prev) => ({
      ...prev,
      resume: {
        ...prev.resume,
        text,
        textFileName: file.name,
        textUpdatedAt: new Date().toISOString(),
      },
    }));
  };

  const handleResumePdfFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 3.5 * 1024 * 1024) {
      alert('PDF is larger than 3.5 MB. Please use a compressed resume PDF to stay within Chrome local storage limits.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      setDraft((prev) => ({
        ...prev,
        resume: {
          ...prev.resume,
          pdfBase64: result,
          pdfFileName: file.name,
          pdfSizeBytes: file.size,
          pdfUpdatedAt: new Date().toISOString(),
        },
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleFetchGoogleDoc = async () => {
    setDocFetchState({ loading: true });
    const res = await sendMessage<{ text: string }>({
      type: 'FETCH_GOOGLE_DOC',
      url: draft.coverLetter.googleDocsUrl,
    });
    if (res.ok && res.data) {
      setDraft((prev) => ({
        ...prev,
        coverLetter: {
          ...prev.coverLetter,
          templateText: res.data!.text,
        },
      }));
      setDocFetchState({ loading: false, ok: true, msg: 'Fetched template from Google Docs.' });
    } else {
      setDocFetchState({
        loading: false,
        ok: false,
        msg: res.error || 'Could not fetch Google Doc.',
      });
    }
  };

  const toggleWorkMode = (mode: WorkMode) => {
    setDraft((prev) => {
      const exists = prev.targets.workModes.includes(mode);
      const nextModes = exists
        ? prev.targets.workModes.filter((m) => m !== mode)
        : [...prev.targets.workModes, mode];
      return {
        ...prev,
        targets: {
          ...prev.targets,
          workModes: nextModes.length > 0 ? nextModes : [mode],
        },
      };
    });
  };

  const updateCsvList = (
    field: 'roles' | 'locations' | 'blacklistedCompanies',
    raw: string,
  ) => {
    const items = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    setDraft((prev) => ({
      ...prev,
      targets: { ...prev.targets, [field]: items },
    }));
  };

  const addSkill = () => {
    const name = newSkillName.trim();
    const years = Number(newSkillYears);
    if (!name || Number.isNaN(years)) return;
    setDraft((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        skillsYears: { ...prev.profile.skillsYears, [name]: years },
      },
    }));
    setNewSkillName('');
    setNewSkillYears('2');
  };

  const removeSkill = (name: string) => {
    setDraft((prev) => {
      const copy = { ...prev.profile.skillsYears };
      delete copy[name];
      return { ...prev, profile: { ...prev.profile, skillsYears: copy } };
    });
  };

  const addExperience = () => {
    setDraft((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        experience: [
          ...prev.profile.experience,
          {
            id: `exp-${Date.now()}`,
            company: '',
            title: '',
            startDate: '',
            endDate: 'Present',
            current: true,
            location: prev.profile.currentLocation,
            highlights: '',
          },
        ],
      },
    }));
  };

  const switchProfileView = (target: 'form' | 'json') => {
    if (target === 'json') {
      setProfileJsonText(JSON.stringify(draft.profile, null, 2));
      setProfileJsonError(null);
      setProfileView('json');
      return;
    }
    try {
      const parsed = JSON.parse(profileJsonText) as ProfileDetails;
      setDraft((prev) => ({ ...prev, profile: parsed }));
      setProfileJsonError(null);
      setProfileView('form');
    } catch (err) {
      setProfileJsonError(err instanceof Error ? err.message : 'Invalid JSON syntax');
    }
  };

  return (
    <div className="space-y-2.5 p-3.5 pb-20">
      {/* 1. AI & Guardrails */}
      <SectionCard
        title="AI & Automation Mode"
        subtitle={draft.geminiApiKey ? `Key set · ${draft.geminiModel}` : 'Gemini API key required'}
        icon={KeyRound}
        open={openSections.ai}
        onToggle={() => toggle('ai')}
      >
        <div>
          <label className={labelCls}>Gemini API Key (stored locally)</label>
          <div className="flex gap-1.5">
            <div className="relative flex-1">
              <input
                type={showKey ? 'text' : 'password'}
                value={draft.geminiApiKey}
                onChange={(e) => setDraft({ ...draft, geminiApiKey: e.target.value })}
                placeholder="AIza..."
                className={`${inputCls} pr-8`}
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <button
              type="button"
              onClick={handleTestGemini}
              disabled={testState.loading || !draft.geminiApiKey.trim()}
              className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {testState.loading ? 'Testing...' : 'Test'}
            </button>
          </div>
          {testState.msg && (
            <p className={`mt-1 text-[10px] ${testState.ok ? 'text-emerald-700' : 'text-rose-600'}`}>
              {testState.msg}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={labelCls}>Gemini Model</label>
            <input
              type="text"
              list="applypilot-gemini-models"
              value={draft.geminiModel}
              onChange={(e) => setDraft({ ...draft, geminiModel: e.target.value })}
              className={inputCls}
            />
            <datalist id="applypilot-gemini-models">
              <option value="gemini-3.5-flash-lite" />
              <option value="gemini-3.5-flash" />
              <option value="gemini-2.5-flash" />
            </datalist>
          </div>
          <div>
            <label className={labelCls}>Default Mode</label>
            <select
              value={draft.automationMode}
              onChange={(e) =>
                setDraft({ ...draft, automationMode: e.target.value as AutomationMode })
              }
              className={inputCls}
            >
              <option value="dry-run">Dry Run</option>
              <option value="review">Review &amp; Pause</option>
              <option value="auto">Auto Apply</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={labelCls}>Match Threshold ({draft.matchThreshold})</label>
            <input
              type="range"
              min={30}
              max={95}
              value={draft.matchThreshold}
              onChange={(e) => setDraft({ ...draft, matchThreshold: Number(e.target.value) })}
              className="w-full accent-indigo-600"
            />
          </div>
          <div>
            <label className={labelCls}>
              Min AI Confidence ({Math.round(draft.minAnswerConfidence * 100)}%)
            </label>
            <input
              type="range"
              min={0.4}
              max={0.95}
              step={0.05}
              value={draft.minAnswerConfidence}
              onChange={(e) =>
                setDraft({ ...draft, minAnswerConfidence: Number(e.target.value) })
              }
              className="w-full accent-indigo-600"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={labelCls}>Min Delay (ms)</label>
            <input
              type="number"
              min={800}
              max={10000}
              step={100}
              value={draft.delayMinMs}
              onChange={(e) => setDraft({ ...draft, delayMinMs: Number(e.target.value) || 1500 })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Max Delay (ms)</label>
            <input
              type="number"
              min={1500}
              max={15000}
              step={100}
              value={draft.delayMaxMs}
              onChange={(e) => setDraft({ ...draft, delayMaxMs: Number(e.target.value) || 4500 })}
              className={inputCls}
            />
          </div>
        </div>
      </SectionCard>

      {/* 2. Job Search Targets */}
      <SectionCard
        title="Job Search Targets"
        subtitle={`${draft.targets.roles.length} roles · Max ${draft.targets.maxApplicationsPerRun}/run`}
        icon={Briefcase}
        open={openSections.targets}
        onToggle={() => toggle('targets')}
      >
        <div>
          <label className={labelCls}>Target Roles / Keywords (comma-separated)</label>
          <textarea
            rows={2}
            value={draft.targets.roles.join(', ')}
            onChange={(e) => updateCsvList('roles', e.target.value)}
            placeholder="Senior Software Engineer, Backend Engineer, Distributed Systems"
            className={inputCls}
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={labelCls}>Location(s)</label>
            <input
              type="text"
              value={draft.targets.locations.join(', ')}
              onChange={(e) => updateCsvList('locations', e.target.value)}
              placeholder="Bangalore"
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Date Posted</label>
            <select
              value={draft.targets.datePosted}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  targets: { ...draft.targets, datePosted: e.target.value as DatePostedFilter },
                })
              }
              className={inputCls}
            >
              <option value="any">Any time</option>
              <option value="24h">Past 24 hours</option>
              <option value="week">Past Week</option>
              <option value="month">Past Month</option>
            </select>
          </div>
        </div>

        <div>
          <label className={labelCls}>Work Mode</label>
          <div className="grid grid-cols-3 gap-1.5">
            {(['remote', 'hybrid', 'onsite'] as const).map((m) => {
              const active = draft.targets.workModes.includes(m);
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => toggleWorkMode(m)}
                  className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium capitalize transition ${
                    active
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  {m === 'onsite' ? 'On-site' : m}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className={labelCls}>Min Exp (yrs)</label>
            <input
              type="number"
              min={0}
              max={30}
              value={draft.targets.minExperienceYears}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  targets: { ...draft.targets, minExperienceYears: Number(e.target.value) || 0 },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Max / Run</label>
            <input
              type="number"
              min={1}
              max={50}
              value={draft.targets.maxApplicationsPerRun}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  targets: { ...draft.targets, maxApplicationsPerRun: Number(e.target.value) || 10 },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Daily Cap</label>
            <input
              type="number"
              min={1}
              max={100}
              value={draft.targets.dailyCap}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  targets: { ...draft.targets, dailyCap: Number(e.target.value) || 25 },
                })
              }
              className={inputCls}
            />
          </div>
        </div>

        <div>
          <label className={labelCls}>Blacklisted Companies (comma-separated)</label>
          <input
            type="text"
            value={draft.targets.blacklistedCompanies.join(', ')}
            onChange={(e) => updateCsvList('blacklistedCompanies', e.target.value)}
            placeholder="Company A, Company B"
            className={inputCls}
          />
        </div>
      </SectionCard>

      {/* 3. Resume Source */}
      <SectionCard
        title="Resume Source"
        subtitle={
          draft.resume.text
            ? `${draft.resume.textFileName || 'Cached text'}${draft.resume.pdfFileName ? ` + ${draft.resume.pdfFileName}` : ''}`
            : 'Load resume.md / .txt & optional PDF'
        }
        icon={FileText}
        open={openSections.resume}
        onToggle={() => toggle('resume')}
      >
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className={labelCls}>Resume Text / Markdown (cached locally)</label>
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-100">
              <Upload className="h-3 w-3" />
              Load .md / .txt
              <input
                type="file"
                accept=".md,.txt,.markdown,text/plain,text/markdown"
                className="hidden"
                onChange={(e) => void handleResumeTextFile(e.target.files?.[0])}
              />
            </label>
          </div>
          <textarea
            rows={6}
            value={draft.resume.text}
            onChange={(e) =>
              setDraft({
                ...draft,
                resume: {
                  ...draft.resume,
                  text: e.target.value,
                  textUpdatedAt: new Date().toISOString(),
                },
              })
            }
            placeholder="Paste your resume markdown/text here or load a local file..."
            className={`${inputCls} font-mono text-[11px]`}
          />
          {draft.resume.textFileName && (
            <p className="mt-1 text-[10px] text-slate-500">
              Loaded: {draft.resume.textFileName} ({draft.resume.text.length.toLocaleString()} chars)
            </p>
          )}
        </div>

        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-slate-700">Optional Resume PDF</p>
              <p className="truncate text-[10px] text-slate-500">
                {draft.resume.pdfFileName
                  ? `${draft.resume.pdfFileName} (${formatBytes(draft.resume.pdfSizeBytes)})`
                  : 'Used when LinkedIn shows a file upload field'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-slate-900 px-2 py-1 text-[10px] font-medium text-white hover:bg-slate-800">
                <Upload className="h-3 w-3" />
                {draft.resume.pdfFileName ? 'Replace' : 'Select PDF'}
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => void handleResumePdfFile(e.target.files?.[0])}
                />
              </label>
              {draft.resume.pdfFileName && (
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      resume: {
                        ...draft.resume,
                        pdfBase64: null,
                        pdfFileName: null,
                        pdfSizeBytes: 0,
                        pdfUpdatedAt: null,
                      },
                    })
                  }
                  className="rounded-md border border-slate-200 bg-white p-1 text-slate-500 hover:text-rose-600"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        </div>
      </SectionCard>

      {/* 4. Structured Profile & Experience */}
      <SectionCard
        title="Structured Profile & Experience"
        subtitle={
          draft.profile.fullName
            ? `${draft.profile.fullName} · ${Object.keys(draft.profile.skillsYears).length} skills`
            : 'Contact, skills (years), work history & standard answers'
        }
        icon={User}
        open={openSections.profile}
        onToggle={() => toggle('profile')}
      >
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => switchProfileView('form')}
            className={`rounded-md px-2 py-1 text-[10px] font-semibold ${
              profileView === 'form' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            Form
          </button>
          <button
            type="button"
            onClick={() => switchProfileView('json')}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold ${
              profileView === 'json' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            <Code2 className="h-3 w-3" />
            JSON
          </button>
        </div>

        {profileView === 'json' ? (
          <div>
            <textarea
              rows={14}
              value={profileJsonText}
              onChange={(e) => setProfileJsonText(e.target.value)}
              className={`${inputCls} font-mono text-[10px]`}
            />
            {profileJsonError && (
              <p className="mt-1 text-[10px] text-rose-600">{profileJsonError}</p>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {/* Contact */}
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2">
                <label className={labelCls}>Full Name</label>
                <input
                  type="text"
                  value={draft.profile.fullName}
                  onChange={(e) => {
                    const full = e.target.value;
                    const parts = full.trim().split(/\s+/);
                    setDraft({
                      ...draft,
                      profile: {
                        ...draft.profile,
                        fullName: full,
                        firstName: parts[0] || '',
                        lastName: parts.slice(1).join(' '),
                      },
                    });
                  }}
                  placeholder="Alex Rivera"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Email</label>
                <input
                  type="email"
                  value={draft.profile.email}
                  onChange={(e) =>
                    setDraft({ ...draft, profile: { ...draft.profile, email: e.target.value } })
                  }
                  placeholder="you@example.com"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Phone</label>
                <input
                  type="tel"
                  value={draft.profile.phone}
                  onChange={(e) =>
                    setDraft({ ...draft, profile: { ...draft.profile, phone: e.target.value } })
                  }
                  placeholder="9876543210"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Country Code</label>
                <input
                  type="text"
                  value={draft.profile.phoneCountryCode}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      profile: { ...draft.profile, phoneCountryCode: e.target.value },
                    })
                  }
                  placeholder="+91"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Current Location</label>
                <input
                  type="text"
                  value={draft.profile.currentLocation}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      profile: { ...draft.profile, currentLocation: e.target.value },
                    })
                  }
                  placeholder="Bangalore, India"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>City</label>
                <input
                  type="text"
                  value={draft.profile.city}
                  onChange={(e) =>
                    setDraft({ ...draft, profile: { ...draft.profile, city: e.target.value } })
                  }
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Country</label>
                <input
                  type="text"
                  value={draft.profile.country}
                  onChange={(e) =>
                    setDraft({ ...draft, profile: { ...draft.profile, country: e.target.value } })
                  }
                  className={inputCls}
                />
              </div>
              <div className="col-span-2">
                <label className={labelCls}>LinkedIn URL</label>
                <input
                  type="url"
                  value={draft.profile.linkedinUrl}
                  onChange={(e) =>
                    setDraft({ ...draft, profile: { ...draft.profile, linkedinUrl: e.target.value } })
                  }
                  placeholder="https://www.linkedin.com/in/..."
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>GitHub URL</label>
                <input
                  type="url"
                  value={draft.profile.githubUrl}
                  onChange={(e) =>
                    setDraft({ ...draft, profile: { ...draft.profile, githubUrl: e.target.value } })
                  }
                  placeholder="https://github.com/..."
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Portfolio URL</label>
                <input
                  type="url"
                  value={draft.profile.portfolioUrl}
                  onChange={(e) =>
                    setDraft({ ...draft, profile: { ...draft.profile, portfolioUrl: e.target.value } })
                  }
                  placeholder="https://..."
                  className={inputCls}
                />
              </div>
            </div>

            {/* Standard Answers */}
            <div className="space-y-2 border-t border-slate-100 pt-2.5">
              <p className="text-[11px] font-semibold text-slate-700">Standard Answers</p>
              <div className="grid grid-cols-2 gap-2">
                <div className="col-span-2">
                  <label className={labelCls}>Work Authorization</label>
                  <input
                    type="text"
                    value={draft.profile.standardAnswers.workAuthorization}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        profile: {
                          ...draft.profile,
                          standardAnswers: {
                            ...draft.profile.standardAnswers,
                            workAuthorization: e.target.value,
                          },
                        },
                      })
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Sponsorship Req.</label>
                  <select
                    value={draft.profile.standardAnswers.sponsorshipRequired}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        profile: {
                          ...draft.profile,
                          standardAnswers: {
                            ...draft.profile.standardAnswers,
                            sponsorshipRequired: e.target.value as 'Yes' | 'No',
                          },
                        },
                      })
                    }
                    className={inputCls}
                  >
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Notice Period</label>
                  <input
                    type="text"
                    value={draft.profile.standardAnswers.noticePeriod}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        profile: {
                          ...draft.profile,
                          standardAnswers: {
                            ...draft.profile.standardAnswers,
                            noticePeriod: e.target.value,
                          },
                        },
                      })
                    }
                    placeholder="30 days"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Current CTC</label>
                  <input
                    type="text"
                    value={draft.profile.standardAnswers.currentCtc}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        profile: {
                          ...draft.profile,
                          standardAnswers: {
                            ...draft.profile.standardAnswers,
                            currentCtc: e.target.value,
                          },
                        },
                      })
                    }
                    placeholder="e.g. 28 LPA"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Expected CTC</label>
                  <input
                    type="text"
                    value={draft.profile.standardAnswers.expectedCtc}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        profile: {
                          ...draft.profile,
                          standardAnswers: {
                            ...draft.profile.standardAnswers,
                            expectedCtc: e.target.value,
                          },
                        },
                      })
                    }
                    placeholder="e.g. 38 LPA"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Relocate?</label>
                  <select
                    value={draft.profile.standardAnswers.willingToRelocate}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        profile: {
                          ...draft.profile,
                          standardAnswers: {
                            ...draft.profile.standardAnswers,
                            willingToRelocate: e.target.value as 'Yes' | 'No' | 'Open to discussion',
                          },
                        },
                      })
                    }
                    className={inputCls}
                  >
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                    <option value="Open to discussion">Open to discussion</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Hybrid OK?</label>
                  <select
                    value={draft.profile.standardAnswers.willingForHybrid}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        profile: {
                          ...draft.profile,
                          standardAnswers: {
                            ...draft.profile.standardAnswers,
                            willingForHybrid: e.target.value as 'Yes' | 'No' | 'Open to discussion',
                          },
                        },
                      })
                    }
                    className={inputCls}
                  >
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                    <option value="Open to discussion">Open to discussion</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Total Exp (yrs)</label>
                  <input
                    type="number"
                    min={0}
                    max={40}
                    step={0.5}
                    value={draft.profile.standardAnswers.totalYearsExperience}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        profile: {
                          ...draft.profile,
                          standardAnswers: {
                            ...draft.profile.standardAnswers,
                            totalYearsExperience: Number(e.target.value) || 0,
                          },
                        },
                      })
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Education</label>
                  <input
                    type="text"
                    value={draft.profile.standardAnswers.highestEducation}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        profile: {
                          ...draft.profile,
                          standardAnswers: {
                            ...draft.profile.standardAnswers,
                            highestEducation: e.target.value,
                          },
                        },
                      })
                    }
                    className={inputCls}
                  />
                </div>
              </div>
            </div>

            {/* Skills Years */}
            <div className="space-y-2 border-t border-slate-100 pt-2.5">
              <p className="text-[11px] font-semibold text-slate-700">Years per Skill / Stack</p>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(draft.profile.skillsYears).map(([skill, yrs]) => (
                  <span
                    key={skill}
                    className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-700"
                  >
                    {skill}: <strong>{yrs}y</strong>
                    <button
                      type="button"
                      onClick={() => removeSkill(skill)}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newSkillName}
                  onChange={(e) => setNewSkillName(e.target.value)}
                  placeholder="Skill (e.g. Go, AWS)"
                  className={`${inputCls} flex-1`}
                />
                <input
                  type="number"
                  min={0}
                  max={30}
                  step={0.5}
                  value={newSkillYears}
                  onChange={(e) => setNewSkillYears(e.target.value)}
                  className={`${inputCls} w-16`}
                />
                <button
                  type="button"
                  onClick={addSkill}
                  className="inline-flex items-center rounded-lg bg-slate-900 px-2 text-white hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Work Experience */}
            <div className="space-y-2 border-t border-slate-100 pt-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold text-slate-700">Work Experience</p>
                <button
                  type="button"
                  onClick={addExperience}
                  className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  <Plus className="h-3 w-3" />
                  Add Role
                </button>
              </div>
              {draft.profile.experience.map((exp, idx) => (
                <div
                  key={exp.id}
                  className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold text-slate-500">Role #{idx + 1}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          profile: {
                            ...draft.profile,
                            experience: draft.profile.experience.filter((e) => e.id !== exp.id),
                          },
                        })
                      }
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={exp.company}
                      onChange={(e) => {
                        const copy = [...draft.profile.experience];
                        copy[idx] = { ...exp, company: e.target.value };
                        setDraft({ ...draft, profile: { ...draft.profile, experience: copy } });
                      }}
                      placeholder="Company"
                      className={inputCls}
                    />
                    <input
                      type="text"
                      value={exp.title}
                      onChange={(e) => {
                        const copy = [...draft.profile.experience];
                        copy[idx] = { ...exp, title: e.target.value };
                        setDraft({ ...draft, profile: { ...draft.profile, experience: copy } });
                      }}
                      placeholder="Title"
                      className={inputCls}
                    />
                    <input
                      type="text"
                      value={exp.startDate}
                      onChange={(e) => {
                        const copy = [...draft.profile.experience];
                        copy[idx] = { ...exp, startDate: e.target.value };
                        setDraft({ ...draft, profile: { ...draft.profile, experience: copy } });
                      }}
                      placeholder="Start (e.g. 2022-06)"
                      className={inputCls}
                    />
                    <input
                      type="text"
                      value={exp.endDate}
                      onChange={(e) => {
                        const copy = [...draft.profile.experience];
                        copy[idx] = { ...exp, endDate: e.target.value, current: /present/i.test(e.target.value) };
                        setDraft({ ...draft, profile: { ...draft.profile, experience: copy } });
                      }}
                      placeholder="End (or Present)"
                      className={inputCls}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </SectionCard>

      {/* 5. Cover Letter Template */}
      <SectionCard
        title="Cover Letter Template"
        subtitle={
          draft.coverLetter.exactReplacementOnly
            ? 'Exact {{COMPANY_NAME}} replacement only'
            : 'AI light tailoring enabled'
        }
        icon={FileText}
        open={openSections.cover}
        onToggle={() => toggle('cover')}
      >
        <div>
          <label className={labelCls}>Google Docs Link (optional, public view)</label>
          <div className="flex gap-1.5">
            <input
              type="url"
              value={draft.coverLetter.googleDocsUrl}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  coverLetter: { ...draft.coverLetter, googleDocsUrl: e.target.value },
                })
              }
              placeholder="https://docs.google.com/document/d/..."
              className={`${inputCls} flex-1`}
            />
            <button
              type="button"
              disabled={docFetchState.loading || !draft.coverLetter.googleDocsUrl.trim()}
              onClick={handleFetchGoogleDoc}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${docFetchState.loading ? 'animate-spin' : ''}`} />
              Fetch
            </button>
          </div>
          {docFetchState.msg && (
            <p className={`mt-1 text-[10px] ${docFetchState.ok ? 'text-emerald-700' : 'text-rose-600'}`}>
              {docFetchState.msg}
            </p>
          )}
        </div>

        <div>
          <label className={labelCls}>
            Template Text (supports {'{{COMPANY_NAME}}'} &amp; {'{{ROLE_TITLE}}'})
          </label>
          <textarea
            rows={5}
            value={draft.coverLetter.templateText}
            onChange={(e) =>
              setDraft({
                ...draft,
                coverLetter: { ...draft.coverLetter, templateText: e.target.value },
              })
            }
            className={inputCls}
          />
        </div>

        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
          <input
            type="checkbox"
            checked={draft.coverLetter.exactReplacementOnly}
            onChange={(e) =>
              setDraft({
                ...draft,
                coverLetter: { ...draft.coverLetter, exactReplacementOnly: e.target.checked },
              })
            }
            className="mt-0.5 accent-indigo-600"
          />
          <div className="text-[11px]">
            <p className="font-semibold text-slate-800">Keep exact wording</p>
            <p className="text-[10px] text-slate-500">
              Only replace {'{{COMPANY_NAME}}'} and {'{{ROLE_TITLE}}'} — never rewrite with AI.
            </p>
          </div>
        </label>

        <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 p-2">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-indigo-700">
            Preview (Acme Corp · Senior Backend Engineer)
          </p>
          <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap font-sans text-[10px] leading-relaxed text-slate-700">
            {renderCoverLetterTemplate(draft.coverLetter, 'Acme Corp', 'Senior Backend Engineer')}
          </pre>
        </div>
      </SectionCard>

      {/* Sticky Save Bar */}
      <div className="fixed right-0 bottom-0 left-0 border-t border-slate-200 bg-white/95 p-2.5 backdrop-blur">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:bg-indigo-400"
        >
          {savedNotice ? (
            <>
              <Check className="h-3.5 w-3.5" />
              Settings Saved Locally
            </>
          ) : (
            <>
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save All Settings'}
            </>
          )}
        </button>
      </div>
    </div>
  );
}
