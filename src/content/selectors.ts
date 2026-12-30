/**
 * Centralized LinkedIn DOM selectors for ApplyPilot.
 *
 * Covers:
 * - Authenticated Ember layout (li.jobs-search-results__list-item / data-occludable-job-id)
 * - Authenticated SDUI/React layout ([data-view-name="job-card"] / div[data-job-id])
 * - Public / two-pane SERP layout (ul.jobs-search__results-list > li > div.base-card)
 */
export const LINKEDIN_SELECTORS = {
  // Job search list & scrollable container
  jobListContainer: [
    '.jobs-search-results-list',
    '.scaffold-layout__list',
    'section.two-pane-serp-page__results-list',
    'ul.jobs-search__results-list',
    '[data-results-list-top-scroll-sentinel]',
    '[data-testid="jobs-search-results-list"]',
    'main [role="list"]',
  ],
  jobCard: [
    'li.scaffold-layout__list-item[data-occludable-job-id]',
    'li.jobs-search-results__list-item[data-occludable-job-id]',
    '[data-view-name="job-card"]',
    'div.job-card-container[data-job-id]',
    'div[data-job-id]',
    'li[data-occludable-job-id]',
    'div.base-search-card[data-entity-urn*="jobPosting"]',
    'div.base-card[data-entity-urn*="jobPosting"]',
    '[data-entity-urn*="jobPosting"]',
    '[data-chameleon-result-urn*="jobPosting"]',
    'li.scaffold-layout__list-item',
    'li.jobs-search-results__list-item',
    'div.job-card-container',
    'div.job-card-list',
    'div.base-search-card',
    '.base-card',
    'ul.jobs-search__results-list > li',
  ],
  jobCardLink: [
    'a.base-card__full-link',
    'a.job-card-container__link',
    'a.job-card-list__title--link',
    'a[href*="/jobs/view/"]',
    'a[href*="currentJobId="]',
  ],
  jobCardTitle: [
    'h3.base-search-card__title',
    '.job-card-list__title--link strong',
    '.job-card-list__title--link',
    '.job-card-container__link strong',
    '.artdeco-entity-lockup__title',
    '.base-search-card__title',
    'a[href*="/jobs/view/"] strong',
    'a[href*="/jobs/view/"]',
  ],
  jobCardCompany: [
    'h4.base-search-card__subtitle a',
    'h4.base-search-card__subtitle',
    '.artdeco-entity-lockup__subtitle',
    '.job-card-container__primary-description',
    '.job-card-container__company-name',
    '.base-search-card__subtitle',
  ],
  jobCardLocation: [
    'span.job-search-card__location',
    '.artdeco-entity-lockup__caption',
    '.job-card-container__metadata-wrapper li',
    '.job-card-container__metadata-item',
    '.job-search-card__location',
  ],
  jobCardFooterItems: [
    '.job-card-container__footer-item',
    '.job-card-container__footer-job-state',
    '.job-card-list__footer-wrapper li',
    '.job-search-card__easy-apply-label',
    '.result-benefits__text',
  ],
  paginationNext: [
    'button.jobs-search-pagination__button--next',
    'button[aria-label="View next page"]',
    'button[aria-label*="next page" i]',
    'button[aria-label*="Next" i]',
    'button[data-testid="pagination-controls-next-button-visible"]',
  ],
  showMoreJobsButton: [
    'button.infinite-scroller__show-more-button',
  ],

  // Job details pane (right side)
  detailsPane: [
    '.jobs-search__job-details--wrapper',
    '.jobs-search__job-details--container',
    '.jobs-details__main-content',
    '.scaffold-layout__detail',
    'section.two-pane-serp-page__detail-view',
    'div.details-pane__content',
    '.job-view-layout',
    'main',
  ],
  detailsTitle: [
    '.job-details-jobs-unified-top-card__job-title h1',
    '.job-details-jobs-unified-top-card__job-title a',
    '.job-details-jobs-unified-top-card__job-title',
    '.jobs-unified-top-card__job-title',
    'h2.top-card-layout__title',
    '.top-card-layout__title',
    '.topcard__title',
    'h1.t-24',
    'h1',
  ],
  detailsCompany: [
    '.job-details-jobs-unified-top-card__company-name a',
    '.job-details-jobs-unified-top-card__company-name',
    '.jobs-unified-top-card__company-name a',
    '.jobs-unified-top-card__company-name',
    'a.topcard__org-name-link',
    '.topcard__org-name-link',
    'a[href*="/company/"]',
  ],
  detailsLocation: [
    '.job-details-jobs-unified-top-card__tertiary-description-container .tvm__text',
    '.job-details-jobs-unified-top-card__primary-description-container .tvm__text',
    '.job-details-jobs-unified-top-card__bullet',
    '.jobs-unified-top-card__bullet',
    'span.topcard__flavor--bullet',
    '.topcard__flavor--bullet',
  ],
  detailsDescription: [
    '#job-details',
    '.jobs-description__content',
    '.jobs-description-content__text',
    '.jobs-box__html-content',
    '.description__text--rich .show-more-less-html__markup',
    '.description__text--rich',
    '.show-more-less-html__markup',
    '[data-testid="expandable-text-box"]',
    'article',
  ],
  easyApplyButton: [
    'button.jobs-apply-button[aria-label*="Easy Apply" i]',
    'button[aria-label*="Easy Apply" i]',
    'button.jobs-apply-button',
    'div.jobs-apply-button--top-card button',
    'button.apply-button[data-tracking-control-name="public_jobs_apply-link-onsite"]',
    'button.apply-button--default.top-card-layout__cta',
    'a[aria-label*="Easy Apply" i]',
    'button',
  ],
  alreadyAppliedBadge: [
    '.jobs-s-apply__application-link',
    '.post-apply-timeline',
    '.artdeco-inline-feedback--success',
  ],

  // Easy Apply modal
  modal: [
    'div.jobs-easy-apply-modal[role="dialog"]',
    'div.artdeco-modal[data-test-modal-id="easy-apply-modal"]',
    'div[role="dialog"].jobs-easy-apply-modal',
    'div[role="dialog"].artdeco-modal',
    'div[role="dialog"]',
  ],
  modalContent: [
    '.jobs-easy-apply-content',
    '.jobs-easy-apply-modal__content',
    '.artdeco-modal__content',
  ],
  modalDismiss: [
    'button[aria-label="Dismiss"]',
    'button[aria-label*="Close" i]',
    'button.artdeco-modal__dismiss',
  ],
  modalDiscardConfirm: [
    'button[data-control-name="discard_application_confirm_btn"]',
    'button[data-test-dialog-secondary-btn]',
  ],
  modalFooter: [
    'footer',
    '.jobs-easy-apply-modal__footer',
  ],
  modalErrorMessages: [
    '.artdeco-inline-feedback--error .artdeco-inline-feedback__message',
    '.artdeco-inline-feedback--error',
    '[role="alert"]',
  ],
  formElementGroup: [
    '.jobs-easy-apply-form-section__grouping',
    '.fb-dash-form-element',
    'fieldset',
  ],
  typeaheadSuggestions: [
    'div.basic-typeahead__triggered-content [role="option"]',
    'ul[role="listbox"] [role="option"]',
    '.search-typeahead-v2__hit',
  ],

  // Security / CAPTCHA detection
  captchaSignals: [
    'iframe[src*="recaptcha"]',
    'iframe[src*="hcaptcha"]',
    'iframe[src*="captcha"]',
    '#captcha-internal',
    '.captcha-challenge',
    '[data-test-id="captcha"]',
  ],
} as const;

export function queryFirst<T extends Element = HTMLElement>(
  root: ParentNode,
  selectors: readonly string[],
): T | null {
  for (const selector of selectors) {
    const found = root.querySelector<T>(selector);
    if (found) return found;
  }
  return null;
}

export function queryAllMerged<T extends Element = HTMLElement>(
  root: ParentNode,
  selectors: readonly string[],
): T[] {
  for (const selector of selectors) {
    const found = Array.from(root.querySelectorAll<T>(selector));
    if (found.length > 0) return found;
  }
  return [];
}
