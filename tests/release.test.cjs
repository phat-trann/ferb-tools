const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { planRelease, canPublish, releaseNotes, verifyVersions } = require('../scripts/release.cjs');

test('release detection requires main and an increased version, with manual/pipeline retries', () => {
  const input = { eventName: 'push', ref: 'refs/heads/main', version: '1.21.0', previousVersion: '1.20.1' };
  assert.equal(planRelease(input), true);
  assert.equal(planRelease({ ...input, previousVersion: '1.21.0' }), false);
  assert.equal(planRelease({ ...input, previousVersion: '1.22.0' }), false);
  assert.equal(planRelease({ ...input, previousVersion: '1.21.0', pipelineChanged: true }), true);
  assert.equal(planRelease({ ...input, previousVersion: null }), true);
  assert.equal(planRelease({ ...input, eventName: 'workflow_dispatch' }), true);
  assert.equal(planRelease({ ...input, eventName: 'workflow_dispatch', ref: 'refs/heads/other' }), false);
  assert.equal(planRelease({ ...input, eventName: 'pull_request' }), false);
  assert.equal(planRelease({ ...input, version: '1.10.0', previousVersion: '1.9.0' }), true);
  assert.throws(() => planRelease({ ...input, version: '1.2.3-beta' }), /MAJOR.MINOR.PATCH/);
});

function setup() {
  const missing = async () => { throw Object.assign(new Error('Not found'), { status: 404 }); };
  return {
    context: { repo: { owner: 'owner', repo: 'repo' }, sha: 'source' },
    version: '1.21.0',
    github: {
      paginate: async () => [],
      rest: {
        repos: { getReleaseByTag: missing, listReleases() {}, getCommit: async () => ({ data: { sha: 'source' } }) },
        git: { getRef: missing, getTag: async () => ({ data: { object: { type: 'commit', sha: 'source' } } }) },
      },
    },
  };
}

test('release guard publishes new versions but skips published or older versions', async () => {
  const input = setup();
  assert.equal(await canPublish(input), true);
  input.github.rest.repos.getReleaseByTag = async () => ({ data: { draft: false } });
  assert.equal(await canPublish(input), false);
  const older = setup();
  older.github.paginate = async () => [{ tag_name: 'v1.22.0', draft: false, prerelease: false }];
  assert.equal(await canPublish(older), false);
});

test('draft retry preserves source commit, including annotated tags', async () => {
  const input = setup();
  input.github.rest.repos.getReleaseByTag = async () => ({ data: { draft: true } });
  input.github.rest.git.getRef = async () => ({ data: { object: { type: 'tag', sha: 'annotation' } } });
  assert.equal(await canPublish(input), true);
  input.github.rest.git.getTag = async () => ({ data: { object: { type: 'commit', sha: 'different' } } });
  await assert.rejects(() => canPublish(input), /another commit/);
});

test('API errors fail release detection instead of treating it as unpublished', async () => {
  const input = setup();
  input.github.rest.repos.getReleaseByTag = async () => { throw Object.assign(new Error('API unavailable'), { status: 503 }); };
  await assert.rejects(() => canPublish(input), /API unavailable/);
});

test('version validation checks source metadata and dedicated release notes', () => {
  assert.equal(verifyVersions(), JSON.parse(fs.readFileSync('package.json', 'utf8')).version);
  const read = file => file === 'static/manifest.json' ? '{"version":"0.0.0"}' : fs.readFileSync(file, 'utf8');
  assert.throws(() => verifyVersions(read), /manifest.json/);
  assert.equal(releaseNotes('# History\n\n## 1.21.0\n\n- Feature.\n\n## 1.20.0\n\n- Old.', '1.21.0'), '- Feature.');
  assert.throws(() => releaseNotes('## 1.21.0\n', '1.21.0'), /empty/);
  assert.throws(() => releaseNotes('## 1.20.0\n- Old.', '1.21.0'), /dedicated/);
});
