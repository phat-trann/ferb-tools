namespace FerbToolsJiraReportPopupFeature {
  const JIRA_REPORT_STORAGE_KEY = 'ferbToolsJiraWorkPlanTables';
  const JIRA_REPORT_SETTINGS_STORAGE_KEY = 'ferbToolsJiraReportSettings';
  const JIRA_SHARED_SETTINGS_STORAGE_KEY = 'ferbToolsJiraSharedSettings';
  const JIRA_WORKLOG_SETTINGS_STORAGE_KEY = 'ferbToolsJiraWorklogSettings';
  const DEFAULT_SITE_URL = 'https://globee-software-ecommerce.atlassian.net';
  const DEFAULT_MY_TASKS_JQL = 'assignee = currentUser() AND statusCategory != Done ORDER BY duedate ASC';
  const DEFAULT_SETTINGS: JiraReportSettings = {
    siteUrl: DEFAULT_SITE_URL,
    role: 'DEV',
    myTasksJql: DEFAULT_MY_TASKS_JQL,
    excludedTicketIds: [],
    descriptionOverrides: {},
  };

  export interface Elements {
    workSection: HTMLDetailsElement;
    roleInput: HTMLInputElement;
    siteUrlInput: HTMLInputElement;
    myTasksJqlInput: HTMLTextAreaElement;
    excludedTicketIdsInput: HTMLTextAreaElement;
    descriptionOverridesInput: HTMLTextAreaElement;
    workGenerateButton: HTMLButtonElement;
    copyWorkButton: HTMLButtonElement;
    workPreview: HTMLDivElement;
  }

  export interface Options {
    elements: Elements;
    setStatus: (status: string) => void;
  }

  export function init(options: Options): void {
    const { elements, setStatus } = options;
    let lastReport: JiraReportResult = { workHtml: '', warnings: [] };
    let busy = false;

    elements.workGenerateButton.addEventListener('click', (event: MouseEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      void generateReport();
    });

    elements.copyWorkButton.addEventListener('click', (event: MouseEvent): void => {
      event.preventDefault();
      void copyPreview(elements.copyWorkButton, elements.workPreview.innerHTML);
    });

    elements.workPreview.addEventListener('click', (event: MouseEvent): void => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLButtonElement>('button[data-report-control]');
      if (!button || !elements.workPreview.contains(button)) return;
      const action = button.dataset.reportControl;
      if (action !== 'remove-ticket' && action !== 'exclude-ticket') return;
      event.preventDefault();
      event.stopPropagation();
      void removeTodayTicket(button, action === 'exclude-ticket');
    });

    async function removeTodayTicket(button: HTMLButtonElement, permanently: boolean): Promise<void> {
      if (busy || button.closest('table') !== getTodayTable()) return;
      const row = button.closest('tr');
      const parent = row?.parentNode;
      if (!row || !parent) return;
      const key = button.dataset.ticketKey ?? row.cells[0]?.querySelector('a')?.textContent ?? '';
      if (!key) return;
      const nextSibling = row.nextSibling;
      busy = true;
      setBusy(true);
      try {
        const settings = permanently ? readSettingsFromForm() : undefined;
        if (settings) settings.excludedTicketIds = normalizeExcludedTicketIds([...settings.excludedTicketIds, key]);
        row.remove();
        const report = { ...lastReport, workHtml: sanitizeReportHtml(elements.workPreview.innerHTML) };
        await writeLastReport(report, settings);
        lastReport = report;
        if (settings) elements.excludedTicketIdsInput.value = settings.excludedTicketIds.join('\n');
        setStatus(permanently
          ? `Đã thêm ${key} vào danh sách loại trừ Today. Gỡ ID trong Settings để hiện lại.`
          : `Đã bỏ ${key} khỏi Today. Run Plan để tạo lại theo config.`);
      } catch (error: unknown) {
        parent.insertBefore(row, nextSibling?.parentNode === parent ? nextSibling : null);
        setStatus(error instanceof Error ? error.message : 'Lưu report đã chỉnh lỗi.');
      } finally {
        setBusy(false);
        busy = false;
      }
    }

    [elements.siteUrlInput, elements.roleInput, elements.myTasksJqlInput, elements.excludedTicketIdsInput, elements.descriptionOverridesInput].forEach((input: HTMLInputElement | HTMLTextAreaElement): void => {
      input.addEventListener('change', (): void => {
        void saveSettings();
      });
    });

    void loadSettings();
    void loadLastReport();

    async function generateReport(): Promise<void> {
      if (busy) return;
      busy = true;
      elements.workSection.open = true;
      setBusy(true, 'Đang lấy Work Plan và worklog...');

      try {
        const settings: JiraReportSettings = readSettingsFromForm();
        await writeSettings(settings);
        const tab: chrome.tabs.Tab = await FerbToolsBackgroundTabs.getOrCreate(elements.siteUrlInput.value, {
          serviceName: 'Jira',
          reuse: 'origin',
        });
        if (typeof tab.id !== 'number') {
          throw new Error('Không tìm thấy Jira tab hợp lệ.');
        }

        const response: JiraReportResponse = await sendTabMessage<JiraReportGenerateMessage, JiraReportResponse>(
          tab.id,
          {
            type: 'RUN_JIRA_REPORT_GENERATE_V7',
            settings,
          }
        );

        if (!response.success || !response.report) {
          throw new Error(response.error ?? 'Generate Jira report lỗi.');
        }

        lastReport = { workHtml: sanitizeReportHtml(response.report.workHtml), warnings: response.report.warnings };
        renderReport(lastReport);
        await writeLastReport(lastReport);
        setStatus(response.report.warnings.length ? response.report.warnings.join(' ') : 'Đã tạo Work Plan.');
      } catch (error: unknown) {
        setStatus(error instanceof Error ? error.message : 'Generate Jira report lỗi.');
      } finally {
        setBusy(false);
        busy = false;
      }
    }

    async function copyPreview(button: HTMLButtonElement, html: string): Promise<void> {
      if (!html.trim()) {
        setStatus('Chưa có report để copy.');
        return;
      }

      const originalText: string = button.textContent ?? 'Copy';
      button.disabled = true;

      try {
        await copyHtmlToClipboard(html);
        button.textContent = 'Copied';
        setStatus('Đã copy report.');
      } catch (error: unknown) {
        setStatus(error instanceof Error ? error.message : 'Copy report lỗi.');
      } finally {
        window.setTimeout((): void => {
          button.textContent = originalText;
          button.disabled = false;
        }, 900);
      }
    }

    function setBusy(isBusy: boolean, status?: string): void {
      elements.workGenerateButton.disabled = isBusy;
      elements.copyWorkButton.disabled = isBusy;
      elements.workGenerateButton.textContent = isBusy ? '...' : 'Run Plan';
      elements.workPreview.querySelectorAll<HTMLButtonElement>('button[data-report-control]').forEach(button => {
        button.disabled = isBusy;
      });
      if (status) setStatus(status);
    }

    async function loadSettings(): Promise<void> {
      try {
        renderSettings(await readSettings());
      } catch (error: unknown) {
        console.error('Failed to load Jira report settings', error);
      }
    }

    async function saveSettings(): Promise<void> {
      try {
        await writeSettings(readSettingsFromForm());
      } catch (error: unknown) {
        setStatus(error instanceof Error ? error.message : 'Lưu Jira report config lỗi.');
      }
    }

    function readSettingsFromForm(): JiraReportSettings {
      return {
        siteUrl: normalizeSiteUrl(elements.siteUrlInput.value, DEFAULT_SETTINGS.siteUrl),
        role: normalizeRole(elements.roleInput.value, DEFAULT_SETTINGS.role),
        myTasksJql: normalizeJql(elements.myTasksJqlInput.value, DEFAULT_SETTINGS.myTasksJql),
        excludedTicketIds: normalizeExcludedTicketIds(elements.excludedTicketIdsInput.value),
        descriptionOverrides: parseDescriptionOverrides(elements.descriptionOverridesInput.value),
      };
    }

    function renderSettings(settings: JiraReportSettings): void {
      elements.siteUrlInput.value = settings.siteUrl;
      elements.roleInput.value = settings.role;
      elements.myTasksJqlInput.value = settings.myTasksJql;
      elements.excludedTicketIdsInput.value = settings.excludedTicketIds.join('\n');
      elements.descriptionOverridesInput.value = Object.entries(settings.descriptionOverrides)
        .map(([key, description]) => `${key} - ${description}`).join('\n');
    }

    async function loadLastReport(): Promise<void> {
      try {
        const report: JiraReportResult | null = await readLastReport();

        if (report) {
          lastReport = {
            workHtml: sanitizeReportHtml(report.workHtml),
            warnings: report.warnings,
          };
          renderReport(lastReport);
        }
      } catch (error: unknown) {
        console.error('Failed to load Jira report cache', error);
      }
    }

    function renderReport(report: JiraReportResult): void {
      elements.workPreview.innerHTML = sanitizeReportHtml(report.workHtml);
      getTodayTable()?.querySelectorAll<HTMLTableRowElement>('tbody > tr').forEach(row => {
        const cell = row.cells[0];
        if (!cell) return;
        const key = cell.querySelector('a')?.textContent ?? 'ticket';
        const actions = [
          { action: 'remove-ticket', className: 'report-remove-ticket', label: '×', title: `Bỏ ${key} khỏi Today` },
          { action: 'exclude-ticket', className: 'report-exclude-ticket', label: '⊘', title: `Luôn loại ${key} khỏi Today (lưu vào Settings)` },
        ];
        for (const action of actions) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = `report-ticket-action ${action.className}`;
          button.dataset.reportControl = action.action;
          button.dataset.ticketKey = key;
          button.setAttribute('contenteditable', 'false');
          button.textContent = action.label;
          button.title = action.title;
          button.setAttribute('aria-label', action.title);
          button.disabled = busy;
          cell.appendChild(button);
        }
      });
    }

    function getTodayTable(): HTMLTableElement | null {
      return elements.workPreview.querySelector<HTMLTableElement>('table[data-report-section="today"]')
        ?? elements.workPreview.querySelectorAll('table').item(1);
    }
  }

  function sanitizeReportHtml(rawHtml: string): string {
    if (!rawHtml.trim()) {
      return '';
    }

    const doc: Document = new DOMParser().parseFromString(rawHtml, 'text/html');
    doc.querySelectorAll('[data-report-control]').forEach(control => control.remove());
    doc.querySelectorAll('p').forEach((paragraph: HTMLParagraphElement): void => {
      if (paragraph.textContent?.trim() === 'TS/OE: Time spent / Original estimate') paragraph.remove();
    });
    const allowedTags = new Set(['UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'BR', 'P', 'DIV', 'SPAN', 'A', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD']);

    function sanitizeNode(node: Node): Node | null {
      if (node.nodeType === Node.TEXT_NODE) {
        return document.createTextNode(node.textContent ?? '');
      }

      if (node.nodeType !== Node.ELEMENT_NODE) {
        return null;
      }

      const element = node as HTMLElement;
      const tagName: string = element.tagName.toUpperCase();

      if (!allowedTags.has(tagName)) {
        const fragment: DocumentFragment = document.createDocumentFragment();
        Array.from(element.childNodes).forEach((child: Node): void => {
          const cleanChild: Node | null = sanitizeNode(child);
          if (cleanChild) {
            fragment.appendChild(cleanChild);
          }
        });
        return fragment;
      }

      const cleanElement: HTMLElement = document.createElement(tagName.toLowerCase());
      if (tagName === 'P') cleanElement.setAttribute('style', 'margin:0;');
      if (tagName === 'TABLE') {
        cleanElement.setAttribute('style', 'border-collapse:collapse; width:100%;');
        const section = element.getAttribute('data-report-section');
        if (section === 'today' || section === 'yesterday') cleanElement.setAttribute('data-report-section', section);
      }
      if (tagName === 'TH' || tagName === 'TD') cleanElement.setAttribute('style', 'border:1px solid #94a3b8; padding:6px; text-align:left;');
      if (tagName === 'A') {
        const href: string = element.getAttribute('href') ?? '';
        try {
          const parsedUrl = new URL(href);
          if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
            cleanElement.setAttribute('href', parsedUrl.toString());
            cleanElement.setAttribute('target', '_blank');
            cleanElement.setAttribute('rel', 'noreferrer noopener');
            cleanElement.setAttribute('style', 'text-decoration:none; color:#0052cc;');
          }
        } catch {}
      }

      Array.from(element.childNodes).forEach((child: Node): void => {
        const cleanChild: Node | null = sanitizeNode(child);
        if (cleanChild) {
          cleanElement.appendChild(cleanChild);
        }
      });

      return cleanElement;
    }

    const container: HTMLDivElement = document.createElement('div');
    Array.from(doc.body.childNodes).forEach((child: Node): void => {
      const cleanChild: Node | null = sanitizeNode(child);
      if (cleanChild) {
        container.appendChild(cleanChild);
      }
    });

    return container.innerHTML;
  }

  async function copyHtmlToClipboard(html: string): Promise<void> {
    const safeHtml: string = sanitizeReportHtml(html);
    const plainText: string = new DOMParser().parseFromString(safeHtml
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/t[dh]>/gi, '\t')
      .replace(/<\/tr>/gi, '\n')
      .replace(/<\/p>/gi, '\n'), 'text/html').body.textContent ?? '';
    if (typeof ClipboardItem === 'undefined') {
      await navigator.clipboard.writeText(plainText);
      return;
    }

    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([safeHtml], { type: 'text/html' }),
        'text/plain': new Blob([plainText], { type: 'text/plain' }),
      }),
    ]);
  }

  async function sendTabMessage<TRequest, TResponse>(tabId: number, message: TRequest): Promise<TResponse> {
    try {
      return await sendMessageToTab<TRequest, TResponse>(tabId, message);
    } catch (error: unknown) {
      if (!isMissingReceiverError(error)) {
        throw error;
      }

      await injectJiraReportContentScript(tabId);
      return sendMessageToTab<TRequest, TResponse>(tabId, message);
    }
  }

  async function sendMessageToTab<TRequest, TResponse>(tabId: number, message: TRequest): Promise<TResponse> {
    return new Promise((resolve: (value: TResponse) => void, reject: (reason?: unknown) => void): void => {
      chrome.tabs.sendMessage(tabId, message, (response: TResponse): void => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }

        if (response === undefined) {
          reject(new Error('Receiving end does not exist'));
          return;
        }

        resolve(response);
      });
    });
  }

  async function injectJiraReportContentScript(tabId: number): Promise<void> {
    return new Promise((resolve: () => void, reject: (reason?: unknown) => void): void => {
      chrome.scripting.executeScript(
        {
          target: { tabId },
          files: ['features/jira-report/content.js'],
        },
        (): void => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }

          resolve();
        }
      );
    });
  }

  function isMissingReceiverError(error: unknown): boolean {
    return error instanceof Error && (error.message.includes('Receiving end does not exist') || error.message.includes('message port closed'));
  }

  async function readLastReport(): Promise<JiraReportResult | null> {
    return new Promise((resolve: (value: JiraReportResult | null) => void): void => {
      chrome.storage.local.get(JIRA_REPORT_STORAGE_KEY, (items: Record<string, unknown>): void => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }

        resolve(normalizeReport(items[JIRA_REPORT_STORAGE_KEY]));
      });
    });
  }

  async function writeLastReport(report: JiraReportResult, settings?: JiraReportSettings): Promise<void> {
    return new Promise((resolve: () => void, reject: (reason?: unknown) => void): void => {
      chrome.storage.local.set(
        {
          [JIRA_REPORT_STORAGE_KEY]: report,
          ...(settings ? { [JIRA_REPORT_SETTINGS_STORAGE_KEY]: settings } : {}),
        },
        (): void => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }

          resolve();
        }
      );
    });
  }

  async function readSettings(): Promise<JiraReportSettings> {
    return new Promise((resolve: (value: JiraReportSettings) => void): void => {
      chrome.storage.local.get([JIRA_REPORT_SETTINGS_STORAGE_KEY, JIRA_SHARED_SETTINGS_STORAGE_KEY, JIRA_WORKLOG_SETTINGS_STORAGE_KEY], (items: Record<string, unknown>): void => {
        if (chrome.runtime.lastError) {
          resolve({ ...DEFAULT_SETTINGS });
          return;
        }

        resolve(normalizeSettings(
          items[JIRA_REPORT_SETTINGS_STORAGE_KEY],
          items[JIRA_SHARED_SETTINGS_STORAGE_KEY],
          items[JIRA_WORKLOG_SETTINGS_STORAGE_KEY]
        ));
      });
    });
  }

  async function writeSettings(settings: JiraReportSettings): Promise<void> {
    return new Promise((resolve: () => void, reject: (reason?: unknown) => void): void => {
      chrome.storage.local.set(
        {
          [JIRA_REPORT_SETTINGS_STORAGE_KEY]: settings,
          [JIRA_SHARED_SETTINGS_STORAGE_KEY]: {
            siteUrl: settings.siteUrl,
            role: settings.role,
          },
        },
        (): void => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }

          resolve();
        }
      );
    });
  }

  function normalizeSettings(candidate: unknown, sharedCandidate?: unknown, worklogCandidate?: unknown): JiraReportSettings {
    const reportSettings: Record<string, unknown> = isRecord(candidate) ? candidate : {};
    const sharedSettings: Record<string, unknown> = isRecord(sharedCandidate) ? sharedCandidate : {};
    const worklogSettings: Record<string, unknown> = isRecord(worklogCandidate) ? worklogCandidate : {};

    return {
      siteUrl: normalizeSiteUrl(sharedSettings.siteUrl ?? worklogSettings.siteUrl ?? reportSettings.siteUrl, DEFAULT_SETTINGS.siteUrl),
      role: normalizeRole(
        sharedSettings.role ?? worklogSettings.role ?? reportSettings.role ?? extractLegacyRole(reportSettings.owner ?? reportSettings.workPlanOwner ?? reportSettings.resultOwner),
        DEFAULT_SETTINGS.role
      ),
      myTasksJql: normalizeJql(reportSettings.myTasksJql, DEFAULT_SETTINGS.myTasksJql),
      excludedTicketIds: normalizeExcludedTicketIds(reportSettings.excludedTicketIds),
      descriptionOverrides: normalizeDescriptionOverrides(reportSettings.descriptionOverrides),
    };
  }

  function normalizeSiteUrl(candidate: unknown, fallback: string): string {
    if (typeof candidate !== 'string') {
      return fallback;
    }
    try {
      const url = new URL(candidate.trim());
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : fallback;
    } catch {
      return fallback;
    }
  }

  function normalizeExcludedTicketIds(candidate: unknown): string[] {
    const text = Array.isArray(candidate)
      ? candidate.filter((value: unknown): value is string => typeof value === 'string').join(' ')
      : typeof candidate === 'string' ? candidate : '';
    return [...new Set(text.toUpperCase().split(/[\s,;]+/).filter(Boolean))];
  }

  function parseDescriptionOverrides(value: string): Record<string, string> {
    const overrides: Record<string, string> = {};
    value.split(/\r?\n/).forEach((line, index) => {
      if (!line.trim()) return;
      const match = line.match(/^\s*([a-z][a-z0-9_]*-\d+)\s+-\s+(.+?)\s*$/i);
      if (!match || !match[2].trim()) {
        throw new Error(`Description tùy chỉnh dòng ${index + 1}: dùng dạng TE20-12345 - Description mới, không để trống Description.`);
      }
      overrides[match[1].toUpperCase()] = match[2].trim();
    });
    return overrides;
  }

  function normalizeDescriptionOverrides(candidate: unknown): Record<string, string> {
    const overrides: Record<string, string> = {};
    if (!isRecord(candidate)) return overrides;
    for (const [key, value] of Object.entries(candidate)) {
      if (/^[a-z][a-z0-9_]*-\d+$/i.test(key.trim()) && typeof value === 'string' && value.trim()) {
        overrides[key.trim().toUpperCase()] = value.trim();
      }
    }
    return overrides;
  }

  function normalizeRole(candidate: unknown, fallback: string): string {
    if (typeof candidate !== 'string') {
      return fallback;
    }
    const normalized: string = candidate.trim().replace(/^\[|\]$/g, '').toUpperCase();
    return normalized || fallback;
  }

  function normalizeJql(candidate: unknown, fallback: string): string {
    return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : fallback;
  }

  function extractLegacyRole(candidate: unknown): string {
    if (typeof candidate !== 'string') {
      return '';
    }

    const parts: string[] = candidate.trim().split(/\s+/);
    return parts.length > 1 ? parts[parts.length - 1] ?? '' : '';
  }

  function normalizeReport(candidate: unknown): JiraReportResult | null {
    if (!isRecord(candidate) || typeof candidate.workHtml !== 'string') {
      return null;
    }

    return {
      workHtml: candidate.workHtml,
      warnings: Array.isArray(candidate.warnings) ? candidate.warnings.filter((warning: unknown): warning is string => typeof warning === 'string') : [],
    };
  }

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }
}
