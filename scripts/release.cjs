const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

function parseVersion(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) {
    throw new Error('Release version must be MAJOR.MINOR.PATCH.');
  }
  return value.split('.').map(BigInt);
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  }
  return 0;
}

function planRelease({ eventName, ref, version, previousVersion, pipelineChanged = false }) {
  parseVersion(version);
  if (ref !== 'refs/heads/main') return false;
  if (eventName === 'workflow_dispatch') return true;
  if (eventName !== 'push') return false;
  if (previousVersion === null) return true;
  const difference = compareVersions(version, previousVersion);
  return difference > 0 || (difference === 0 && pipelineChanged);
}

function releaseNotes(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex(line => line.trim() === `## ${version}`);
  if (start < 0) throw new Error(`CHANGELOG.md needs a dedicated ## ${version} section.`);
  const following = lines.slice(start + 1);
  const next = following.findIndex(line => /^## /.test(line));
  const notes = (next < 0 ? following : following.slice(0, next)).join('\n').trim();
  if (!notes) throw new Error(`Release notes for ${version} are empty.`);
  return notes;
}

function verifyVersions(readFile = file => fs.readFileSync(file, 'utf8')) {
  const json = file => JSON.parse(readFile(file));
  const version = json('package.json').version;
  parseVersion(version);
  const lock = json('package-lock.json');
  for (const [name, candidate] of [
    ['package-lock.json', lock.version],
    ['package-lock root', lock.packages?.['']?.version],
    ['static/manifest.json', json('static/manifest.json').version],
  ]) {
    if (candidate !== version) throw new Error(`${name} must match package.json ${version}.`);
  }
  const popup = readFile('static/pages/popup.html').match(/id="version"[^>]*>v([^<]+)/)?.[1];
  if (popup !== version) throw new Error('Popup version must match package.json.');
  for (const file of ['README.md', 'CHANGELOG.md']) {
    if (!readFile(file).includes(`Current version: \`${version}\``)) {
      throw new Error(`${file} current version must match package.json.`);
    }
  }
  const siteVersions = [...readFile('docs/index.html').matchAll(/FerbTools v(\d+\.\d+\.\d+)|brand-version">v(\d+\.\d+\.\d+)/g)];
  if (!siteVersions.length || siteVersions.some(match => (match[1] || match[2]) !== version)) {
    throw new Error('Website version must match package.json.');
  }
  releaseNotes(readFile('CHANGELOG.md'), version);
  return version;
}

async function canPublish({ github, context, version }) {
  parseVersion(version);
  const { owner, repo } = context.repo;
  const tag = `v${version}`;
  const optional = async request => {
    try { return (await request()).data; }
    catch (error) { if (error.status === 404) return null; throw error; }
  };
  const existing = await optional(() => github.rest.repos.getReleaseByTag({ owner, repo, tag }));
  if (existing && !existing.draft) return false;
  const releases = await github.paginate(github.rest.repos.listReleases, { owner, repo, per_page: 100 });
  for (const release of releases) {
    if (release.draft || release.prerelease || !/^v\d+\.\d+\.\d+$/.test(release.tag_name)) continue;
    if (compareVersions(version, release.tag_name.slice(1)) <= 0) return false;
  }
  const reference = await optional(() => github.rest.git.getRef({ owner, repo, ref: `tags/${tag}` }));
  if (reference) {
    let object = reference.object;
    for (let depth = 0; object.type === 'tag' && depth < 4; depth++) {
      object = (await github.rest.git.getTag({ owner, repo, tag_sha: object.sha })).data.object;
    }
    if (object.type !== 'commit' || object.sha !== context.sha) {
      throw new Error('Version tag points to another commit. Bump version or rerun the original workflow.');
    }
  } else if (existing) {
    const commit = await github.rest.repos.getCommit({ owner, repo, ref: existing.target_commitish });
    if (commit.data.sha !== context.sha) throw new Error('Draft release belongs to another commit.');
  }
  return true;
}

async function detect({ github, context, core }) {
  const version = verifyVersions();
  const before = context.payload.before;
  let previousVersion = null;
  let pipelineChanged = false;
  if (context.eventName === 'push' && before && !/^0+$/.test(before)) {
    if (!/^[a-f\d]{40,64}$/i.test(before)) throw new Error('Invalid previous commit.');
    previousVersion = JSON.parse(execFileSync('git', ['show', `${before}:package.json`], { encoding: 'utf8' })).version;
    pipelineChanged = !!execFileSync('git', ['diff', '--name-only', before, context.sha, '--',
      '.github/workflows/release.yml', 'scripts/release.cjs'], { encoding: 'utf8' }).trim();
  }
  const planned = planRelease({ eventName: context.eventName, ref: context.ref, version, previousVersion, pipelineChanged });
  const eligible = planned && await canPublish({ github, context, version });
  core.setOutput('version', version);
  core.setOutput('tag', `v${version}`);
  core.setOutput('eligible', String(eligible));
  core.notice(eligible ? `Preparing FerbTools v${version}` : 'No new release: version unchanged, older, or already published.');
}

module.exports = { parseVersion, compareVersions, planRelease, releaseNotes, verifyVersions, canPublish, detect };

if (require.main === module) {
  const version = verifyVersions();
  if (process.argv[2] === 'notes') {
    process.stdout.write(releaseNotes(fs.readFileSync('CHANGELOG.md', 'utf8'), version) + '\n');
  } else {
    console.log(`All release versions match ${version}.`);
  }
}
