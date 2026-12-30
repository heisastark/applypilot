# ApplyPilot — LinkedIn Easy Apply AI Assistant

A lightweight **Manifest V3 Chrome Extension** (TypeScript + Vite + React + Tailwind CSS Side Panel) that helps you find, score, fill, log, and apply to **LinkedIn Easy Apply** jobs using **Gemini (`gemini-3.5-flash-lite`)** — with zero external backend. Everything runs locally and persists in `chrome.storage.local`.

---

## Features

- **Minimal Manifest V3 Architecture:** Uses only `storage`, `activeTab`, `scripting`, `sidePanel`, and `downloads` permissions.
- **Side Panel Control Center:** Three compact tabs (**Run**, **Settings**, **Logs**) right beside LinkedIn.
- **Direct Gemini Integration (`gemini-3.5-flash-lite`):** Scores Job Descriptions against your cached resume (`0–100`) and answers screening questions with strict JSON output (`{ answer, confidence, needsHumanReview }`) to prevent hallucination.
- **Deterministic Profile First:** Contact info, LinkedIn/GitHub/Portfolio URLs, work authorization, sponsorship, notice period, CTC, relocation/hybrid willingness, and per-skill years of experience are filled directly from your Structured Profile before calling Gemini.
- **Cover Letter Template:** Supports raw template text or fetching a publicly shared Google Doc URL. Replaces `{{COMPANY_NAME}}` (and optional `{{ROLE_TITLE}}`) verbatim without rewriting your wording unless you explicitly toggle AI tailoring on.
- **Resume Caching:** Cache `resume.md` / `.txt` for AI context plus an optional `resume.pdf` (up to 3.5 MB) for LinkedIn file upload fields.
- **3 Automation Modes:**
  - **Dry Run:** Fills forms, highlights fields, skips clicking Submit, and logs what would have happened.
  - **Review & Pause:** Fills all steps and stops right before **Submit application** so you can inspect and click **Approve & Submit**.
  - **Auto Apply:** Automatically submits when match score >= threshold and every required question is confidently answered.
- **Safety & Anti-Detection Guardrails:**
  - Randomized human-like delays (`1.5s – 4.5s` configurable)
  - Hard daily cap + per-run application limit
  - Instant **Emergency Stop** and **Pause / Resume**
  - Automatic pause & alert if a LinkedIn CAPTCHA / security verification challenge is detected
  - Sensitive/demographic questions and low-confidence answers (`< 0.7`) pause for manual input instead of guessing
- **Logs & Export:** Searchable, filterable dashboard with `Applied Today`, `Total Applied`, `Skipped`, and `Needs Review` counters, expandable Q&A history, and one-click **CSV** / **JSON** export.

---

## Project Structure

```text
job-auto-apply-chrome-ext/
├── manifest.json                   # Manifest V3 config
├── sidepanel.html                  # Side Panel HTML entry
├── vite.config.ts                  # Builds side panel + service worker + copies manifest
├── vite.content.config.ts          # Builds self-contained IIFE content script
├── scripts/generate-icons.mjs      # Generates extension PNG icons (16, 48, 128)
├── public/icons/                   # Generated icons
└── src/
    ├── background/
    │   └── serviceWorker.ts        # Message routing, Gemini calls, tab & download orchestration
    ├── content/
    │   ├── linkedin.ts             # State-machine scraper, Easy Apply stepper, React-safe form filler
    │   └── selectors.ts            # Centralized LinkedIn DOM selectors (easy to update)
    ├── sidepanel/
    │   ├── App.tsx                 # Main Side Panel state & tab shell
    │   ├── api.ts                  # Typed runtime messaging helpers
    │   ├── main.tsx                # React mount
    │   ├── styles.css              # Tailwind CSS v4 styles
    │   └── components/
    │       ├── Header.tsx          # Brand, live phase badge, emergency Stop, tab switcher
    │       ├── RunTab.tsx          # Mode switch, controls, human-in-loop review card, live feed
    │       ├── SettingsTab.tsx     # API, targets, resume, profile (Form/JSON), cover letter
    │       └── LogsTab.tsx         # Counters, filters, expandable Q&A logs, CSV/JSON export
    └── utils/
        ├── llm.ts                  # Gemini API client + strict JSON prompts + Google Doc fetcher
        ├── profileMatcher.ts       # Deterministic profile matcher & cover letter renderer
        ├── storage.ts              # Typed chrome.storage.local wrapper + URL builder + CSV/JSON export
        └── types.ts                # Shared TypeScript types & message contracts
```

---

## Build & Install (Unpacked Extension)

1. **Install dependencies** (Node.js 20+ recommended):
   ```bash
   npm install
   ```

2. **Generate icons** (optional — icons are already generated in `public/icons/`):
   ```bash
   npm run generate:icons
   ```

3. **Type-check and build:**
   ```bash
   npm run build
   ```
   This outputs the ready-to-load Chrome extension to `dist/`:
   - `dist/manifest.json`
   - `dist/sidepanel.html`
   - `dist/background/serviceWorker.js`
   - `dist/content/linkedin.js` (self-contained IIFE)
   - `dist/icons/icon{16,48,128}.png`

4. **Load in Chrome:**
   - Open `chrome://extensions`
   - Enable **Developer mode** (top-right toggle)
   - Click **Load unpacked**
   - Select the **`dist/`** folder inside this repository

5. **Pin & open ApplyPilot:**
   - Pin **ApplyPilot** from the Chrome toolbar puzzle menu
   - Click the ApplyPilot icon to open the Side Panel

---

## Quick Start Usage

1. Open the **Settings** tab in ApplyPilot:
   - Enter your **Gemini API key** (stored only in `chrome.storage.local`) and click **Test**.
   - Configure **Job Search Targets** (roles, locations, work mode, date posted, blacklist, max/run, daily cap).
   - Load your **`resume.md` / `.txt`** (and optional **`resume.pdf`**).
   - Fill out **Structured Profile & Experience** (or toggle **JSON** mode to paste/edit directly).
   - Set your **Cover Letter Template** (leave **Keep exact wording** enabled so only `{{COMPANY_NAME}}` / `{{ROLE_TITLE}}` are replaced).
   - Click **Save All Settings**.
2. Open the **Run** tab:
   - Start in **Dry Run** mode first to verify selector matching, match scoring, and form filling without submitting.
   - Click **Search & Run** (opens a filtered LinkedIn Easy Apply search automatically) or navigate to your own LinkedIn Jobs search tab and click **Start on Current LinkedIn Tab**.
   - Switch to **Review & Pause** for supervised submissions, or **Auto Apply** once you trust your profile answers.
3. Inspect the **Logs** tab to search/filter results, review AI Q&A history, and click **Export CSV** or **JSON**.

---

## Updating LinkedIn DOM Selectors

LinkedIn occasionally changes CSS classes or DOM structure. All selectors are isolated in [`src/content/selectors.ts`](src/content/selectors.ts) as ordered fallback arrays. After updating selectors, re-run `npm run build` and click **Reload** on the extension card in `chrome://extensions`.

---

## Privacy & Responsible Use

- Your API key, resume, profile details, and application logs never leave your browser except for requests sent directly to Google's Gemini API (`generativelanguage.googleapis.com`) and, if you click Fetch, publicly shared Google Docs (`docs.google.com`).
- Automated interactions may conflict with LinkedIn's Terms of Service. Keep conservative delays and daily caps, use **Dry Run** / **Review & Pause** responsibly, and always stop if prompted by a security check.
