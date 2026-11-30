const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, context) {
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText, context);
}

test('Monday report uses Friday personal worklogs and original estimates in six-column tables', async () => {
  let listener;
  const queries = [];
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : ['2026-11-30T10:00:00+07:00'])); }
  }
  const issue = (key, due, status = 'New', start = null) => ({ key, fields: {
    summary: '<Task>', parent: { fields: { summary: 'Campaign' } },
    duedate: due, customfield_10015: start, timeoriginalestimate: 3600, timeestimate: 0,
    status: { name: status, statusCategory: { key: status === 'Done' ? 'done' : 'new' } },
  } });
  load('src/features/jira-report/content.ts', {
    Date: FixedDate, URL, URLSearchParams, Intl, console,
    window: { location: { origin: 'https://jira.example.com' } },
    chrome: { runtime: { id: 'test', onMessage: { addListener(fn) { listener = fn; } } } },
    fetch: async (url, init) => {
      const u = new URL(url);
      let body;
      if (u.pathname.endsWith('/myself')) body = { accountId: 'me' };
      else if (u.pathname.endsWith('/search/jql')) {
        const request = JSON.parse(init.body); queries.push(request);
        body = { isLast: true, issues: request.jql.includes('worklogAuthor')
          ? [issue('LOG-1', '2026-11-27', 'Done'), issue('SKIP-1', '2026-11-27', 'Done')]
          : [issue('TODAY-1', '2026-11-30', 'New', '2026-11-30'),
            issue('SKIP-1', '2026-11-30', 'New', '2026-11-30'),
            issue('LATE-1', '2026-11-26'), issue('FUTURE-1', '2026-12-01'),
            issue('START-1', '2026-12-10', 'New', '2026-11-30'),
            issue('NO-DUE-1', null, 'New', '2026-11-30'),
            issue('DONE-1', '2026-12-10', 'Done', '2026-11-30'),
            issue('NO-DATES-1', null)] };
      } else {
        assert.ok(!u.pathname.includes('SKIP-1'), 'excluded tickets must not fetch worklogs');
        body = { total: 3, worklogs: [
          { author: { accountId: 'me' }, started: '2026-11-27T15:00:00+0700', timeSpentSeconds: 1800 },
          { author: { accountId: 'other' }, started: '2026-11-27T15:00:00+0700', timeSpentSeconds: 7200 },
          { author: { accountId: 'me' }, started: '2026-11-26T15:00:00+0700', timeSpentSeconds: 7200 },
        ] };
      }
      return { ok: true, headers: { get: n => n === 'content-type' ? 'application/json' : null }, json: async () => body };
    },
  });
  const response = await new Promise(resolve => listener({ type: 'RUN_JIRA_REPORT_GENERATE_V7', settings: {
    siteUrl: 'https://jira.example.com', role: 'DEV', myTasksJql: 'assignee = currentUser()', excludedTicketIds: ['skip-1'],
  } }, { id: 'test' }, resolve));
  assert.equal(response.success, true, response.error);
  const html = response.report.workHtml;
  assert.ok(html.includes('1/ Last Friday - Total workload: 30m/8h'));
  assert.ok(html.includes('2/ Today - Total workload: h/8h'));
  assert.equal((html.match(/<td>h\/1h<\/td>/g) || []).length, 4);
  assert.ok(html.includes('START-1'));
  assert.ok(html.includes('NO-DUE-1'));
  assert.ok(!html.includes('DONE-1'));
  assert.ok(!html.includes('NO-DATES-1'));
  assert.equal((html.match(/>TODAY-1<\/a>/g) || []).length, 1);
  assert.ok(html.includes('30m/1h'));
  assert.ok(html.includes('&lt;Task&gt; | Campaign'));
  assert.equal((html.match(/<\/strong><\/p><p><br><\/p><table>/g) || []).length, 1);
  assert.ok(html.includes('2/ Today - Total workload: h/8h</strong></p><table>'));
  assert.ok(html.includes('</table><p><br></p><p><strong>2/ Today'));
  assert.ok(!html.includes('TS/OE: Time spent / Original estimate'));
  assert.ok(!html.includes('FUTURE-1'));
  assert.ok(!html.includes('SKIP-1'));
  assert.equal((html.match(/<table>/g) || []).length, 2);
  assert.equal((html.match(/<td><br><\/td>/g) || []).length, 5);
  assert.ok(queries[0].fields.includes('customfield_10015'));
  assert.ok(queries[0].fields.includes('timeoriginalestimate'));
  assert.ok(queries.some(q => q.jql.includes('2026-11-27')));
});

test('attendance excludes annual leave but keeps actual half days and unpaid off days', async () => {
  let listener;
  const samples = [['01/11', '1', ''], ['11', '1', 'P'], ['19', '0.5', 'KLIO'], ['23', '0', 'KL']];
  const cells = samples.map(([label, point, code]) => ({ querySelector(selector) {
    if (selector === '.at-day-label') return { textContent: label };
    if (selector === '.at-box-point > div') return { childNodes: [{ textContent: point }] };
    if (selector === '.at-box-point sup') return { textContent: code };
  } }));
  const table = { querySelectorAll(selector) { return selector.includes('at-day-label')
    ? [{ textContent: '01/11' }] : cells; } };
  load('src/features/jira-worklog/attendance-content.ts', {
    URL, console,
    window: { location: { origin: 'https://attendance.example.com' } },
    document: { querySelectorAll: () => [table] },
    chrome: { runtime: { id: 'test', onMessage: { addListener(fn) { listener = fn; } } } },
  });
  const response = await new Promise(resolve => listener({ type: 'RUN_ATTENDANCE_SYNC_V1',
    attendanceUrl: 'https://attendance.example.com', month: '2026-11', cutoffDate: '2026-11-29',
  }, { id: 'test' }, resolve));
  assert.equal(response.success, true, response.error);
  assert.equal(response.result.attendanceDays, 1.5);
  assert.equal(response.result.days.find(d => d.date === '2026-11-11').value, 0);
  assert.equal(response.result.days.find(d => d.date === '2026-11-19').value, 0.5);
});
