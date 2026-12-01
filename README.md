# FerbTools

A Chrome extension for check-in reminders, SFCC content exports, and personal Jira reports. Made by Ferb.

Current version: `1.22.0` · [Download](https://github.com/phat-trann/ferb-tools/releases) · [Version history](CHANGELOG.md)

## Features

| Tool | What it does |
| --- | --- |
| Check-in Reminder | Save your check-in time and get a checkout reminder, with optional time rounding. |
| Content Asset Export | Export one SFCC content asset as XML from its detail page. |
| Content Asset List Export | Export multiple assets into one XML file from the content search page. |
| Monthly KPI | Review work time, deadlines, bug fixing, production issues, and NCs for a selected month. |
| Jira Work Plan | Copy editable Yesterday / Today tables with worklogs, estimates, and blank notes. Remove Today tickets before copying. |
| Fix SFCC Toolkit URL | Automatically correct Storefront Editing links on STG and DEV sites. |

## Install

1. Download `ferbtools-production.zip` from [Releases](https://github.com/phat-trann/ferb-tools/releases) and unzip it.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Select **Load unpacked** and choose the extracted folder.

## Use

Open FerbTools from the Chrome toolbar. Select the gear icon for Settings.

- Choose Light, Dark, or System appearance and hide tools you do not use.
- In Settings, list ticket IDs to exclude from Today (separate with newlines, commas, or semicolons), then Run Plan. Yesterday is unchanged.
- Override a ticket's Description in Settings with one `TE20-12345 - Daily report` per line. Applies to both Yesterday and Today on Run Plan; delete the line to use Jira's description again.
- After generating Work Plan, click × beside a Today ticket to remove it from this report, or ⊘ to also save it to exclusions for future runs. Remove the ID in Settings to undo a saved exclusion. Run Plan rebuilds the list using your exclusions.
- Set check-in hours and rounding, SFCC locales and site mapping, or Jira/1Office URLs, Role, and report queries.
- For SFCC exports, open the content detail page for one asset or the content search page for multiple assets.
- For Jira and KPI tools, sign in to Jira and 1Office as needed. FerbTools opens or reuses their tabs automatically.
- Select a month and press **Start** for KPI, or use **Run Plan** and **Copy** for reports.

### Monthly KPI

Paid annual leave (`1P`) and unpaid leave (`0KL`) do not count as working days.

Work Plan uses your previous weekday's worklogs (Friday on Monday). From My tasks JQL, Today includes open tasks whose Start date–Due date range includes today (both dates inclusive), tasks starting today, and overdue tasks. Workload is compared with an 8-hour day.

Fill in Today’s hours yourself: the heading shows `h/8h`, and each ticket shows `h/OE`, with OE taken from Jira’s Original Estimate.

The current month is selected by default. Calculations run through yesterday, using actual attendance from 1Office.

| Metric | Target |
| --- | --- |
| Working time | At least 95% of 8 hours per attendance day. |
| On Deadline | At least 95% of completed tasks with both Completed Date and Due date finished on time. |
| Bug fix time | At most 10% of total logged time on tasks prefixed `[BUG-ROLE]`. |
| Production Issue | None; check the manual box if an issue occurred. |
| Process compliance | At most 1 NC task. |

A failed metric makes the overall result **FAIL**. On Deadline shows **N/A** if no tasks have both dates; when all other metrics pass, the overall result is also N/A.

## Development

Requires `nvm` and Chrome. Run commands from the project folder:

```bash
source ~/.nvm/nvm.sh
nvm use
npm ci
npm run build
```

Load `dist` as an unpacked extension. After `nvm use`, these commands are available:

| Command | Purpose |
| --- | --- |
| `npm run watch` | Rebuild while editing. |
| `npm run typecheck` | Check TypeScript. |
| `npm run version:check` | Verify release versions and changelog notes. |
| `node --test tests/*.test.cjs` | Run regression tests. |
| `npm run pack:production` | Typecheck, build, and create `ferbtools-production.zip`. |

Source code lives in `src`, extension assets in `static`, and the website in `docs`. Generated files go into `dist`.

## Releases

Group related changes into one release. Use a patch for fixes, a minor version for new features, and a major version for breaking changes.

1. Keep versions aligned in `package.json`, `package-lock.json`, `static/manifest.json`, `static/pages/popup.html`, this README, and `docs/index.html`.
2. Summarize the release in [CHANGELOG.md](CHANGELOG.md).
3. Run `nvm use`, tests, and `npm run pack:production`. Check the extension in Chrome and confirm the ZIP manifest has the same version.

Push to `main` after increasing the version. GitHub Actions runs tests, builds the ZIP, and publishes `v<version>` with the package, SHA-256 checksum, and notes from CHANGELOG. Unchanged or already published versions are skipped. You can retry an unpublished version from **Actions → FerbTools release → Run workflow** on `main`; an existing version tag must point to the same commit.
