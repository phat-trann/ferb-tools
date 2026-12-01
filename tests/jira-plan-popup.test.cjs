const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { JSDOM } = require('jsdom');

const REPORT_KEY = 'ferbToolsJiraWorkPlanTables';
const SETTINGS_KEY = 'ferbToolsJiraReportSettings';
const popupHtml = fs.readFileSync('static/pages/popup.html', 'utf8');
const popupScript = ts.transpileModule(fs.readFileSync('src/features/jira-report/popup.ts', 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

function reportHtml(markSections = true) {
  const row = key => `<tr><td><a href="https://jira.example.com/browse/${key}">${key}</a></td><td>Task</td><td>01-Dec-26</td><td>New</td><td>h/1h</td><td><br></td></tr>`;
  const table = (section, rows) => `<table${markSections ? ` data-report-section="${section}"` : ''}><thead><tr><th>Ticket</th><th>Description</th><th>Due date</th><th>Status</th><th>TS/OE</th><th>Note</th></tr></thead><tbody>${rows}</tbody></table>`;
  return '<p><strong>1/ Yesterday - Total workload: 1h/8h</strong></p><p><br></p>'
    + table('yesterday', row('SAME-1'))
    + '<p><br></p><p><strong>2/ Today - Total workload: h/8h</strong></p>'
    + table('today', row('SAME-1') + row('TODAY-2'));
}

async function settle() {
  await new Promise(resolve => setImmediate(resolve));
}

async function setup(t, store = {}, generatedHtml = reportHtml()) {
  const dom = new JSDOM(popupHtml, { runScripts: 'outside-only', url: 'https://extension.example.com/popup.html' });
  t.after(() => dom.window.close());
  const { window } = dom;
  const clipboard = [];
  const messages = [];
  const statuses = [];
  window.Blob = Blob;
  window.ClipboardItem = class { constructor(data) { this.data = data; } };
  Object.defineProperty(window.navigator, 'clipboard', { value: {
    write: async items => clipboard.push(items[0].data),
    writeText: async text => clipboard.push({ text }),
  } });
  window.chrome = {
    runtime: {},
    storage: { local: {
      get(keys, callback) { callback(store); },
      set(items, callback) { Object.assign(store, structuredClone(items)); callback(); },
    } },
    tabs: { sendMessage(tabId, message, callback) {
      messages.push(structuredClone(message));
      callback({ success: true, report: { workHtml: generatedHtml, warnings: [] } });
    } },
  };
  window.FerbToolsBackgroundTabs = { getOrCreate: async () => ({ id: 1 }) };
  window.eval(popupScript);
  const elements = Object.fromEntries(Object.entries({
    workSection: 'jira-work-plan-section',
    roleInput: 'jira-report-role',
    siteUrlInput: 'jira-worklog-site-url',
    myTasksJqlInput: 'jira-report-my-tasks-jql',
    excludedTicketIdsInput: 'jira-report-excluded-ticket-ids',
    descriptionOverridesInput: 'jira-report-description-overrides',
    workGenerateButton: 'jira-work-plan-generate-button',
    copyWorkButton: 'jira-report-copy-work-button',
    workPreview: 'jira-report-work-preview',
  }).map(([name, id]) => [name, window.document.getElementById(id)]));
  window.FerbToolsJiraReportPopupFeature.init({ elements, setStatus: status => statuses.push(status) });
  await settle();
  return { window, elements, store, clipboard, messages, statuses };
}

test('Today removal preserves Yesterday and edits, persists without controls, and resets on generation', async t => {
  const harness = await setup(t, {
    [REPORT_KEY]: { workHtml: reportHtml(), warnings: ['Saved warning'] },
    [SETTINGS_KEY]: { siteUrl: 'https://jira.example.com' },
  });
  const { elements, store, messages } = harness;
  assert.equal(elements.excludedTicketIdsInput.value, '');
  assert.equal(elements.descriptionOverridesInput.value, '');
  const tables = elements.workPreview.querySelectorAll('table');
  assert.equal(tables[0].querySelectorAll('button').length, 0);
  assert.equal(tables[1].querySelectorAll('button').length, 4);
  const remainingRow = tables[1].tBodies[0].rows[1];
  remainingRow.cells[4].textContent = '2h/1h';
  remainingRow.cells[5].textContent = 'My note';
  const removeButton = tables[1].querySelector('button');
  assert.equal(removeButton.getAttribute('contenteditable'), 'false');
  assert.equal(removeButton.getAttribute('aria-label'), 'Bỏ SAME-1 khỏi Today');
  removeButton.innerHTML = '<span>×</span>';
  removeButton.firstChild.click();
  await settle();
  assert.equal(tables[0].tBodies[0].rows.length, 1);
  assert.equal(tables[1].tBodies[0].rows.length, 1);
  assert.equal(tables[1].querySelector('a').textContent, 'TODAY-2');
  assert.equal(remainingRow.cells[5].textContent, 'My note');
  assert.ok(store[REPORT_KEY].workHtml.includes('2h/1h'));
  assert.ok(!store[REPORT_KEY].workHtml.includes('data-report-control'));
  assert.ok(!store[REPORT_KEY].workHtml.includes('×'));
  assert.deepEqual(store[REPORT_KEY].warnings, ['Saved warning']);
  assert.ok(elements.workPreview.textContent.includes('2/ Today - Total workload: h/8h'));

  const reopened = await setup(t, structuredClone(store));
  const reopenedTables = reopened.elements.workPreview.querySelectorAll('table');
  assert.equal(reopenedTables[1].querySelectorAll('button').length, 2);
  assert.equal(reopenedTables[1].tBodies[0].rows[0].cells[5].textContent, 'My note');
  reopenedTables[1].querySelector('button').click();
  await settle();
  assert.equal(reopenedTables[1].tBodies[0].rows.length, 0);
  assert.equal(reopenedTables[0].tBodies[0].rows.length, 1);

  elements.workGenerateButton.click();
  await settle();
  assert.equal(elements.workGenerateButton.disabled, false);
  assert.equal(elements.workPreview.querySelectorAll('table')[1].tBodies[0].rows.length, 2);
  assert.equal(elements.workPreview.querySelectorAll('button').length, 4);
  assert.deepEqual(messages[0].settings.excludedTicketIds, []);
  assert.deepEqual(store[SETTINGS_KEY].excludedTicketIds, []);
});

test('Description overrides normalize IDs, preserve text, save, reload, and reach generation', async t => {
  const { elements, window, store, messages } = await setup(t, {
    [SETTINGS_KEY]: { descriptionOverrides: { ' same-1 ': ' Daily report ', INVALID: 'Ignore', 'TODAY-2': 7 } },
  });
  assert.equal(elements.descriptionOverridesInput.value, 'SAME-1 - Daily report');
  elements.descriptionOverridesInput.value = '\n same-1 - First description\nsame-1 - <b>Daily</b> - report | Parent\ntoday-2 - Daily check, notes; more\n';
  elements.descriptionOverridesInput.dispatchEvent(new window.Event('change'));
  await settle();
  const expected = { 'SAME-1': '<b>Daily</b> - report | Parent', 'TODAY-2': 'Daily check, notes; more' };
  assert.deepEqual(store[SETTINGS_KEY].descriptionOverrides, expected);
  const reopened = await setup(t, structuredClone(store));
  assert.equal(reopened.elements.descriptionOverridesInput.value,
    'SAME-1 - <b>Daily</b> - report | Parent\nTODAY-2 - Daily check, notes; more');
  assert.equal(reopened.elements.descriptionOverridesInput.querySelector('b'), null);
  elements.workGenerateButton.click();
  await settle();
  assert.deepEqual(messages[0].settings.descriptionOverrides, expected);
  elements.descriptionOverridesInput.value = '';
  elements.descriptionOverridesInput.dispatchEvent(new window.Event('change'));
  await settle();
  assert.deepEqual(store[SETTINGS_KEY].descriptionOverrides, {});
});

test('invalid Description override shows its line number without overwriting saved settings or report', async t => {
  const { elements, window, store, statuses, messages } = await setup(t, {
    [SETTINGS_KEY]: { descriptionOverrides: { 'SAME-1': 'Saved description' } },
    [REPORT_KEY]: { workHtml: reportHtml(), warnings: [] },
  });
  const before = structuredClone(store);
  const previewBefore = elements.workPreview.innerHTML;
  elements.descriptionOverridesInput.value = 'SAME-1 - Valid\nTODAY-2 -   ';
  elements.descriptionOverridesInput.dispatchEvent(new window.Event('change'));
  await settle();
  assert.ok(statuses.at(-1).includes('dòng 2'));
  assert.deepEqual(store, before);
  elements.workGenerateButton.click();
  await settle();
  assert.equal(messages.length, 0);
  assert.deepEqual(store, before);
  assert.equal(elements.workPreview.innerHTML, previewBefore);
  assert.equal(elements.workGenerateButton.disabled, false);
});

test('Today exclusions load, normalize, persist, and reach the generation request', async t => {
  const { elements, store, window, messages } = await setup(t, {
    [SETTINGS_KEY]: { excludedTicketIds: ['same-1', ' SAME-1 ', 'today-2'] },
  });
  assert.equal(elements.excludedTicketIdsInput.value, 'SAME-1\nTODAY-2');
  assert.ok(elements.excludedTicketIdsInput.getAttribute('aria-label').includes('chỉ Today'));
  elements.excludedTicketIdsInput.value = ' same-1, today-2;\nSAME-1 extra-3 ';
  elements.excludedTicketIdsInput.dispatchEvent(new window.Event('change'));
  await settle();
  assert.deepEqual(store[SETTINGS_KEY].excludedTicketIds, ['SAME-1', 'TODAY-2', 'EXTRA-3']);
  const reopened = await setup(t, structuredClone(store));
  assert.equal(reopened.elements.excludedTicketIdsInput.value, 'SAME-1\nTODAY-2\nEXTRA-3');
  elements.workGenerateButton.click();
  await settle();
  assert.deepEqual(messages[0].settings.excludedTicketIds, ['SAME-1', 'TODAY-2', 'EXTRA-3']);
  elements.excludedTicketIdsInput.value = '';
  elements.excludedTicketIdsInput.dispatchEvent(new window.Event('change'));
  await settle();
  assert.deepEqual(store[SETTINGS_KEY].excludedTicketIds, []);
});

test('permanent removal saves a deduplicated exclusion and report together without changing Yesterday', async t => {
  const { elements, store, window, messages } = await setup(t, {
    [REPORT_KEY]: { workHtml: reportHtml(), warnings: ['Keep warning'] },
    [SETTINGS_KEY]: { excludedTicketIds: ['OTHER-3', 'same-1'], descriptionOverrides: { 'SAME-1': 'Daily report' } },
  });
  const writes = [];
  const originalSet = window.chrome.storage.local.set;
  window.chrome.storage.local.set = (items, callback) => {
    writes.push(structuredClone(items));
    originalSet(items, callback);
  };
  const tables = elements.workPreview.querySelectorAll('table');
  const remainingRow = tables[1].tBodies[0].rows[1];
  remainingRow.cells[5].textContent = 'Keep this note';
  const button = tables[1].querySelector('[data-report-control="exclude-ticket"]');
  assert.equal(button.getAttribute('contenteditable'), 'false');
  assert.ok(button.getAttribute('aria-label').includes('Luôn loại SAME-1'));
  button.click();
  await settle();
  assert.equal(tables[0].tBodies[0].rows.length, 1);
  assert.equal(tables[0].querySelector('a').textContent, 'SAME-1');
  assert.equal(tables[1].tBodies[0].rows.length, 1);
  assert.equal(remainingRow.cells[5].textContent, 'Keep this note');
  assert.equal(writes.length, 1, 'exclusion and edited report must be saved in one storage call');
  assert.deepEqual(writes[0][SETTINGS_KEY].excludedTicketIds, ['OTHER-3', 'SAME-1']);
  assert.deepEqual(writes[0][SETTINGS_KEY].descriptionOverrides, { 'SAME-1': 'Daily report' });
  assert.ok(writes[0][REPORT_KEY].workHtml.includes('Keep this note'));
  assert.deepEqual(store[REPORT_KEY].warnings, ['Keep warning']);
  assert.equal(elements.excludedTicketIdsInput.value, 'OTHER-3\nSAME-1');
  assert.ok(!store[REPORT_KEY].workHtml.includes('⊘'));
  assert.ok(!store[REPORT_KEY].workHtml.includes('data-report-control'));

  const reopened = await setup(t, structuredClone(store));
  assert.equal(reopened.elements.excludedTicketIdsInput.value, 'OTHER-3\nSAME-1');
  assert.equal(reopened.elements.workPreview.querySelectorAll('table')[1].tBodies[0].rows.length, 1);
  elements.workGenerateButton.click();
  await settle();
  assert.deepEqual(messages[0].settings.excludedTicketIds, ['OTHER-3', 'SAME-1']);

  elements.excludedTicketIdsInput.value = 'OTHER-3';
  elements.excludedTicketIdsInput.dispatchEvent(new window.Event('change'));
  await settle();
  assert.deepEqual(store[SETTINGS_KEY].excludedTicketIds, ['OTHER-3'], 'saved exclusion can be undone in Settings');
});

test('failed permanent-removal storage restores the row and does not claim the exclusion was saved', async t => {
  const { elements, store, window, statuses } = await setup(t, {
    [REPORT_KEY]: { workHtml: reportHtml(), warnings: [] },
    [SETTINGS_KEY]: { excludedTicketIds: ['OTHER-3'] },
  });
  const before = structuredClone(store);
  window.chrome.storage.local.set = (items, callback) => {
    window.chrome.runtime.lastError = { message: 'Storage blocked' };
    callback();
    delete window.chrome.runtime.lastError;
  };
  elements.workPreview.querySelector('[data-report-control="exclude-ticket"]').click();
  await settle();
  assert.deepEqual(store, before);
  assert.equal(elements.excludedTicketIdsInput.value, 'OTHER-3');
  const tables = elements.workPreview.querySelectorAll('table');
  assert.equal(tables[1].tBodies[0].rows.length, 2);
  assert.equal(tables[1].querySelector('a').textContent, 'SAME-1');
  assert.equal(elements.workPreview.querySelectorAll('button:disabled').length, 0);
  assert.equal(elements.workGenerateButton.disabled, false);
  assert.equal(statuses.at(-1), 'Storage blocked');
});

test('Copy excludes removal controls from HTML and plain text, including text-only clipboard fallback', async t => {
  const { elements, window, clipboard } = await setup(t, {
    [REPORT_KEY]: { workHtml: reportHtml(), warnings: [] },
  });
  elements.workPreview.querySelector('button').click();
  await settle();
  elements.copyWorkButton.click();
  await settle();
  const html = await clipboard[0]['text/html'].text();
  const text = await clipboard[0]['text/plain'].text();
  assert.ok(!html.includes('button'));
  assert.ok(!html.includes('data-report-control'));
  assert.ok(!html.includes('×'));
  assert.ok(!html.includes('⊘'));
  assert.ok(!text.includes('×'));
  assert.ok(!text.includes('⊘'));
  const copiedDoc = new window.DOMParser().parseFromString(html, 'text/html');
  assert.equal(copiedDoc.querySelectorAll('table').length, 2);
  assert.equal(copiedDoc.querySelectorAll('table')[1].tBodies[0].rows.length, 1);
  assert.equal(copiedDoc.querySelectorAll('a').length, 2);
  assert.ok(text.includes('SAME-1'));
  assert.ok(text.includes('TODAY-2'));

  window.ClipboardItem = undefined;
  elements.copyWorkButton.disabled = false;
  elements.copyWorkButton.click();
  await settle();
  assert.equal(clipboard[1].text, text);
});

test('older cached reports without section markers get removal buttons only in the second table', async t => {
  const { elements } = await setup(t, { [REPORT_KEY]: { workHtml: reportHtml(false), warnings: [] } });
  const tables = elements.workPreview.querySelectorAll('table');
  assert.equal(tables[0].querySelectorAll('button').length, 0);
  assert.equal(tables[1].querySelectorAll('button').length, 4);
  tables[1].querySelector('button').click();
  await settle();
  assert.equal(tables[0].tBodies[0].rows.length, 1);
  assert.equal(tables[1].tBodies[0].rows.length, 1);
});
