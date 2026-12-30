import {
  isSensitiveQuestion,
  matchStandardField,
  renderCoverLetterTemplate,
} from '../utils/profileMatcher.ts';
import type {
  ApplicationLogEntry,
  ApplyPilotSettings,
  ExtensionMessage,
  ExtractedJob,
  MatchScoreResult,
  MessageResponse,
  PendingReviewState,
  QAEntry,
  QuestionFieldType,
  RunStatus,
  ScreeningAnswerResult,
} from '../utils/types.ts';
import { LINKEDIN_SELECTORS, queryAllMerged, queryFirst } from './selectors.ts';

const CONTENT_SCRIPT_VERSION = 2;

declare global {
  interface Window {
    __applyPilotVersion?: number;
    __applyPilotCleanup?: () => void;
  }
}

type PauseAction =
  | { type: 'resume'; userAnswer?: string }
  | { type: 'approve' }
  | { type: 'skip'; reason?: string }
  | { type: 'stop' };

class ApplyPilotRunner {
  private running = false;
  private stopRequested = false;
  private pauseRequested = false;
  private runToken = 0;
  private settings: ApplyPilotSettings | null = null;
  private appliedJobIds = new Set<string>();
  private seenJobIdsThisRun = new Set<string>();
  private appliedToday = 0;
  private processedThisRun = 0;
  private appliedThisRun = 0;
  private skippedThisRun = 0;
  private needsReviewThisRun = 0;
  private pauseResolver: ((action: PauseAction) => void) | null = null;

  public start(settings: ApplyPilotSettings, appliedJobIds: string[], appliedToday: number): void {
    // Cancel any previous run cleanly
    if (this.running) {
      this.stop();
    }
    this.settings = settings;
    this.appliedJobIds = new Set(appliedJobIds);
    this.seenJobIdsThisRun = new Set();
    this.appliedToday = appliedToday;
    this.processedThisRun = 0;
    this.appliedThisRun = 0;
    this.skippedThisRun = 0;
    this.needsReviewThisRun = 0;
    this.stopRequested = false;
    this.pauseRequested = false;
    this.running = true;
    const token = ++this.runToken;

    void this.runLoop(token).finally(() => {
      if (this.runToken === token) {
        this.running = false;
        this.pauseResolver = null;
      }
    });
  }

  public stop(): void {
    this.stopRequested = true;
    this.pauseRequested = false;
    if (this.pauseResolver) {
      const resolve = this.pauseResolver;
      this.pauseResolver = null;
      resolve({ type: 'stop' });
    }
  }

  public pause(): void {
    this.pauseRequested = true;
  }

  public resume(userAnswer?: string): void {
    this.pauseRequested = false;
    if (this.pauseResolver) {
      const resolve = this.pauseResolver;
      this.pauseResolver = null;
      resolve({ type: 'resume', userAnswer });
    }
  }

  public approveSubmit(): void {
    if (this.pauseResolver) {
      const resolve = this.pauseResolver;
      this.pauseResolver = null;
      resolve({ type: 'approve' });
    }
  }

  public skipCurrent(reason?: string): void {
    if (this.pauseResolver) {
      const resolve = this.pauseResolver;
      this.pauseResolver = null;
      resolve({ type: 'skip', reason });
    }
  }

  private async sendRuntime<T = unknown>(msg: ExtensionMessage): Promise<MessageResponse<T>> {
    try {
      return (await chrome.runtime.sendMessage(msg)) as MessageResponse<T>;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async reportStatus(
    status: Partial<RunStatus>,
    event?: { level: 'info' | 'success' | 'warn' | 'error'; message: string },
  ): Promise<void> {
    await this.sendRuntime({
      type: 'UPDATE_RUN_STATUS',
      status: {
        processedThisRun: this.processedThisRun,
        appliedThisRun: this.appliedThisRun,
        skippedThisRun: this.skippedThisRun,
        needsReviewThisRun: this.needsReviewThisRun,
        appliedToday: this.appliedToday,
        ...status,
      },
      event,
    });
  }

  private async addLog(entry: ApplicationLogEntry): Promise<void> {
    if (entry.status === 'Applied') {
      this.appliedJobIds.add(entry.jobId);
      this.appliedToday += 1;
      this.appliedThisRun += 1;
    } else if (entry.status === 'Skipped') {
      this.skippedThisRun += 1;
    } else if (entry.status === 'Needs Review') {
      this.needsReviewThisRun += 1;
    }
    this.processedThisRun += 1;
    await this.sendRuntime({ type: 'ADD_LOG', entry });
  }

  private isCancelled(token: number): boolean {
    return this.stopRequested || this.runToken !== token;
  }

  private async sleepInterruptible(ms: number, token: number): Promise<boolean> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.isCancelled(token)) return false;
      await new Promise((r) => setTimeout(r, Math.min(120, end - Date.now())));
    }
    return !this.isCancelled(token);
  }

  private async humanDelay(token: number, multiplier = 1): Promise<boolean> {
    const min = Math.max(800, this.settings?.delayMinMs ?? 1500);
    const max = Math.max(min + 200, this.settings?.delayMaxMs ?? 4500);
    const wait = Math.round((min + Math.random() * (max - min)) * multiplier);
    return this.sleepInterruptible(wait, token);
  }

  private waitForUserAction(): Promise<PauseAction> {
    return new Promise<PauseAction>((resolve) => {
      this.pauseResolver = resolve;
    });
  }

  private async checkManualPause(token: number): Promise<boolean> {
    if (!this.pauseRequested) return true;
    await this.reportStatus(
      { phase: 'paused_manual', currentStepMessage: 'Paused by user. Click Resume to continue.' },
      { level: 'warn', message: 'Paused at safe checkpoint.' },
    );
    const action = await this.waitForUserAction();
    if (action.type === 'stop' || this.isCancelled(token)) return false;
    return true;
  }

  private detectCaptchaOrChallenge(): string | null {
    const href = location.href.toLowerCase();
    if (
      href.includes('/checkpoint/') ||
      href.includes('/challenge/') ||
      href.includes('/uas/login')
    ) {
      return `LinkedIn redirected to a security/login URL (${location.pathname}).`;
    }

    for (const sel of LINKEDIN_SELECTORS.captchaSignals) {
      const el = document.querySelector<HTMLElement>(sel);
      if (el && this.isElementVisible(el)) {
        return 'CAPTCHA or bot verification challenge detected on page.';
      }
    }

    const textSignals = [
      "let's do a quick security check",
      'verify you are human',
      'security verification',
      'unusual activity',
      'complete the security check',
    ];
    // Only inspect visible dialogs/alerts/headings — never job descriptions!
    const securityRoots = Array.from(
      document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alert"], h1, .challenge-dialog'),
    ).filter((el) => this.isElementVisible(el) && !el.closest('#job-details, .jobs-description__content, .description__text'));

    const combinedText = securityRoots.map((el) => el.innerText || '').join('\n').toLowerCase();
    for (const signal of textSignals) {
      if (combinedText.includes(signal)) {
        return `LinkedIn security prompt detected: "${signal}".`;
      }
    }
    return null;
  }

  private async ensureNoCaptcha(token: number, pendingBase?: Partial<PendingReviewState>): Promise<boolean> {
    const reason = this.detectCaptchaOrChallenge();
    if (!reason) return true;

    const pending: PendingReviewState = {
      jobId: pendingBase?.jobId ?? '',
      title: pendingBase?.title ?? 'Security Challenge',
      company: pendingBase?.company ?? 'LinkedIn',
      location: pendingBase?.location ?? '',
      url: pendingBase?.url ?? location.href,
      matchScore: pendingBase?.matchScore ?? null,
      matchReason: pendingBase?.matchReason ?? '',
      qaHistory: pendingBase?.qaHistory ?? [],
      reason: 'captcha',
      message: `${reason} Please complete it manually in the LinkedIn tab, then click Resume.`,
    };

    await this.reportStatus(
      {
        phase: 'paused_captcha',
        currentStepMessage: reason,
        pendingReview: pending,
      },
      { level: 'error', message: `Security pause: ${reason}` },
    );

    const action = await this.waitForUserAction();
    if (action.type === 'stop' || this.isCancelled(token)) return false;
    return true;
  }

  private isElementVisible(el: Element): boolean {
    const html = el as HTMLElement;
    const style = window.getComputedStyle(html);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = html.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  private isBlacklisted(company: string): boolean {
    const list = this.settings?.targets.blacklistedCompanies ?? [];
    const normalized = company.trim().toLowerCase();
    if (!normalized) return false;
    return list.some((b) => {
      const target = b.trim().toLowerCase();
      return target.length > 0 && normalized.includes(target);
    });
  }

  private extractJobIdFromCard(card: HTMLElement): string {
    const directAttr =
      card.getAttribute('data-occludable-job-id') ||
      card.getAttribute('data-job-id') ||
      card.querySelector('[data-job-id]')?.getAttribute('data-job-id') ||
      card.querySelector('[data-occludable-job-id]')?.getAttribute('data-occludable-job-id');
    if (directAttr && /\d{5,}/.test(directAttr)) {
      const num = directAttr.match(/\d{5,}/);
      return num ? num[0] : directAttr.trim();
    }

    const urnAttr =
      card.getAttribute('data-entity-urn') ||
      card.getAttribute('data-chameleon-result-urn') ||
      card.querySelector('[data-entity-urn*="jobPosting"]')?.getAttribute('data-entity-urn') ||
      card.querySelector('[data-chameleon-result-urn*="jobPosting"]')?.getAttribute('data-chameleon-result-urn');
    if (urnAttr) {
      const urnMatch = urnAttr.match(/jobPosting:(\d+)/) || urnAttr.match(/(\d{6,})/);
      if (urnMatch) return urnMatch[1];
    }

    const link = queryFirst<HTMLAnchorElement>(card, LINKEDIN_SELECTORS.jobCardLink);
    const hrefMatch =
      link?.href?.match(/\/jobs\/view\/(?:[^/]*-)?(\d{5,})/) ||
      link?.href?.match(/currentJobId=(\d{5,})/);
    if (hrefMatch) return hrefMatch[1];

    // Check any anchor inside the card
    for (const a of Array.from(card.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
      const m = a.href.match(/\/jobs\/view\/(?:[^/]*-)?(\d{5,})/) || a.href.match(/currentJobId=(\d{5,})/);
      if (m) return m[1];
    }

    return '';
  }

  private findJobCards(): HTMLElement[] {
    // 1) Try centralized ordered selectors, accepting the first selector that yields cards with job IDs
    for (const selector of LINKEDIN_SELECTORS.jobCard) {
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector));
      if (candidates.length === 0) continue;
      const withIds = candidates.filter((el) => Boolean(this.extractJobIdFromCard(el)));
      if (withIds.length > 0) {
        // Deduplicate by jobId while preserving DOM order
        const seen = new Set<string>();
        return withIds.filter((el) => {
          const id = this.extractJobIdFromCard(el);
          if (!id || seen.has(id)) return false;
          seen.add(id);
          return true;
        });
      }
    }

    // 2) Structural fallback: walk up from any job link in the page to its repeating card container
    const links = Array.from(
      document.querySelectorAll<HTMLAnchorElement>('a[href*="/jobs/view/"], a[href*="currentJobId="]'),
    );
    const seenIds = new Set<string>();
    const discovered: HTMLElement[] = [];

    for (const link of links) {
      if (!this.isElementVisible(link)) continue;
      // Skip links inside the right-side details pane header if we're in split-pane view
      if (link.closest('.jobs-details__main-content, .job-details-jobs-unified-top-card__job-title')) {
        continue;
      }
      const m = link.href.match(/\/jobs\/view\/(?:[^/]*-)?(\d{5,})/) || link.href.match(/currentJobId=(\d{5,})/);
      const id = m ? m[1] : '';
      if (!id || seenIds.has(id)) continue;

      const card =
        link.closest<HTMLElement>('[data-view-name="job-card"], [data-job-id], [data-occludable-job-id], li, [role="listitem"], div.job-card-container') ||
        link.parentElement;
      if (!card) continue;

      seenIds.add(id);
      discovered.push(card);
    }

    return discovered;
  }

  private async waitForJobCards(token: number, timeoutMs = 8000): Promise<HTMLElement[]> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.isCancelled(token)) return [];
      const cards = this.findJobCards();
      if (cards.length > 0) return cards;
      await this.sleepInterruptible(450, token);
    }
    return this.findJobCards();
  }

  private extractCardMetadata(card: HTMLElement): {
    jobId: string;
    title: string;
    company: string;
    location: string;
    url: string;
  } {
    const jobId = this.extractJobIdFromCard(card);
    const link = queryFirst<HTMLAnchorElement>(card, LINKEDIN_SELECTORS.jobCardLink);
    const rawTitle = (
      queryFirst<HTMLElement>(card, LINKEDIN_SELECTORS.jobCardTitle)?.innerText ||
      link?.innerText ||
      ''
    )
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)[0] || '';

    let company = (queryFirst<HTMLElement>(card, LINKEDIN_SELECTORS.jobCardCompany)?.innerText || '')
      .replace(/\s+/g, ' ')
      .trim();
    let cardLocation = (queryFirst<HTMLElement>(card, LINKEDIN_SELECTORS.jobCardLocation)?.innerText || '')
      .replace(/\s+/g, ' ')
      .trim();

    // SDUI fallback: derive company/location from visible text lines inside the card
    if (!company || !cardLocation) {
      const lines = (card.innerText || '')
        .split('\n')
        .map((s) => s.trim())
        .filter((s) => s && s !== rawTitle && !/easy apply|promoted|viewed|applied|save|dismiss/i.test(s));
      if (!company && lines[0]) company = lines[0];
      if (!cardLocation && lines[1]) cardLocation = lines[1];
    }

    const url = link?.href || (jobId ? `https://www.linkedin.com/jobs/view/${jobId}/` : location.href);
    return { jobId, title: rawTitle, company, location: cardLocation, url };
  }

  private async scrollJobListToLoadCards(token: number): Promise<void> {
    const container = queryFirst<HTMLElement>(document, LINKEDIN_SELECTORS.jobListContainer);
    let scroller: HTMLElement | null = container;
    while (scroller && scroller.scrollHeight <= scroller.clientHeight && scroller !== document.documentElement) {
      scroller = scroller.parentElement;
    }

    const useWindow =
      !scroller ||
      scroller === document.body ||
      scroller === document.documentElement ||
      scroller.scrollHeight <= scroller.clientHeight;

    const steps = 4;
    for (let i = 1; i <= steps; i++) {
      if (this.isCancelled(token)) return;
      if (useWindow) {
        const docHeight = document.scrollingElement?.scrollHeight ?? document.documentElement.scrollHeight;
        window.scrollTo(0, Math.round((docHeight * i) / steps));
      } else if (scroller) {
        scroller.scrollTop = Math.round((scroller.scrollHeight * i) / steps);
      }
      await this.sleepInterruptible(350, token);
    }
    if (useWindow) {
      window.scrollTo(0, 0);
    } else if (scroller) {
      scroller.scrollTop = 0;
    }
    await this.sleepInterruptible(250, token);
  }

  private cardHasEasyApply(card: HTMLElement): boolean {
    if (/f_AL=true/i.test(location.search)) return true;
    const footerItems = queryAllMerged<HTMLElement>(card, LINKEDIN_SELECTORS.jobCardFooterItems);
    const footerText = footerItems.map((el) => el.innerText || '').join(' ').toLowerCase();
    if (footerText.includes('easy apply')) return true;
    return (card.innerText || '').toLowerCase().includes('easy apply');
  }

  private cardShowsApplied(card: HTMLElement): boolean {
    const footerItems = queryAllMerged<HTMLElement>(card, LINKEDIN_SELECTORS.jobCardFooterItems);
    return footerItems.some((el) => /^applied(\s+\d|\s*•|\s+on|\s*$)/i.test((el.innerText || '').trim()));
  }

  private async waitForDetailsToMatch(jobId: string, token: number): Promise<boolean> {
    const deadline = Date.now() + 7000;
    while (Date.now() < deadline) {
      if (this.isCancelled(token)) return false;
      const desc = queryFirst<HTMLElement>(document, LINKEDIN_SELECTORS.detailsDescription);
      const title = queryFirst<HTMLElement>(document, LINKEDIN_SELECTORS.detailsTitle);
      const urlMatches = !jobId || location.href.includes(jobId);
      if (desc && (desc.innerText || '').trim().length > 40 && title && urlMatches) {
        return true;
      }
      await this.sleepInterruptible(250, token);
    }
    return Boolean(queryFirst<HTMLElement>(document, LINKEDIN_SELECTORS.detailsDescription));
  }

  private extractJobFromDetails(fallbackCard: {
    jobId: string;
    title: string;
    company: string;
    location: string;
    url: string;
  }): ExtractedJob {
    const pane = queryFirst<HTMLElement>(document, LINKEDIN_SELECTORS.detailsPane) || document;
    const title = (queryFirst<HTMLElement>(pane, LINKEDIN_SELECTORS.detailsTitle)?.innerText || fallbackCard.title || '').trim();
    const company = (queryFirst<HTMLElement>(pane, LINKEDIN_SELECTORS.detailsCompany)?.innerText || fallbackCard.company || '')
      .replace(/\s+/g, ' ')
      .trim();
    const locationText = (
      queryFirst<HTMLElement>(pane, LINKEDIN_SELECTORS.detailsLocation)?.innerText ||
      fallbackCard.location ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    const description = (queryFirst<HTMLElement>(pane, LINKEDIN_SELECTORS.detailsDescription)?.innerText || '').trim();
    const easyBtn = this.findEasyApplyButton(pane);
    const appliedEl = queryFirst<HTMLElement>(pane, LINKEDIN_SELECTORS.alreadyAppliedBadge);
    const alreadyApplied = Boolean(
      appliedEl && /\bapplied\b/i.test((appliedEl.innerText || '').trim()),
    );

    const urlMatch = location.href.match(/currentJobId=(\d+)/);
    const jobId = fallbackCard.jobId || (urlMatch ? urlMatch[1] : `job-${Date.now()}`);
    const url = jobId && /^\d+$/.test(jobId)
      ? `https://www.linkedin.com/jobs/view/${jobId}/`
      : fallbackCard.url || location.href;

    return {
      jobId,
      title,
      company,
      location: locationText,
      url,
      description,
      isEasyApply: Boolean(easyBtn),
      alreadyApplied,
    };
  }

  private findEasyApplyButton(root: ParentNode = document): HTMLButtonElement | null {
    // Check each selector individually so a generic fallback doesn't shadow an exact match
    for (const selector of LINKEDIN_SELECTORS.easyApplyButton) {
      const candidates = Array.from(root.querySelectorAll<HTMLElement>(selector));
      for (const btn of candidates) {
        if (!this.isElementVisible(btn)) continue;
        // Ignore search filter pills ("Easy Apply" filter at top of search results)
        if (btn.closest('.search-reusables__filter-list, .artdeco-pill-group, nav, header')) continue;

        const tracking = btn.getAttribute('data-tracking-control-name') || '';
        const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
        const text = (btn.innerText || '').trim().toLowerCase();

        if (
          tracking === 'public_jobs_apply-link-onsite' ||
          (aria.includes('easy apply') && !aria.includes('filter')) ||
          text === 'easy apply' ||
          text === 'easy apply to this job'
        ) {
          return btn as HTMLButtonElement;
        }
      }
    }

    // Broad fallback specifically checking non-filter buttons/links containing "Easy Apply"
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('button, a[role="button"]'))) {
      if (!this.isElementVisible(el)) continue;
      if (el.closest('.search-reusables__filter-list, nav, header')) continue;
      const combined = `${el.innerText || ''} ${el.getAttribute('aria-label') || ''}`.trim().toLowerCase();
      if (combined.includes('easy apply') && !combined.includes('filter') && combined.length < 80) {
        return el as HTMLButtonElement;
      }
    }
    return null;
  }

  private dismissGuestSignInOverlayIfPresent(): void {
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter((d) =>
      this.isElementVisible(d),
    );
    for (const dialog of dialogs) {
      const txt = (dialog.innerText || '').toLowerCase();
      if (txt.includes('sign in to view more jobs')) {
        const dismiss = queryFirst<HTMLButtonElement>(dialog, LINKEDIN_SELECTORS.modalDismiss);
        dismiss?.click();
      }
    }
  }

  private highlightElement(el: HTMLElement, color: 'emerald' | 'amber' | 'rose', label?: string): void {
    const palette = {
      emerald: { border: '#10b981', bg: 'rgba(16, 185, 129, 0.08)' },
      amber: { border: '#f59e0b', bg: 'rgba(245, 158, 11, 0.12)' },
      rose: { border: '#f43f5e', bg: 'rgba(244, 63, 94, 0.1)' },
    }[color];

    el.style.outline = `2px solid ${palette.border}`;
    el.style.outlineOffset = '2px';
    el.style.borderRadius = '6px';
    el.style.backgroundColor = palette.bg;
    if (label) {
      el.setAttribute('data-applypilot-note', label);
      el.title = `ApplyPilot: ${label}`;
    }
  }

  private setNativeValue(
    el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
    value: string,
  ): void {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : el instanceof HTMLSelectElement
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    el.focus();
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
  }

  private async setTypeaheadOrTextValue(
    input: HTMLInputElement | HTMLTextAreaElement,
    value: string,
    token: number,
  ): Promise<void> {
    this.setNativeValue(input, value);

    // Handle LinkedIn autocomplete/typeahead inputs (e.g. City / Location)
    const isCombobox =
      input.getAttribute('role') === 'combobox' ||
      input.getAttribute('aria-autocomplete') === 'list' ||
      input.closest('.basic-typeahead') !== null;

    if (isCombobox && input instanceof HTMLInputElement) {
      await this.sleepInterruptible(750, token);
      const suggestions = queryAllMerged<HTMLElement>(document, LINKEDIN_SELECTORS.typeaheadSuggestions);
      if (suggestions.length > 0) {
        const lowerVal = value.toLowerCase();
        const match =
          suggestions.find((s) => (s.innerText || '').toLowerCase().includes(lowerVal)) || suggestions[0];
        match.click();
        await this.sleepInterruptible(250, token);
      }
    }
  }

  private setSelectValue(select: HTMLSelectElement, answer: string): boolean {
    const options = Array.from(select.options);
    const desired = answer.trim().toLowerCase();
    const target =
      options.find((o) => o.value.trim().toLowerCase() === desired || o.text.trim().toLowerCase() === desired) ||
      options.find(
        (o) =>
          o.value &&
          (o.text.trim().toLowerCase().includes(desired) || desired.includes(o.text.trim().toLowerCase())),
      );
    if (!target) return false;
    this.setNativeValue(select, target.value);
    return true;
  }

  private setRadioValue(radios: HTMLInputElement[], answer: string): boolean {
    const desired = answer.trim().toLowerCase();
    let best: HTMLInputElement | null = null;

    for (const radio of radios) {
      const lbl = this.getOptionLabel(radio).trim().toLowerCase();
      if (lbl === desired || radio.value.trim().toLowerCase() === desired) {
        best = radio;
        break;
      }
    }
    if (!best) {
      best =
        radios.find((r) => {
          const lbl = this.getOptionLabel(r).trim().toLowerCase();
          return lbl.includes(desired) || desired.includes(lbl);
        }) || null;
    }
    if (!best) return false;

    const labelEl = best.id ? document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(best.id)}"]`) : null;
    if (labelEl) {
      labelEl.click();
    } else {
      best.click();
    }
    best.checked = true;
    best.dispatchEvent(new Event('input', { bubbles: true }));
    best.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  private setCheckboxValue(checkboxes: HTMLInputElement[], answer: string): boolean {
    const desiredParts = answer
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    if (checkboxes.length === 1) {
      const shouldCheck = /^(yes|true|checked|agree|i agree|confirm|1)$/i.test(answer.trim());
      const cb = checkboxes[0];
      if (cb.checked !== shouldCheck) {
        cb.click();
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return true;
    }

    let matchedAny = false;
    for (const cb of checkboxes) {
      const lbl = this.getOptionLabel(cb).trim().toLowerCase();
      const shouldCheck = desiredParts.some((d) => lbl === d || lbl.includes(d) || d.includes(lbl));
      if (shouldCheck && !cb.checked) {
        cb.click();
        cb.dispatchEvent(new Event('change', { bubbles: true }));
        matchedAny = true;
      }
    }
    return matchedAny;
  }

  private getOptionLabel(input: HTMLInputElement): string {
    if (input.id) {
      const lbl = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(input.id)}"]`);
      if (lbl?.innerText?.trim()) return lbl.innerText.trim();
    }
    const parentLabel = input.closest('label');
    if (parentLabel?.innerText?.trim()) return parentLabel.innerText.trim();
    return input.getAttribute('aria-label') || input.value || '';
  }

  private getFieldLabel(group: HTMLElement, primaryInput?: Element | null): string {
    const legend = group.querySelector('legend');
    if (legend?.innerText?.trim()) {
      return legend.innerText.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    }

    if (primaryInput?.id) {
      const exactLabel = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(primaryInput.id)}"]`);
      if (exactLabel?.innerText?.trim()) {
        return exactLabel.innerText.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
      }
    }

    const label = group.querySelector('label, .fb-dash-form-element__label, .t-14.t-bold');
    if (label?.textContent?.trim()) {
      return label.textContent.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    }

    return primaryInput?.getAttribute('aria-label')?.trim() || '';
  }

  private base64ToFile(base64DataUrl: string, fileName: string, defaultMime: string): File {
    const commaIdx = base64DataUrl.indexOf(',');
    const meta = commaIdx > -1 ? base64DataUrl.slice(0, commaIdx) : '';
    const pureB64 = commaIdx > -1 ? base64DataUrl.slice(commaIdx + 1) : base64DataUrl;
    const mimeMatch = meta.match(/data:([^;]+);/);
    const mime = mimeMatch ? mimeMatch[1] : defaultMime;

    const binary = atob(pureB64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], fileName, { type: mime });
  }

  private attachFile(input: HTMLInputElement, file: File): boolean {
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    } catch {
      return false;
    }
  }

  private async handleFileUploads(
    modal: HTMLElement,
    coverLetterText: string,
    qaHistory: QAEntry[],
    company: string,
  ): Promise<void> {
    const fileInputs = Array.from(modal.querySelectorAll<HTMLInputElement>('input[type="file"]'));
    const resume = this.settings?.resume;

    for (const input of fileInputs) {
      const container = input.closest<HTMLElement>(
        '.jobs-easy-apply-form-section__grouping, .js-jobs-document-upload__container, div',
      );
      const contextText = `${this.getFieldLabel(container || modal, input)} ${container?.textContent || ''}`.toLowerCase();

      if (contextText.includes('cover letter') && coverLetterText.trim()) {
        const safeName = `Cover_Letter_${company.replace(/[^a-zA-Z0-9]+/g, '_') || 'Application'}.txt`;
        const file = new File([coverLetterText], safeName, { type: 'text/plain' });
        if (this.attachFile(input, file)) {
          this.highlightElement(input.parentElement || input, 'emerald', 'Cover letter attached');
          qaHistory.push({
            question: 'Cover letter upload',
            fieldType: 'text',
            answer: safeName,
            confidence: 1,
            source: 'cover_letter',
          });
        }
      } else if (resume?.pdfBase64 && resume.pdfFileName) {
        const file = this.base64ToFile(resume.pdfBase64, resume.pdfFileName, 'application/pdf');
        if (this.attachFile(input, file)) {
          this.highlightElement(input.parentElement || input, 'emerald', `Attached ${resume.pdfFileName}`);
          qaHistory.push({
            question: 'Resume upload',
            fieldType: 'text',
            answer: resume.pdfFileName,
            confidence: 1,
            source: 'profile',
          });
        }
      }
    }
  }

  private async fillModalStep(
    modal: HTMLElement,
    job: ExtractedJob,
    matchScore: number,
    matchReason: string,
    coverLetterText: string,
    qaHistory: QAEntry[],
    token: number,
  ): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
    const settings = this.settings!;
    await this.handleFileUploads(modal, coverLetterText, qaHistory, job.company);

    const rawGroups = queryAllMerged<HTMLElement>(modal, LINKEDIN_SELECTORS.formElementGroup);
    // Avoid processing nested duplicate containers
    const groups = rawGroups.filter(
      (g) => !rawGroups.some((other) => other !== g && other.contains(g) && g.tagName !== 'FIELDSET'),
    );

    const processedInputs = new Set<Element>();

    for (const group of groups) {
      if (this.isCancelled(token)) return { ok: false, reason: 'stopped' };

      const radios = Array.from(group.querySelectorAll<HTMLInputElement>('input[type="radio"]')).filter(
        (el) => !processedInputs.has(el),
      );
      const checkboxes = Array.from(group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).filter(
        (el) => !processedInputs.has(el),
      );
      const select = group.querySelector<HTMLSelectElement>('select');
      const textarea = group.querySelector<HTMLTextAreaElement>('textarea');
      const textInput = Array.from(
        group.querySelectorAll<HTMLInputElement>(
          'input[type="text"], input[type="email"], input[type="tel"], input[type="number"], input[type="url"], input[type="date"], input:not([type])',
        ),
      ).find((el) => this.isElementVisible(el) && !processedInputs.has(el));

      let fieldType: QuestionFieldType = 'unknown';
      let options: string[] | undefined;
      let question = '';
      let targetEl: HTMLElement = group;
      let alreadyHasValue = false;

      if (radios.length > 0) {
        fieldType = 'radio';
        options = radios.map((r) => this.getOptionLabel(r)).filter(Boolean);
        question = this.getFieldLabel(group, radios[0]);
        alreadyHasValue = radios.some((r) => r.checked);
        radios.forEach((r) => processedInputs.add(r));
        targetEl = group;
      } else if (checkboxes.length > 0) {
        fieldType = checkboxes.length > 1 ? 'multiselect' : 'checkbox';
        options = checkboxes.map((c) => this.getOptionLabel(c)).filter(Boolean);
        question = this.getFieldLabel(group, checkboxes[0]);
        alreadyHasValue = checkboxes.some((c) => c.checked);
        checkboxes.forEach((c) => processedInputs.add(c));
        targetEl = group;
      } else if (select && this.isElementVisible(select) && !processedInputs.has(select)) {
        fieldType = 'select';
        options = Array.from(select.options)
          .map((o) => o.text.trim())
          .filter((t) => t && !/^select an option$/i.test(t));
        question = this.getFieldLabel(group, select);
        alreadyHasValue =
          Boolean(select.value) && !/^select an option$/i.test(select.options[select.selectedIndex]?.text || '');
        processedInputs.add(select);
        targetEl = select;
      } else if (textarea && this.isElementVisible(textarea) && !processedInputs.has(textarea)) {
        fieldType = 'textarea';
        question = this.getFieldLabel(group, textarea);
        alreadyHasValue = textarea.value.trim().length > 0;
        processedInputs.add(textarea);
        targetEl = textarea;
      } else if (textInput) {
        fieldType =
          textInput.type === 'number'
            ? 'number'
            : textInput.type === 'date'
              ? 'date'
              : 'text';
        question = this.getFieldLabel(group, textInput);
        alreadyHasValue = textInput.value.trim().length > 0;
        processedInputs.add(textInput);
        targetEl = textInput;
      } else {
        continue;
      }

      if (!question || alreadyHasValue) continue;

      // 1) Deterministic fill from structured profile / cover letter
      const det = matchStandardField({
        label: question,
        fieldType,
        options,
        profile: settings.profile,
        coverLetterText,
      });

      let finalAnswer = '';
      let confidence = 0;
      let source: QAEntry['source'] = 'ai';
      let needsReview = false;

      if (det) {
        finalAnswer = det.answer;
        confidence = det.confidence;
        source = det.source;
      } else if (isSensitiveQuestion(question)) {
        needsReview = true;
        confidence = 0.2;
      } else {
        // 2) Ask Gemini for custom/screening questions
        await this.reportStatus({
          phase: 'applying',
          currentStepMessage: `Answering: "${question.slice(0, 60)}${question.length > 60 ? '...' : ''}"`,
        });

        const llmRes = await this.sendRuntime<ScreeningAnswerResult>({
          type: 'LLM_ANSWER_QUESTION',
          question,
          fieldType,
          options,
          jobTitle: job.title,
          company: job.company,
        });

        if (!llmRes.ok || !llmRes.data) {
          needsReview = true;
          confidence = 0;
        } else {
          finalAnswer = llmRes.data.answer;
          confidence = llmRes.data.confidence;
          source = 'ai';
          needsReview =
            llmRes.data.needsHumanReview ||
            !finalAnswer ||
            confidence < settings.minAnswerConfidence;
        }
      }

      // Pause for human input when confidence is below threshold or question is sensitive
      if (needsReview || !finalAnswer) {
        this.highlightElement(targetEl, 'amber', 'Needs your input');
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });

        const pending: PendingReviewState = {
          jobId: job.jobId,
          title: job.title,
          company: job.company,
          location: job.location,
          url: job.url,
          matchScore,
          matchReason,
          qaHistory: [...qaHistory],
          reason: isSensitiveQuestion(question) ? 'sensitive_field' : 'low_confidence',
          blockingQuestion: question,
          blockingOptions: options,
          blockingFieldType: fieldType,
          blockingConfidence: confidence,
          message: isSensitiveQuestion(question)
            ? 'This question asks for sensitive/demographic info not in your profile.'
            : `AI confidence (${Math.round(confidence * 100)}%) is below your ${Math.round(settings.minAnswerConfidence * 100)}% threshold.`,
        };

        await this.reportStatus(
          {
            phase: 'paused_user_input',
            currentStepMessage: `Needs input for "${question.slice(0, 55)}"`,
            pendingReview: pending,
          },
          { level: 'warn', message: `Paused for input: "${question}" (${Math.round(confidence * 100)}% conf).` },
        );

        const action = await this.waitForUserAction();
        if (action.type === 'stop' || this.isCancelled(token)) return { ok: false, reason: 'stopped' };
        if (action.type === 'skip') return { ok: false, skipped: true, reason: action.reason || 'User skipped question' };
        if (action.type === 'resume' && action.userAnswer) {
          finalAnswer = action.userAnswer;
          confidence = 1;
          source = 'user';
        } else {
          // User may have filled it directly in the LinkedIn modal
          qaHistory.push({
            question,
            fieldType,
            options,
            answer: '(filled manually)',
            confidence: 1,
            source: 'user',
          });
          continue;
        }
      }

      // Apply the answer with React/DOM-compatible event dispatching
      let applied = false;
      if (fieldType === 'radio') {
        applied = this.setRadioValue(radios, finalAnswer);
      } else if (fieldType === 'checkbox' || fieldType === 'multiselect') {
        applied = this.setCheckboxValue(checkboxes, finalAnswer);
      } else if (fieldType === 'select' && select) {
        applied = this.setSelectValue(select, finalAnswer);
      } else if (fieldType === 'textarea' && textarea) {
        await this.setTypeaheadOrTextValue(textarea, finalAnswer, token);
        applied = true;
      } else if (textInput) {
        await this.setTypeaheadOrTextValue(textInput, finalAnswer, token);
        applied = true;
      }

      if (applied) {
        this.highlightElement(
          targetEl,
          'emerald',
          `${source} (${Math.round(confidence * 100)}%)`,
        );
      } else {
        this.highlightElement(targetEl, 'rose', 'Could not apply value');
      }

      qaHistory.push({
        question,
        fieldType,
        options,
        answer: finalAnswer,
        confidence,
        source,
      });

      if (!(await this.sleepInterruptible(350 + Math.random() * 450, token))) {
        return { ok: false, reason: 'stopped' };
      }
    }

    return { ok: true };
  }

  private getModalActionButton(modal: HTMLElement): {
    button: HTMLButtonElement | null;
    kind: 'submit' | 'review' | 'next' | 'unknown';
  } {
    const footer = queryFirst<HTMLElement>(modal, LINKEDIN_SELECTORS.modalFooter) || modal;
    const buttons = Array.from(footer.querySelectorAll<HTMLButtonElement>('button')).filter((b) =>
      this.isElementVisible(b) && !b.disabled,
    );

    const findByText = (re: RegExp) =>
      buttons.find((b) => re.test(`${b.innerText || ''} ${b.getAttribute('aria-label') || ''}`.trim()));

    const submit = findByText(/\bsubmit application\b/i);
    if (submit) return { button: submit, kind: 'submit' };

    const review = findByText(/\breview\b/i);
    if (review) return { button: review, kind: 'review' };

    const next = findByText(/\bnext\b|\bcontinue to next step\b/i);
    if (next) return { button: next, kind: 'next' };

    return { button: null, kind: 'unknown' };
  }

  private findOpenModal(): HTMLElement | null {
    for (const selector of LINKEDIN_SELECTORS.modal) {
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector));
      const visible = candidates.find((el) => this.isElementVisible(el));
      if (visible) return visible;
    }
    return null;
  }

  private isSignInModal(modal: HTMLElement): boolean {
    const text = (modal.innerText || '').toLowerCase();
    return (
      text.includes('sign in to apply') ||
      text.includes('sign in to view more') ||
      (text.includes('sign in') && text.includes('join now') && !text.includes('next') && !text.includes('submit application'))
    );
  }

  private async closeModalAndDiscard(token: number): Promise<void> {
    const modal = this.findOpenModal();
    if (!modal) return;

    const dismissBtn = queryFirst<HTMLButtonElement>(modal, LINKEDIN_SELECTORS.modalDismiss);
    if (dismissBtn) {
      dismissBtn.click();
      await this.sleepInterruptible(500, token);
      const discardConfirm = queryFirst<HTMLButtonElement>(document, LINKEDIN_SELECTORS.modalDiscardConfirm);
      if (discardConfirm && this.isElementVisible(discardConfirm)) {
        discardConfirm.click();
        await this.sleepInterruptible(450, token);
      }
    }
  }

  private getModalInlineErrors(modal: HTMLElement): string[] {
    return queryAllMerged<HTMLElement>(modal, LINKEDIN_SELECTORS.modalErrorMessages)
      .filter((el) => this.isElementVisible(el))
      .map((el) => (el.innerText || '').trim())
      .filter((t) => t.length > 0 && t.length < 220);
  }

  private async processEasyApplyModal(
    job: ExtractedJob,
    match: MatchScoreResult,
    token: number,
  ): Promise<'continue' | 'halt'> {
    const settings = this.settings!;
    const qaHistory: QAEntry[] = [];

    // Prepare cover letter template (exact replacement by default, AI polish only if user explicitly toggles off)
    let coverLetterText = renderCoverLetterTemplate(settings.coverLetter, job.company, job.title);
    if (settings.coverLetter.templateText.trim() && !settings.coverLetter.exactReplacementOnly) {
      const tailored = await this.sendRuntime<{ text: string }>({
        type: 'LLM_CUSTOMIZE_COVER_LETTER',
        template: settings.coverLetter.templateText,
        job,
      });
      if (tailored.ok && tailored.data?.text) {
        coverLetterText = tailored.data.text;
      }
    }

    const detailsPane = queryFirst<HTMLElement>(document, LINKEDIN_SELECTORS.detailsPane) || document;
    const easyBtn = this.findEasyApplyButton(detailsPane) || this.findEasyApplyButton();
    if (!easyBtn) {
      await this.addLog({
        id: `${Date.now()}-${job.jobId}`,
        timestamp: new Date().toISOString(),
        jobId: job.jobId,
        company: job.company,
        title: job.title,
        location: job.location,
        url: job.url,
        matchScore: match.score,
        matchReason: match.reason,
        status: 'Skipped',
        mode: settings.automationMode,
        coverLetterUsed: '',
        qaHistory,
        note: 'Easy Apply button not available on job details pane.',
      });
      return 'continue';
    }

    await this.reportStatus(
      { phase: 'applying', currentStepMessage: `Opening Easy Apply for ${job.company}...` },
      { level: 'info', message: `Opening Easy Apply: ${job.title} @ ${job.company} (${match.score}/100)` },
    );

    easyBtn.click();
    if (!(await this.humanDelay(token, 0.8))) return 'halt';

    const modal = this.findOpenModal();
    if (!modal) {
      await this.addLog({
        id: `${Date.now()}-${job.jobId}`,
        timestamp: new Date().toISOString(),
        jobId: job.jobId,
        company: job.company,
        title: job.title,
        location: job.location,
        url: job.url,
        matchScore: match.score,
        matchReason: match.reason,
        status: 'Failed',
        mode: settings.automationMode,
        coverLetterUsed: '',
        qaHistory,
        note: 'Easy Apply modal did not open.',
      });
      return 'continue';
    }

    if (this.isSignInModal(modal)) {
      const pending: PendingReviewState = {
        jobId: job.jobId,
        title: job.title,
        company: job.company,
        location: job.location,
        url: job.url,
        matchScore: match.score,
        matchReason: match.reason,
        qaHistory,
        reason: 'captcha',
        message: 'LinkedIn asked you to sign in before applying. Please sign in to LinkedIn in this tab, then retry.',
      };
      await this.reportStatus(
        {
          phase: 'paused_manual',
          currentStepMessage: 'Sign in to LinkedIn required to open Easy Apply.',
          pendingReview: pending,
        },
        { level: 'warn', message: 'LinkedIn sign-in modal appeared — sign in first to submit Easy Apply.' },
      );
      return 'halt';
    }

    const maxSteps = 12;
    for (let step = 0; step < maxSteps; step++) {
      if (this.isCancelled(token)) return 'halt';
      if (!(await this.checkManualPause(token))) return 'halt';
      if (!(await this.ensureNoCaptcha(token, { ...job, matchScore: match.score, matchReason: match.reason, qaHistory }))) {
        return 'halt';
      }

      const activeModal = this.findOpenModal();
      if (!activeModal) {
        // Modal closed externally (e.g., user submitted manually)
        break;
      }

      const fillRes = await this.fillModalStep(
        activeModal,
        job,
        match.score,
        match.reason,
        coverLetterText,
        qaHistory,
        token,
      );

      if (!fillRes.ok) {
        if (fillRes.skipped) {
          await this.closeModalAndDiscard(token);
          await this.addLog({
            id: `${Date.now()}-${job.jobId}`,
            timestamp: new Date().toISOString(),
            jobId: job.jobId,
            company: job.company,
            title: job.title,
            location: job.location,
            url: job.url,
            matchScore: match.score,
            matchReason: match.reason,
            status: 'Needs Review',
            mode: settings.automationMode,
            coverLetterUsed: coverLetterText,
            qaHistory,
            note: fillRes.reason || 'Skipped while paused for input.',
          });
        }
        return fillRes.skipped ? 'continue' : 'halt';
      }

      const { button, kind } = this.getModalActionButton(activeModal);
      if (!button) {
        await this.addLog({
          id: `${Date.now()}-${job.jobId}`,
          timestamp: new Date().toISOString(),
          jobId: job.jobId,
          company: job.company,
          title: job.title,
          location: job.location,
          url: job.url,
          matchScore: match.score,
          matchReason: match.reason,
          status: 'Needs Review',
          mode: settings.automationMode,
          coverLetterUsed: coverLetterText,
          qaHistory,
          note: 'Could not locate Next / Review / Submit button in Easy Apply modal.',
        });
        await this.closeModalAndDiscard(token);
        return 'continue';
      }

      if (kind === 'submit') {
        if (settings.automationMode === 'dry-run') {
          this.highlightElement(button, 'amber', 'Dry Run: Submit skipped');
          await this.sleepInterruptible(1200, token);
          await this.closeModalAndDiscard(token);
          await this.addLog({
            id: `${Date.now()}-${job.jobId}`,
            timestamp: new Date().toISOString(),
            jobId: job.jobId,
            company: job.company,
            title: job.title,
            location: job.location,
            url: job.url,
            matchScore: match.score,
            matchReason: match.reason,
            status: 'Skipped',
            mode: 'dry-run',
            coverLetterUsed: coverLetterText,
            qaHistory,
            note: 'Dry Run completed: form filled & highlighted, Submit NOT clicked.',
          });
          await this.reportStatus(
            { currentStepMessage: `Dry run finished for ${job.company}.` },
            { level: 'success', message: `Dry Run logged: ${job.title} @ ${job.company} (${match.score}/100).` },
          );
          return 'continue';
        }

        if (settings.automationMode === 'review') {
          this.highlightElement(button, 'emerald', 'Ready for your approval');
          const pending: PendingReviewState = {
            jobId: job.jobId,
            title: job.title,
            company: job.company,
            location: job.location,
            url: job.url,
            matchScore: match.score,
            matchReason: match.reason,
            qaHistory: [...qaHistory],
            reason: 'review_mode',
            message: 'All fields are filled. Review the LinkedIn modal, then click Approve & Submit or Skip.',
          };
          await this.reportStatus(
            {
              phase: 'awaiting_review',
              currentStepMessage: `Ready to submit: ${job.company}`,
              pendingReview: pending,
            },
            { level: 'info', message: `Waiting for approval before submitting ${job.title} @ ${job.company}.` },
          );

          const decision = await this.waitForUserAction();
          if (decision.type === 'stop' || this.isCancelled(token)) return 'halt';
          if (decision.type === 'skip') {
            await this.closeModalAndDiscard(token);
            await this.addLog({
              id: `${Date.now()}-${job.jobId}`,
              timestamp: new Date().toISOString(),
              jobId: job.jobId,
              company: job.company,
              title: job.title,
              location: job.location,
              url: job.url,
              matchScore: match.score,
              matchReason: match.reason,
              status: 'Needs Review',
              mode: 'review',
              coverLetterUsed: coverLetterText,
              qaHistory,
              note: decision.reason || 'Skipped at manual review step.',
            });
            await this.reportStatus({ pendingReview: null, phase: 'scanning' });
            return 'continue';
          }
          // Approved!
          await this.reportStatus({ pendingReview: null, phase: 'applying', currentStepMessage: `Submitting ${job.company}...` });
        }

        // Click Submit application
        button.click();
        if (!(await this.humanDelay(token, 1.0))) return 'halt';

        // Dismiss post-apply confirmation dialog if present
        const postModal = this.findOpenModal();
        if (postModal) {
          const doneBtn = Array.from(postModal.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
            /^(done|dismiss|close)$/i.test((b.innerText || b.getAttribute('aria-label') || '').trim()),
          );
          if (doneBtn) doneBtn.click();
          else await this.closeModalAndDiscard(token);
        }

        await this.addLog({
          id: `${Date.now()}-${job.jobId}`,
          timestamp: new Date().toISOString(),
          jobId: job.jobId,
          company: job.company,
          title: job.title,
          location: job.location,
          url: job.url,
          matchScore: match.score,
          matchReason: match.reason,
          status: 'Applied',
          mode: settings.automationMode,
          coverLetterUsed: coverLetterText,
          qaHistory,
        });

        await this.reportStatus(
          { currentStepMessage: `Applied to ${job.company}!` },
          { level: 'success', message: `Applied: ${job.title} @ ${job.company} (${match.score}/100).` },
        );
        return 'continue';
      }

      // Click Next or Review
      button.click();
      if (!(await this.humanDelay(token, 0.75))) return 'halt';

      const updatedModal = this.findOpenModal();
      if (updatedModal) {
        const errors = this.getModalInlineErrors(updatedModal);
        if (errors.length > 0) {
          const pending: PendingReviewState = {
            jobId: job.jobId,
            title: job.title,
            company: job.company,
            location: job.location,
            url: job.url,
            matchScore: match.score,
            matchReason: match.reason,
            qaHistory: [...qaHistory],
            reason: 'validation_error',
            message: `LinkedIn validation error: ${errors.join(' | ')}. Fix it in the modal, then click Resume (or Skip).`,
          };
          await this.reportStatus(
            {
              phase: 'paused_user_input',
              currentStepMessage: `Validation error on ${job.company}`,
              pendingReview: pending,
            },
            { level: 'warn', message: `Validation error: ${errors[0]}` },
          );
          const action = await this.waitForUserAction();
          if (action.type === 'stop' || this.isCancelled(token)) return 'halt';
          if (action.type === 'skip') {
            await this.closeModalAndDiscard(token);
            await this.addLog({
              id: `${Date.now()}-${job.jobId}`,
              timestamp: new Date().toISOString(),
              jobId: job.jobId,
              company: job.company,
              title: job.title,
              location: job.location,
              url: job.url,
              matchScore: match.score,
              matchReason: match.reason,
              status: 'Needs Review',
              mode: settings.automationMode,
              coverLetterUsed: coverLetterText,
              qaHistory,
              note: `Validation error: ${errors.join('; ')}`,
            });
            await this.reportStatus({ pendingReview: null, phase: 'scanning' });
            return 'continue';
          }
          await this.reportStatus({ pendingReview: null, phase: 'applying' });
        }
      }
    }

    // Reached max steps safety limit
    await this.closeModalAndDiscard(token);
    await this.addLog({
      id: `${Date.now()}-${job.jobId}`,
      timestamp: new Date().toISOString(),
      jobId: job.jobId,
      company: job.company,
      title: job.title,
      location: job.location,
      url: job.url,
      matchScore: match.score,
      matchReason: match.reason,
      status: 'Needs Review',
      mode: settings.automationMode,
      coverLetterUsed: coverLetterText,
      qaHistory,
      note: 'Exceeded maximum modal step limit (12).',
    });
    return 'continue';
  }

  private async runLoop(token: number): Promise<void> {
    const settings = this.settings;
    if (!settings) return;

    const maxPerRun = Math.max(1, settings.targets.maxApplicationsPerRun || 10);
    const dailyCap = Math.max(1, settings.targets.dailyCap || 25);

    try {
      let pageNumber = 1;

      while (!this.isCancelled(token)) {
        if (!(await this.checkManualPause(token))) return;
        if (!(await this.ensureNoCaptcha(token))) return;

        // Enforce run limit and hard daily cap
        const actionCount = settings.automationMode === 'dry-run' ? this.processedThisRun : this.appliedThisRun;
        if (actionCount >= maxPerRun) {
          await this.reportStatus(
            {
              phase: 'completed',
              currentStepMessage: `Reached max applications per run (${maxPerRun}).`,
              currentJob: null,
              pendingReview: null,
            },
            { level: 'success', message: `Run complete: reached per-run limit (${maxPerRun}).` },
          );
          return;
        }
        if (settings.automationMode !== 'dry-run' && this.appliedToday >= dailyCap) {
          await this.reportStatus(
            {
              phase: 'stopped',
              currentStepMessage: `Hard daily cap reached (${this.appliedToday}/${dailyCap}).`,
              currentJob: null,
              pendingReview: null,
            },
            { level: 'warn', message: `Stopped: hard daily cap reached (${this.appliedToday}/${dailyCap}).` },
          );
          return;
        }

        await this.reportStatus({
          phase: 'scanning',
          currentStepMessage: `Scanning LinkedIn jobs (page ${pageNumber})...`,
        });

        this.dismissGuestSignInOverlayIfPresent();
        await this.scrollJobListToLoadCards(token);
        const cards = await this.waitForJobCards(token, 8000);

        if (cards.length === 0) {
          // Single-job view fallback (/jobs/view/<id>/): process the currently open job if Easy Apply is present
          const singleJobEasyBtn = this.findEasyApplyButton();
          if (singleJobEasyBtn) {
            const urlId = location.href.match(/\/jobs\/view\/(?:[^/]*-)?(\d{5,})/)?.[1] ||
              location.href.match(/currentJobId=(\d{5,})/)?.[1] ||
              `single-${Date.now()}`;
            const job = this.extractJobFromDetails({
              jobId: urlId,
              title: '',
              company: '',
              location: '',
              url: location.href,
            });
            await this.reportStatus(
              {
                phase: 'scoring',
                currentStepMessage: `Single job detected: scoring ${job.title || job.company}...`,
                currentJob: {
                  jobId: job.jobId,
                  title: job.title,
                  company: job.company,
                  location: job.location,
                  url: job.url,
                  matchScore: null,
                },
              },
              { level: 'info', message: `Detected single Easy Apply job view: ${job.title} @ ${job.company}` },
            );

            if (job.isEasyApply && !job.alreadyApplied && !this.isBlacklisted(job.company)) {
              const scoreRes = await this.sendRuntime<MatchScoreResult>({ type: 'LLM_SCORE_JOB', job });
              if (scoreRes.ok && scoreRes.data) {
                const match = scoreRes.data;
                if (match.score >= settings.matchThreshold) {
                  const outcome = await this.processEasyApplyModal(job, match, token);
                  if (outcome === 'halt') return;
                } else {
                  await this.addLog({
                    id: `${Date.now()}-${job.jobId}`,
                    timestamp: new Date().toISOString(),
                    jobId: job.jobId,
                    company: job.company,
                    title: job.title,
                    location: job.location,
                    url: job.url,
                    matchScore: match.score,
                    matchReason: match.reason,
                    status: 'Skipped',
                    mode: settings.automationMode,
                    coverLetterUsed: '',
                    qaHistory: [],
                    note: `Score ${match.score} below threshold ${settings.matchThreshold}.`,
                  });
                }
              }
            }

            await this.reportStatus(
              {
                phase: 'completed',
                currentStepMessage: 'Processed the currently open job.',
                pendingReview: null,
              },
              { level: 'success', message: `Finished single job check for ${job.title || job.company}.` },
            );
            return;
          }

          const viewLinks = document.querySelectorAll('a[href*="/jobs/view/"]').length;
          const dataJobIds = document.querySelectorAll('[data-job-id], [data-occludable-job-id]').length;
          const viewNameCards = document.querySelectorAll('[data-view-name="job-card"]').length;
          const diag = `path=${location.pathname}, viewLinks=${viewLinks}, dataJobIds=${dataJobIds}, sduiCards=${viewNameCards}`;
          await this.reportStatus(
            {
              phase: 'error',
              currentStepMessage: `No job cards found (${diag}). Open a LinkedIn Jobs search page and retry.`,
              pendingReview: null,
            },
            { level: 'error', message: `No LinkedIn job cards detected (${diag}).` },
          );
          return;
        }

        await this.reportStatus(
          { currentStepMessage: `Found ${cards.length} job cards on page ${pageNumber}.` },
          { level: 'info', message: `Detected ${cards.length} job cards on ${location.pathname}.` },
        );

        let foundNewOnPage = false;

        for (const card of cards) {
          if (this.isCancelled(token)) return;
          if (!(await this.checkManualPause(token))) return;
          if (!(await this.ensureNoCaptcha(token))) return;

          const currentActionCount = settings.automationMode === 'dry-run' ? this.processedThisRun : this.appliedThisRun;
          if (currentActionCount >= maxPerRun) break;
          if (settings.automationMode !== 'dry-run' && this.appliedToday >= dailyCap) break;

          const { jobId, title, company, location: cardLocation, url } = this.extractCardMetadata(card);
          if (!jobId || this.seenJobIdsThisRun.has(jobId)) continue;
          this.seenJobIdsThisRun.add(jobId);
          foundNewOnPage = true;
          const link = queryFirst<HTMLAnchorElement>(card, LINKEDIN_SELECTORS.jobCardLink);

          if (!this.cardHasEasyApply(card)) continue;

          if (this.appliedJobIds.has(jobId) || this.cardShowsApplied(card)) {
            await this.reportStatus(
              { currentStepMessage: `Skipping already-applied: ${company || title}` },
              { level: 'info', message: `Skipped already-applied job: ${title} @ ${company}` },
            );
            continue;
          }

          if (this.isBlacklisted(company)) {
            await this.addLog({
              id: `${Date.now()}-${jobId}`,
              timestamp: new Date().toISOString(),
              jobId,
              company,
              title,
              location: cardLocation,
              url,
              matchScore: null,
              matchReason: 'Company is on your blacklist.',
              status: 'Skipped',
              mode: settings.automationMode,
              coverLetterUsed: '',
              qaHistory: [],
              note: 'Blacklisted company',
            });
            await this.reportStatus(
              { currentStepMessage: `Skipped blacklisted company: ${company}` },
              { level: 'info', message: `Skipped blacklisted: ${company}` },
            );
            continue;
          }

          // Click card to load JD
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          (link || card).click();
          await this.waitForDetailsToMatch(jobId, token);
          if (!(await this.humanDelay(token, 0.7))) return;

          const job = this.extractJobFromDetails({ jobId, title, company, location: cardLocation, url });
          if (job.alreadyApplied) {
            await this.addLog({
              id: `${Date.now()}-${job.jobId}`,
              timestamp: new Date().toISOString(),
              jobId: job.jobId,
              company: job.company,
              title: job.title,
              location: job.location,
              url: job.url,
              matchScore: null,
              matchReason: 'Already applied on LinkedIn.',
              status: 'Skipped',
              mode: settings.automationMode,
              coverLetterUsed: '',
              qaHistory: [],
              note: 'Already applied badge detected',
            });
            continue;
          }

          if (!job.isEasyApply) continue;

          // Score JD vs Resume using Gemini
          await this.reportStatus({
            phase: 'scoring',
            currentStepMessage: `Scoring ${job.title} @ ${job.company}...`,
            currentJob: {
              jobId: job.jobId,
              title: job.title,
              company: job.company,
              location: job.location,
              url: job.url,
              matchScore: null,
            },
          });

          const scoreRes = await this.sendRuntime<MatchScoreResult>({
            type: 'LLM_SCORE_JOB',
            job,
          });

          if (!scoreRes.ok || !scoreRes.data) {
            await this.addLog({
              id: `${Date.now()}-${job.jobId}`,
              timestamp: new Date().toISOString(),
              jobId: job.jobId,
              company: job.company,
              title: job.title,
              location: job.location,
              url: job.url,
              matchScore: null,
              matchReason: scoreRes.error || 'Gemini scoring failed.',
              status: 'Failed',
              mode: settings.automationMode,
              coverLetterUsed: '',
              qaHistory: [],
              note: scoreRes.error,
            });
            await this.reportStatus(
              { currentStepMessage: `Scoring error on ${job.company}: ${scoreRes.error}` },
              { level: 'error', message: `Scoring failed for ${job.company}: ${scoreRes.error}` },
            );
            continue;
          }

          const match = scoreRes.data;
          await this.reportStatus({
            currentJob: {
              jobId: job.jobId,
              title: job.title,
              company: job.company,
              location: job.location,
              url: job.url,
              matchScore: match.score,
              matchReason: match.reason,
            },
          });

          if (match.score < settings.matchThreshold) {
            await this.addLog({
              id: `${Date.now()}-${job.jobId}`,
              timestamp: new Date().toISOString(),
              jobId: job.jobId,
              company: job.company,
              title: job.title,
              location: job.location,
              url: job.url,
              matchScore: match.score,
              matchReason: match.reason,
              status: 'Skipped',
              mode: settings.automationMode,
              coverLetterUsed: '',
              qaHistory: [],
              note: `Score ${match.score} below threshold ${settings.matchThreshold}.`,
            });
            await this.reportStatus(
              { currentStepMessage: `Skipped ${job.company} (score ${match.score} < ${settings.matchThreshold})` },
              { level: 'info', message: `Skipped ${job.title} @ ${job.company} (${match.score}/100): ${match.reason}` },
            );
            if (!(await this.humanDelay(token, 0.55))) return;
            continue;
          }

          const outcome = await this.processEasyApplyModal(job, match, token);
          if (outcome === 'halt') return;
          if (!(await this.humanDelay(token, 1.0))) return;
        }

        // Paginate to next results page
        const nextBtn = queryFirst<HTMLButtonElement>(document, LINKEDIN_SELECTORS.paginationNext);
        if (nextBtn && !nextBtn.disabled && foundNewOnPage && pageNumber < 10) {
          pageNumber += 1;
          await this.reportStatus(
            { phase: 'scanning', currentStepMessage: `Moving to results page ${pageNumber}...` },
            { level: 'info', message: `Advancing to LinkedIn page ${pageNumber}.` },
          );
          nextBtn.click();
          if (!(await this.humanDelay(token, 1.1))) return;
        } else {
          await this.reportStatus(
            {
              phase: 'completed',
              currentStepMessage: `Finished scanning available Easy Apply jobs (${this.processedThisRun} processed).`,
              currentJob: null,
              pendingReview: null,
            },
            {
              level: 'success',
              message: `Completed run: ${this.appliedThisRun} applied, ${this.skippedThisRun} skipped, ${this.needsReviewThisRun} needs review.`,
            },
          );
          return;
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.reportStatus(
        {
          phase: 'error',
          currentStepMessage: `Automation error: ${message}`,
          pendingReview: null,
        },
        { level: 'error', message: `Unexpected error: ${message}` },
      );
    }
  }
}

if (window.__applyPilotVersion !== CONTENT_SCRIPT_VERSION) {
  window.__applyPilotCleanup?.();
  window.__applyPilotVersion = CONTENT_SCRIPT_VERSION;
  const runner = new ApplyPilotRunner();

  const onMessage = (
    message: ExtensionMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: MessageResponse) => void,
  ) => {
    switch (message.type) {
      case 'CS_PING':
        sendResponse({ ok: true, data: { ready: true, version: CONTENT_SCRIPT_VERSION, url: location.href } });
        return false;

      case 'CS_START_AUTOMATION':
        runner.start(message.settings, message.appliedJobIds, message.appliedToday);
        sendResponse({ ok: true });
        return false;

      case 'CS_STOP_AUTOMATION':
        runner.stop();
        sendResponse({ ok: true });
        return false;

      case 'CS_PAUSE_AUTOMATION':
        runner.pause();
        sendResponse({ ok: true });
        return false;

      case 'CS_RESUME_AUTOMATION':
        runner.resume(message.userAnswer);
        sendResponse({ ok: true });
        return false;

      case 'CS_APPROVE_SUBMIT':
        runner.approveSubmit();
        sendResponse({ ok: true });
        return false;

      case 'CS_SKIP_JOB':
        runner.skipCurrent(message.reason);
        sendResponse({ ok: true });
        return false;

      default:
        return false;
    }
  };

  chrome.runtime.onMessage.addListener(onMessage);
  window.__applyPilotCleanup = () => {
    runner.stop();
    try {
      chrome.runtime.onMessage.removeListener(onMessage);
    } catch {
      // Ignore invalidated extension context
    }
  };
}
