# Version history

Current version: `1.22.0`. Related patch releases are grouped below.

## 1.22.0

- Includes open Today tickets throughout their Start date–Due date range, while keeping tickets starting today, due today, or overdue.
- Applies saved ticket exclusions to Today only; Yesterday keeps all personal worklogs and their workload total.
- Adds × to remove a Today ticket from this report and ⊘ to also exclude it from future runs. Both buttons are omitted when copying.
- Saves ticket removals across popup sessions and restores the row if saving fails. Run Plan rebuilds the report using current settings.
- Adds custom Descriptions for Yesterday and Today using `TICKET-ID - Description`, with validation and safe plain-text rendering.
- Updates the website and usage guide, and adds popup regression tests.

## 1.21.0

- Automatically creates GitHub Releases and production ZIPs when the version increases on main.
- Adds blank lines between Work Plan headings and tables, and removes the trailing TS/OE explanation.
- Combines Yesterday and Today in one editable Work Plan table report, replacing Jira Result.
- Uses personal worklogs for Yesterday; Today leaves editable `h/8h` totals and `h/OE` per ticket, with original estimates from Jira and blank notes.
- Includes open tickets starting today alongside tickets due today or overdue.
- Adds saved ticket exclusions for both report sections and workload totals.
- Excludes paid annual leave from KPI working-day requirements.

## 1.20.0–1.20.1

- Adds Light, Dark, and System appearance with a consistent blue accent.
- Adds the SFCC Toolkit URL fix with a saved on/off switch.
- Shares Jira site and Role settings across KPI and reports.
- Uses Completed Date for On Deadline and shows N/A when date data is unavailable.
- Improves security, export performance, and reminder reliability.

## Earlier versions

| Version | Summary |
| --- | --- |
| 1.19.0–1.19.1 | Separate Work Plan and Result tools, a Result date picker, and optional check-in rounding. |
| 1.18.0–1.18.3 | Tool visibility settings, more reliable 1Office month selection, clearer messages, and corrected export field order. |
| 1.17.0 | Monthly KPI with attendance-based work time, deadline tracking, bug fix time, production issues, and NC counts. |
| 1.16.0 | Automatic Jira tabs and clearer SFCC export page guidance. |
| 1.15.0 | API-based Jira reports with configurable queries. |
| 1.14.0 | Central Settings drawer and Jira account name in reports. |
| 1.13.0 | Personal monthly Jira worklogs, saved results, and hours/minutes totals. |
| 1.12.0 | Shared report Owner setting and a complete tool overview on the website. |
| 1.11.0–1.11.1 | Library IDs in batch exports and bold task estimates in Work Plan. |
| 1.10.0–1.10.4 | Jira Report previews, Copy actions, and popup layout improvements. |
| 1.9.0–1.9.3 | Saved batch export settings, filenames, progress, and popup refinements. |
| 1.8.0–1.8.7 | Batch Content Asset Export with parallel processing and improved search handling. |
| 1.7.0 | More compact popup layout and clearer labels. |
| 1.6.0 | Weekday-aware reminders and handling for outdated prompts. |
| 1.5.0–1.5.1 | Feature-based popup organization and check-in request timeouts. |
| 1.4.0–1.4.2 | Expandable tool settings, saved SFCC configuration, and development watch mode. |
| 1.3.0 | Content Asset Export progress feedback. |
| 1.2.0–1.2.1 | TypeScript Content Asset Export with separate site and locale configuration. |
| 1.1.0–1.1.1 | Multi-tool popup, Content Asset Export, and improved checkout rounding. |
| 1.0.0 | Initial check-in reminders, settings, storage, alarms, and badge indicators. |
