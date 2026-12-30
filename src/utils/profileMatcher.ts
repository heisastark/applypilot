import type {
  CoverLetterConfig,
  ProfileDetails,
  QuestionFieldType,
} from './types.ts';

export interface DeterministicMatch {
  answer: string;
  confidence: number;
  source: 'profile' | 'cover_letter';
}

export function renderCoverLetterTemplate(
  config: CoverLetterConfig,
  companyName: string,
  roleTitle?: string,
): string {
  const raw = config.templateText || '';
  const safeCompany = companyName.trim() || 'your company';
  const safeRole = roleTitle?.trim() || 'this position';
  return raw
    .replace(/\{\{\s*COMPANY_NAME\s*\}\}/gi, safeCompany)
    .replace(/\{\{\s*ROLE_TITLE\s*\}\}/gi, safeRole)
    .trim();
}

export function isSensitiveQuestion(label: string): boolean {
  const q = label.toLowerCase();
  const patterns = [
    /\bsocial security\b/,
    /\bssn\b/,
    /\bpassport\b/,
    /\bdate of birth\b/,
    /\bdob\b/,
    /\bbirth\s*date\b/,
    /\bethnicity\b/,
    /\brace\b/,
    /\bgender\b/,
    /\bveteran\b/,
    /\bdisability\b/,
    /\bhispanic\b/,
    /\bcriminal\b/,
    /\bconvict/,
    /\bfelony\b/,
    /\bbackground check\b/,
    /\bdrug test\b/,
    /\bnon[- ]compete\b/,
    /\bsecurity clearance\b/,
    /\baadhaar\b/,
    /\bpan card\b/,
    /\bdriver'?s? licen/,
  ];
  return patterns.some((re) => re.test(q));
}

function pickBestOption(desired: string, options?: string[]): string | null {
  if (!options || options.length === 0) return desired;
  const d = desired.trim().toLowerCase();
  const exact = options.find((o) => o.trim().toLowerCase() === d);
  if (exact) return exact;

  if (d === 'yes' || d.startsWith('yes')) {
    const yes = options.find((o) => /^yes\b/i.test(o.trim()));
    if (yes) return yes;
  }
  if (d === 'no' || d.startsWith('no')) {
    const no = options.find((o) => /^no\b/i.test(o.trim()));
    if (no) return no;
  }
  const partial = options.find((o) => o.toLowerCase().includes(d) || d.includes(o.toLowerCase()));
  return partial ?? null;
}

function extractNumber(text: string): string | null {
  const m = text.match(/(\d+(?:\.\d+)?)/);
  return m ? m[1] : null;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches standard LinkedIn Easy Apply questions deterministically from the user's Structured Profile
 * before falling back to Gemini. Avoids unnecessary API calls and prevents hallucination.
 */
export function matchStandardField(params: {
  label: string;
  fieldType: QuestionFieldType;
  options?: string[];
  profile: ProfileDetails;
  coverLetterText?: string;
}): DeterministicMatch | null {
  const { label, fieldType, options, profile, coverLetterText } = params;
  const q = label.trim().toLowerCase();
  if (!q) return null;

  // Cover letter text field
  if (
    /\bcover letter\b/.test(q) &&
    (fieldType === 'textarea' || fieldType === 'text') &&
    coverLetterText?.trim()
  ) {
    return {
      answer: coverLetterText.trim(),
      confidence: 1,
      source: 'cover_letter',
    };
  }

  // Contact info
  if (/\bfirst name\b/.test(q) && profile.firstName) {
    return { answer: profile.firstName, confidence: 1, source: 'profile' };
  }
  if (/\blast name\b/.test(q) && profile.lastName) {
    return { answer: profile.lastName, confidence: 1, source: 'profile' };
  }
  if (/\bfull name\b/.test(q) && profile.fullName) {
    return { answer: profile.fullName, confidence: 1, source: 'profile' };
  }
  if (/\bemail\b/.test(q) && profile.email) {
    const chosen = pickBestOption(profile.email, options);
    if (chosen) return { answer: chosen, confidence: 1, source: 'profile' };
  }
  if (/\bcountry code\b/.test(q) && profile.phoneCountryCode) {
    const chosen = pickBestOption(profile.phoneCountryCode, options);
    if (chosen) return { answer: chosen, confidence: 0.95, source: 'profile' };
  }
  if (/\b(mobile|phone|telephone|cell)\b/.test(q) && profile.phone && !/\bcountry code\b/.test(q)) {
    return { answer: profile.phone, confidence: 1, source: 'profile' };
  }

  // URLs
  if (/\blinkedin\b/.test(q) && /\b(url|profile|link)\b/.test(q) && profile.linkedinUrl) {
    return { answer: profile.linkedinUrl, confidence: 1, source: 'profile' };
  }
  if (/\bgithub\b/.test(q) && profile.githubUrl) {
    return { answer: profile.githubUrl, confidence: 1, source: 'profile' };
  }
  if (/\b(portfolio|personal website|website)\b/.test(q) && profile.portfolioUrl) {
    return { answer: profile.portfolioUrl, confidence: 0.95, source: 'profile' };
  }

  // Location
  if (/\b(current city|location \(city\)|city)\b/.test(q) && profile.city) {
    const answer = fieldType === 'text' && profile.country ? `${profile.city}, ${profile.country}` : profile.city;
    return { answer, confidence: 0.92, source: 'profile' };
  }
  if (/\bcurrent location\b/.test(q) && profile.currentLocation) {
    return { answer: profile.currentLocation, confidence: 0.95, source: 'profile' };
  }
  if (/\bstate\b/.test(q) && !/\bunited states\b/.test(q) && profile.state) {
    return { answer: profile.state, confidence: 0.9, source: 'profile' };
  }
  if (/\bcountry\b/.test(q) && profile.country && fieldType !== 'radio') {
    const chosen = pickBestOption(profile.country, options);
    if (chosen) return { answer: chosen, confidence: 0.9, source: 'profile' };
  }

  // Sponsorship
  if (/\b(sponsorship|require visa|visa sponsorship|require sponsorship)\b/.test(q)) {
    const chosen = pickBestOption(profile.standardAnswers.sponsorshipRequired, options);
    if (chosen) return { answer: chosen, confidence: 0.98, source: 'profile' };
  }

  // Work authorization
  if (/\b(legally authorized|authorized to work|work authorization|right to work|eligible to work)\b/.test(q)) {
    const wantsYes = /\byes|authorized|eligible\b/i.test(profile.standardAnswers.workAuthorization);
    if (fieldType === 'radio' || fieldType === 'select') {
      const chosen = pickBestOption(wantsYes ? 'Yes' : 'No', options);
      if (chosen) return { answer: chosen, confidence: 0.92, source: 'profile' };
    } else if (profile.standardAnswers.workAuthorization) {
      return { answer: profile.standardAnswers.workAuthorization, confidence: 0.9, source: 'profile' };
    }
  }

  // Notice period
  if (/\bnotice period\b/.test(q) && profile.standardAnswers.noticePeriod) {
    if (fieldType === 'number') {
      const num = extractNumber(profile.standardAnswers.noticePeriod);
      if (num) return { answer: num, confidence: 0.9, source: 'profile' };
    }
    const chosen = pickBestOption(profile.standardAnswers.noticePeriod, options);
    if (chosen) return { answer: chosen, confidence: 0.95, source: 'profile' };
  }

  // Current / Expected CTC / Compensation (only fill when explicitly set)
  if (/\b(current ctc|current salary|current compensation|present ctc)\b/.test(q) && profile.standardAnswers.currentCtc) {
    const val = fieldType === 'number' ? extractNumber(profile.standardAnswers.currentCtc) : profile.standardAnswers.currentCtc;
    if (val) return { answer: val, confidence: 0.95, source: 'profile' };
  }
  if (
    /\b(expected ctc|expected salary|expected compensation|desired salary|salary expectation)\b/.test(q) &&
    profile.standardAnswers.expectedCtc
  ) {
    const val = fieldType === 'number' ? extractNumber(profile.standardAnswers.expectedCtc) : profile.standardAnswers.expectedCtc;
    if (val) return { answer: val, confidence: 0.95, source: 'profile' };
  }

  // Relocation / Hybrid / Onsite willingness
  if (/\b(relocat|willing to relocate)\b/.test(q)) {
    const val = profile.standardAnswers.willingToRelocate;
    if (val === 'Yes' || val === 'No') {
      const chosen = pickBestOption(val, options);
      if (chosen) return { answer: chosen, confidence: 0.92, source: 'profile' };
    }
  }
  if (/\b(hybrid|commut|on-?site|in[- ]office)\b/.test(q) && /\b(willing|comfortable|open|able|work)\b/.test(q)) {
    const val = profile.standardAnswers.willingForHybrid;
    if (val === 'Yes' || val === 'No') {
      const chosen = pickBestOption(val, options);
      if (chosen) return { answer: chosen, confidence: 0.9, source: 'profile' };
    }
  }

  // Years of experience for specific skills
  if (/\b(how many years|years of experience|years.*experience|experience.*years)\b/.test(q)) {
    // Check explicit skill matches (longest skill name first so "Distributed Systems" wins over "Systems")
    const skillEntries = Object.entries(profile.skillsYears)
      .filter(([k, v]) => k.trim() && Number.isFinite(v))
      .sort((a, b) => b[0].length - a[0].length);

    for (const [skill, years] of skillEntries) {
      const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(skill.toLowerCase())}([^a-z0-9]|$)`, 'i');
      if (pattern.test(q)) {
        const answer = fieldType === 'select' || fieldType === 'radio'
          ? pickBestOption(String(years), options) ?? String(years)
          : String(years);
        return { answer, confidence: 0.95, source: 'profile' };
      }
    }

    // Total experience fallback if asking generically
    if (
      /\b(total|overall|professional|software|work)\b/.test(q) &&
      Number.isFinite(profile.standardAnswers.totalYearsExperience) &&
      profile.standardAnswers.totalYearsExperience > 0
    ) {
      const total = String(profile.standardAnswers.totalYearsExperience);
      return {
        answer: fieldType === 'select' || fieldType === 'radio' ? pickBestOption(total, options) ?? total : total,
        confidence: 0.88,
        source: 'profile',
      };
    }
  }

  // Current company / title
  const currentExp = profile.experience.find((e) => e.current) ?? profile.experience[0];
  if (currentExp) {
    if (/\b(current company|current employer|most recent company)\b/.test(q) && currentExp.company) {
      return { answer: currentExp.company, confidence: 0.95, source: 'profile' };
    }
    if (/\b(current title|job title|headline|current role)\b/.test(q) && currentExp.title) {
      return { answer: currentExp.title, confidence: 0.92, source: 'profile' };
    }
  }

  return null;
}
