import type {
  ExtractedJob,
  MatchScoreResult,
  ProfileDetails,
  QuestionFieldType,
  ScreeningAnswerResult,
} from './types.ts';

const GEMINI_ENDPOINT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_MODEL = DEFAULT_GEMINI_MODEL;

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
    finishReason?: string;
  }>;
  error?: {
    message?: string;
    code?: number;
    status?: string;
  };
}

function extractJsonObject<T>(rawText: string): T {
  const trimmed = rawText.trim();
  // Strip markdown code fences if Gemini ever wraps JSON despite responseMimeType
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as T;
    }
    throw new Error(`Gemini returned invalid JSON: ${trimmed.slice(0, 180)}`);
  }
}

async function callGeminiJson<T>(options: {
  apiKey: string;
  model?: string;
  systemInstruction: string;
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
}): Promise<T> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new Error('Gemini API key is missing. Add it in Settings -> AI & Guardrails.');
  }

  const model = (options.model || DEFAULT_MODEL).trim().replace(/^models\//, '');
  const url = `${GEMINI_ENDPOINT_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 25000);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: options.systemInstruction }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: options.prompt }],
          },
        ],
        generationConfig: {
          temperature: options.temperature ?? 0.1,
          maxOutputTokens: options.maxOutputTokens ?? 1024,
          responseMimeType: 'application/json',
        },
      }),
      signal: controller.signal,
    });

    const payload = (await response.json()) as GeminiResponse;

    if (!response.ok || payload.error) {
      const msg = payload.error?.message || `HTTP ${response.status} from Gemini API`;
      throw new Error(msg);
    }

    const text = payload.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    if (!text) {
      throw new Error(`Gemini returned an empty response (finishReason: ${payload.candidates?.[0]?.finishReason ?? 'unknown'}).`);
    }

    return extractJsonObject<T>(text);
  } finally {
    clearTimeout(timer);
  }
}

export async function testGeminiConnection(apiKey: string, model = DEFAULT_MODEL): Promise<{ ok: boolean; model: string; latencyMs: number }> {
  const started = Date.now();
  const res = await callGeminiJson<{ status: string }>({
    apiKey,
    model,
    systemInstruction: 'Return strictly {"status":"ok"} as JSON.',
    prompt: 'Ping test.',
    temperature: 0,
    maxOutputTokens: 32,
    timeoutMs: 12000,
  });
  if (!res || typeof res.status !== 'string') {
    throw new Error('Unexpected response format from Gemini.');
  }
  return { ok: true, model, latencyMs: Date.now() - started };
}

function summarizeProfileForPrompt(profile: ProfileDetails): string {
  const compact = {
    fullName: profile.fullName,
    currentLocation: profile.currentLocation,
    city: profile.city,
    country: profile.country,
    linkedinUrl: profile.linkedinUrl,
    githubUrl: profile.githubUrl,
    portfolioUrl: profile.portfolioUrl,
    experience: profile.experience.map((e) => ({
      company: e.company,
      title: e.title,
      startDate: e.startDate,
      endDate: e.current ? 'Present' : e.endDate,
      location: e.location,
      highlights: e.highlights?.slice(0, 400),
    })),
    skillsYears: profile.skillsYears,
    standardAnswers: profile.standardAnswers,
  };
  return JSON.stringify(compact, null, 2);
}

export async function scoreJobMatch(params: {
  apiKey: string;
  model?: string;
  resumeText: string;
  profile: ProfileDetails;
  job: ExtractedJob;
}): Promise<MatchScoreResult> {
  const { apiKey, model, resumeText, profile, job } = params;

  const systemInstruction = `You are a precise technical recruiter evaluating how well a candidate fits a job description.
Base your score strictly on facts in the candidate's resume and structured profile. Do NOT invent experience or skills.
Return ONLY valid JSON with this exact shape:
{
  "score": number (integer 0 to 100),
  "reason": string (concise 1-line explanation under 160 chars),
  "matchedSkills": string[] (up to 6 key matches),
  "missingSkills": string[] (up to 4 notable gaps)
}`;

  const prompt = `CANDIDATE RESUME:
${(resumeText || 'No resume text provided.').slice(0, 12000)}

STRUCTURED PROFILE:
${summarizeProfileForPrompt(profile)}

JOB POSTING:
Title: ${job.title}
Company: ${job.company}
Location: ${job.location}
Description:
${job.description.slice(0, 10000)}

Score this candidate (0-100) for this role based on role seniority, core tech stack, domain relevance, and location/work fit.`;

  const raw = await callGeminiJson<Partial<MatchScoreResult>>({
    apiKey,
    model,
    systemInstruction,
    prompt,
    temperature: 0.1,
    maxOutputTokens: 512,
  });

  const scoreNum = Math.max(0, Math.min(100, Math.round(Number(raw.score) || 0)));
  return {
    score: scoreNum,
    reason: String(raw.reason || 'Evaluated against resume and structured profile.').slice(0, 220),
    matchedSkills: Array.isArray(raw.matchedSkills) ? raw.matchedSkills.slice(0, 8).map(String) : [],
    missingSkills: Array.isArray(raw.missingSkills) ? raw.missingSkills.slice(0, 6).map(String) : [],
  };
}

export async function answerScreeningQuestion(params: {
  apiKey: string;
  model?: string;
  question: string;
  fieldType: QuestionFieldType;
  options?: string[];
  resumeText: string;
  profile: ProfileDetails;
  jobTitle?: string;
  company?: string;
}): Promise<ScreeningAnswerResult> {
  const { apiKey, model, question, fieldType, options, resumeText, profile, jobTitle, company } = params;

  const systemInstruction = `You are an honest, accurate job application assistant completing a LinkedIn Easy Apply screening form.
CRITICAL ANTI-HALLUCINATION RULES:
1. Answer strictly from the provided resume and structured profile. NEVER invent credentials, degrees, employers, certifications, salaries, citizenship, visas, or years of experience not supported by the data.
2. If fieldType is "number", return ONLY a plain numeric string (e.g. "3", "0", "4"). If exact years aren't listed, estimate conservatively ONLY if clearly derivable from work dates; otherwise lower confidence below 0.6 and set needsHumanReview=true.
3. If options are provided (for radio, select, or checkbox), "answer" MUST match one of the provided options verbatim (or for multiselect, comma-separated exact option strings).
4. If the question asks for sensitive/demographic/legal info not present in profile (e.g. SSN, passport, DOB, race, gender, veteran status, disability, exact expected salary when blank, criminal record, non-compete clauses), set confidence <= 0.4, needsHumanReview=true, and answer="".
5. Be honest about missing skills (e.g. "0" years or "No" when clearly absent), while keeping confidence high only when clearly supported.

Return ONLY valid JSON:
{
  "answer": string,
  "confidence": number (0.0 to 1.0),
  "needsHumanReview": boolean,
  "reasoning": string (brief 1-sentence justification)
}`;

  const prompt = `JOB CONTEXT:
Role: ${jobTitle || 'Unknown'}
Company: ${company || 'Unknown'}

QUESTION:
${question}

FIELD TYPE: ${fieldType}
OPTIONS: ${options && options.length > 0 ? JSON.stringify(options) : 'None (free-form input)'}

CANDIDATE PROFILE:
${summarizeProfileForPrompt(profile)}

CANDIDATE RESUME:
${(resumeText || 'No resume text provided.').slice(0, 10000)}`;

  const raw = await callGeminiJson<Partial<ScreeningAnswerResult>>({
    apiKey,
    model,
    systemInstruction,
    prompt,
    temperature: 0.05,
    maxOutputTokens: 384,
  });

  let answer = raw.answer !== undefined && raw.answer !== null ? String(raw.answer).trim() : '';
  let confidence = Number(raw.confidence);
  if (Number.isNaN(confidence)) confidence = 0.5;
  confidence = Math.max(0, Math.min(1, confidence));

  // If options were supplied, verify exact or case-insensitive match
  if (options && options.length > 0 && answer) {
    const exact = options.find((o) => o === answer);
    if (!exact) {
      const ci = options.find((o) => o.trim().toLowerCase() === answer.toLowerCase());
      if (ci) {
        answer = ci;
      } else {
        const partial = options.find(
          (o) =>
            o.toLowerCase().includes(answer.toLowerCase()) ||
            answer.toLowerCase().includes(o.toLowerCase()),
        );
        if (partial) {
          answer = partial;
          confidence = Math.min(confidence, 0.78);
        } else {
          confidence = Math.min(confidence, 0.35);
        }
      }
    }
  }

  return {
    answer,
    confidence,
    needsHumanReview: Boolean(raw.needsHumanReview) || confidence < 0.7,
    reasoning: raw.reasoning ? String(raw.reasoning).slice(0, 200) : undefined,
  };
}

export async function customizeCoverLetter(params: {
  apiKey: string;
  model?: string;
  template: string;
  resumeText: string;
  profile: ProfileDetails;
  job: ExtractedJob;
}): Promise<{ text: string }> {
  const { apiKey, model, template, resumeText, profile, job } = params;
  const base = template
    .replace(/\{\{\s*COMPANY_NAME\s*\}\}/gi, job.company || 'your team')
    .replace(/\{\{\s*ROLE_TITLE\s*\}\}/gi, job.title || 'this role');

  const systemInstruction = `Lightly tailor the given cover letter template to the target job using ONLY facts from the resume and profile.
Keep the user's tone, structure, and length very close to the template. Do NOT fabricate skills or achievements.
Return ONLY valid JSON: { "text": string }`;

  const prompt = `TEMPLATE:
${base}

JOB:
Title: ${job.title}
Company: ${job.company}
Description snippet: ${job.description.slice(0, 4500)}

PROFILE:
${summarizeProfileForPrompt(profile)}

RESUME:
${resumeText.slice(0, 6000)}`;

  const res = await callGeminiJson<{ text: string }>({
    apiKey,
    model,
    systemInstruction,
    prompt,
    temperature: 0.2,
    maxOutputTokens: 1024,
  });

  return { text: String(res.text || base).trim() };
}

export function extractGoogleDocId(url: string): string | null {
  const match = url.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

export async function fetchGoogleDocPlainText(url: string): Promise<string> {
  const docId = extractGoogleDocId(url.trim());
  if (!docId) {
    throw new Error('Please enter a valid Google Docs URL (docs.google.com/document/d/...).');
  }
  const exportUrl = `https://docs.google.com/document/d/${docId}/export?format=txt`;
  const response = await fetch(exportUrl, { method: 'GET' });
  if (!response.ok) {
    throw new Error(
      `Could not fetch Google Doc (HTTP ${response.status}). Make sure link sharing is set to "Anyone with the link can view", or paste the template text directly.`,
    );
  }
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    throw new Error(
      'This Google Doc requires sign-in. Set sharing to "Anyone with the link can view" or paste the cover letter text directly.',
    );
  }
  return (await response.text()).trim();
}
