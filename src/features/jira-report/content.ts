namespace FerbToolsJiraReportContentFeature {
  const WINDOW_FLAG = '__ferbToolsJiraReportBootstrappedV7__';
  const PAGE_SIZE = 100;
  const ISSUE_FIELDS: string[] = ['key', 'summary', 'status', 'timeoriginalestimate', 'duedate', 'customfield_10015', 'parent'];

  interface JiraIssueRow {
    key: string;
    keyUrl: string;
    parent: string;
    summary: string;
    isDone: boolean;
    originalSeconds: number;
    statusName: string;
    dueDate: Date | null;
    startDate: Date | null;
  }

  if (!(window as unknown as Record<string, unknown>)[WINDOW_FLAG]) {
    (window as unknown as Record<string, unknown>)[WINDOW_FLAG] = true;

    chrome.runtime.onMessage.addListener(
      (
        message: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response: JiraReportResponse) => void
      ): boolean | void => {
        if (sender.id !== chrome.runtime.id || !isGenerateMessage(message)) {
          return;
        }

        generateReportsHTML(message.settings)
          .then((report: JiraReportResult): void => {
            sendResponse({ success: true, report });
          })
          .catch((error: unknown): void => {
            console.error('Failed to generate Jira report from API', error);
            sendResponse({
              success: false,
              error: error instanceof Error ? error.message : 'Generate Jira report lỗi.',
            });
          });

        return true;
      }
    );
  }

  async function generateReportsHTML(settings: JiraReportSettings): Promise<JiraReportResult> {
    if (window.location.origin !== normalizeOrigin(settings.siteUrl)) throw new Error('Tab hiện tại không khớp Jira site URL.');
    const today = startOfDay(new Date());
    let previous = addDays(today, -1);
    while (previous.getDay() === 0 || previous.getDay() === 6) previous = addDays(previous, -1);
    const previousKey = dateKey(previous);
    const [myself, yesterdayRows, openRows] = await Promise.all([
      fetchJiraRecord('/rest/api/3/myself'),
      searchIssues(`worklogAuthor = currentUser() AND worklogDate = "${previousKey}"`),
      searchIssues(settings.myTasksJql),
    ]);
    const accountId = readRequiredString(myself.accountId, 'Không xác định được Jira user.');
    const excludedIds = new Set((settings.excludedTicketIds ?? []).map(key => key.trim().toUpperCase()));
    const loggedRows: Array<{ row: JiraIssueRow; seconds: number }> = [];
    for (const row of yesterdayRows) {
      const spent = await fetchDayWorklog(row.key, accountId, previousKey);
      if (spent > 0) loggedRows.push({ row, seconds: spent });
    }
    const todayRows = openRows.filter(row => !excludedIds.has(row.key.toUpperCase()) && !row.isDone && (
      (row.dueDate !== null && row.dueDate.getTime() <= today.getTime()) ||
      row.startDate?.getTime() === today.getTime() ||
      (row.startDate !== null && row.dueDate !== null &&
        row.startDate.getTime() <= today.getTime() && today.getTime() <= row.dueDate.getTime())
    ));
    const yesterdayLabel = previous.getDay() === 5 && today.getDay() === 1 ? 'Last Friday' : 'Yesterday';
    const descriptions = settings.descriptionOverrides ?? {};
    return {
      workHtml: buildTable(`1/ ${yesterdayLabel}`, loggedRows, true, descriptions)
        + '<p><br></p>'
        + buildTable('2/ Today', todayRows.map(row => ({ row, seconds: 0 })), false, descriptions),
      warnings: [],
    };
  }

  function dateKey(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  async function fetchDayWorklog(key: string, accountId: string, day: string): Promise<number> {
    let total = 0;
    let startAt = 0;
    const timestamp = Date.parse(day + 'T00:00:00Z');
    while (true) {
      const params = new URLSearchParams({
        startAt: String(startAt), maxResults: '100',
        startedAfter: String(timestamp - 86400000), startedBefore: String(timestamp + 172800000),
      });
      const page = await fetchJiraRecord(`/rest/api/3/issue/${encodeURIComponent(key)}/worklog?${params}`);
      const logs: unknown[] = Array.isArray(page.worklogs) ? page.worklogs : [];
      for (const log of logs) {
        if (!isRecord(log) || !isRecord(log.author) || log.author.accountId !== accountId) continue;
        if (readOptionalString(log.started).slice(0, 10) === day) total += seconds(log.timeSpentSeconds);
      }
      startAt += logs.length;
      if (!logs.length || startAt >= seconds(page.total)) break;
    }
    return total;
  }

  function seconds(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
  }

  function duration(value: number): string {
    const minutes = Math.round(value / 60);
    const hours = Math.floor(minutes / 60);
    return (hours ? hours + 'h' : '') + (minutes % 60 ? (minutes % 60) + 'm' : '') || '0m';
  }

  function buildTable(label: string, entries: Array<{ row: JiraIssueRow; seconds: number }>, logged: boolean, descriptions: Record<string, string>): string {
    const total = entries.reduce((sum, entry) => sum + (logged ? entry.seconds : entry.row.originalSeconds), 0);
    const heading = `<p><strong>${label} - Total workload: ${logged ? duration(total) : 'h'}/8h</strong></p>${logged ? '<p><br></p>' : ''}`;
    const rows = entries.map(({ row, seconds: spent }) => {
      const override = descriptions[row.key.toUpperCase()];
      const description = typeof override === 'string' && override.trim()
        ? escapeHtml(override.trim())
        : [row.summary, row.parent].filter(Boolean).map(escapeHtml).join(' | ');
      const due = row.dueDate ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }).format(row.dueDate).replace(/ /g, '-') : '';
      const estimate = duration(row.originalSeconds);
      return `<tr><td><a href="${escapeHtml(row.keyUrl)}">${escapeHtml(row.key)}</a></td><td>${description}</td><td>${due}</td><td>${escapeHtml(row.statusName)}</td><td>${logged ? duration(spent) : 'h'}/${estimate}</td><td><br></td></tr>`;
    }).join('');
    return heading + `<table data-report-section="${logged ? 'yesterday' : 'today'}"><thead><tr><th>Ticket</th><th>Description</th><th>Due date</th><th>Status</th><th>TS/OE</th><th>Note</th></tr></thead><tbody>` + rows + '</tbody></table>';
  }

  async function searchIssues(jql: string): Promise<JiraIssueRow[]> {
    const normalizedJql: string = jql.trim();
    if (!normalizedJql) {
      throw new Error('Jira Report JQL không được để trống.');
    }

    const issuesByKey: Map<string, JiraIssueRow> = new Map<string, JiraIssueRow>();
    let nextPageToken: string | null = null;

    while (true) {
      const requestBody: Record<string, unknown> = {
        jql: normalizedJql,
        fields: ISSUE_FIELDS,
        maxResults: PAGE_SIZE,
      };

      if (nextPageToken) {
        requestBody.nextPageToken = nextPageToken;
      }

      const page: Record<string, unknown> = await fetchJiraRecord('/rest/api/3/search/jql', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      });
      const issues: unknown[] = Array.isArray(page.issues) ? page.issues : [];

      issues.forEach((candidate: unknown): void => {
        const row: JiraIssueRow | null = parseIssue(candidate);
        if (row) {
          issuesByKey.set(row.key, row);
        }
      });

      const token: string = readOptionalString(page.nextPageToken);
      if (page.isLast === true || !token || issues.length === 0) {
        break;
      }

      nextPageToken = token;
    }

    return Array.from(issuesByKey.values());
  }

  function parseIssue(candidate: unknown): JiraIssueRow | null {
    if (!isRecord(candidate)) {
      return null;
    }

    const key: string = readOptionalString(candidate.key);
    if (!key) {
      return null;
    }

    const fields: Record<string, unknown> = isRecord(candidate.fields) ? candidate.fields : {};
    const status: Record<string, unknown> = isRecord(fields.status) ? fields.status : {};
    const statusCategory: Record<string, unknown> = isRecord(status.statusCategory) ? status.statusCategory : {};
    const statusName: string = readOptionalString(status.name);
    const parent: Record<string, unknown> = isRecord(fields.parent) ? fields.parent : {};
    const parentFields: Record<string, unknown> = isRecord(parent.fields) ? parent.fields : {};

    return {
      key,
      keyUrl: `${window.location.origin}/browse/${encodeURIComponent(key)}`,
      parent: readOptionalString(parentFields.summary) || readOptionalString(parent.key),
      summary: readOptionalString(fields.summary),
      isDone: readOptionalString(statusCategory.key).toLowerCase() === 'done' || /done/i.test(statusName),
      originalSeconds: seconds(fields.timeoriginalestimate),
      statusName,
      dueDate: parseJiraDate(fields.duedate),
      startDate: parseJiraDate(fields.customfield_10015),
    };
  }

  async function fetchJiraRecord(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
    const response: Response = await fetch(new URL(path, window.location.origin).toString(), {
      credentials: 'include',
      ...init,
    });
    const loginReason: string = response.headers.get('X-Seraph-Loginreason') ?? '';

    if (/AUTHENTICATED_FAILED|AUTHENTICATION_DENIED/i.test(loginReason)) {
      throw new Error('Jira session không hợp lệ. Đăng nhập lại Jira rồi thử lại.');
    }

    if (!response.ok) {
      const detail: string = await readJiraError(response);
      throw new Error(`Jira API ${response.status}${detail ? `: ${detail}` : ''}`);
    }

    const contentType: string = response.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
      throw new Error('Jira không trả JSON. Kiểm tra trạng thái đăng nhập rồi thử lại.');
    }

    const body: unknown = await response.json();
    if (!isRecord(body)) {
      throw new Error('Jira trả về dữ liệu không hợp lệ.');
    }

    return body;
  }

  async function readJiraError(response: Response): Promise<string> {
    try {
      const body: unknown = await response.json();
      if (!isRecord(body)) {
        return '';
      }

      const messages: string[] = Array.isArray(body.errorMessages)
        ? body.errorMessages.filter((value: unknown): value is string => typeof value === 'string')
        : [];

      if (isRecord(body.errors)) {
        Object.values(body.errors).forEach((value: unknown): void => {
          if (typeof value === 'string') {
            messages.push(value);
          }
        });
      }

      return messages.join(' ') || readOptionalString(body.message);
    } catch (_error: unknown) {
      return '';
    }
  }

  function parseJiraDate(candidate: unknown): Date | null {
    const value: string = readOptionalString(candidate);
    const match: RegExpMatchArray | null = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) {
      return null;
    }

    const year: number = Number(match[1]);
    const month: number = Number(match[2]);
    const day: number = Number(match[3]);
    const date: Date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
  }

  function normalizeText(value: string | null | undefined): string {
    return (value ?? '').replace(/\s+/g, ' ').trim();
  }

  function readRequiredString(value: unknown, errorMessage: string): string {
    const normalized: string = readOptionalString(value);
    if (!normalized) {
      throw new Error(errorMessage);
    }
    return normalized;
  }

  function readOptionalString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  function startOfDay(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function addDays(date: Date, days: number): Date {
    const nextDate: Date = new Date(date);
    nextDate.setDate(nextDate.getDate() + days);
    return nextDate;
  }

  function escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttribute(value: string): string {
    return escapeHtml(value);
  }

  function isGenerateMessage(message: unknown): message is JiraReportGenerateMessage {
    if (!isRecord(message) || message.type !== 'RUN_JIRA_REPORT_GENERATE_V7' || !isRecord(message.settings)) {
      return false;
    }

    return (
      typeof message.settings.siteUrl === 'string' &&
      typeof message.settings.role === 'string' &&
      typeof message.settings.myTasksJql === 'string'
    );
  }

  function normalizeOrigin(siteUrl: string): string {
    try {
      return new URL(siteUrl).origin;
    } catch {
      throw new Error('Jira site URL không hợp lệ.');
    }
  }

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }
}
