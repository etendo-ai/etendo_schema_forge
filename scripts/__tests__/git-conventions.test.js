// @covers .githooks/lib/git-conventions.sh
// @covers scripts/check-git-conventions.sh
// The Etendo commit, branch and PR title conventions, checked by the hooks and by the Git
// conventions job of PR Guards (ETP-6619). com.etendoerp.go keeps the same lib and script, tested
// in its scripts/test_git_conventions.py.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolatedGitEnv } from './isolatedGitEnv.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIB = join(ROOT, '.githooks', 'lib', 'git-conventions.sh');
const CHECK = join(ROOT, 'scripts', 'check-git-conventions.sh');

let tmp;
before(() => { tmp = mkdtempSync(join(tmpdir(), 'git-conventions-')); });
after(() => rmSync(tmp, { recursive: true, force: true }));

/** Runs `fn "$@"` with the lib sourced and returns what it prints. */
function lib(fn, ...args) {
  return execFileSync('bash', ['-c', `. "$0"; ${fn} "$@"`, LIB, ...args], { encoding: 'utf8' }).trim();
}

function messageProblem(message) {
  const file = join(tmp, 'msg');
  writeFileSync(file, message);
  return lib('commit_message_problem', file);
}

describe('commit messages', () => {
  it('accepts the Feature, Epic and Hotfix prefixes', () => {
    for (const msg of ['Feature ETP-6619: Check the conventions', 'Epic ETP-3504: Merge develop',
      'Hotfix ETP-12: Fix the totals', 'Feature ETP-1: Do it\n\nA body that explains why.\n']) {
      assert.equal(messageProblem(msg), '', msg);
    }
  });

  it('needs the Jira key in the body of an Issue commit', () => {
    assert.equal(messageProblem('Issue #42: Fix NPE on session expiry\n\nETP-3400\n'), '');
    assert.match(messageProblem('Issue #42: Fix NPE on session expiry\n'), /Jira key/);
  });

  it('rejects other prefixes and a first line over 80 characters', () => {
    for (const msg of ['Fix the totals', 'feature ETP-1: lower case', 'Feature ETP-12345: five digits']) {
      assert.match(messageProblem(msg), /must start with/, msg);
    }
    const subject = `Feature ETP-6619: ${'x'.repeat(62)}`;
    assert.equal(messageProblem(subject), '');
    assert.match(messageProblem(`${subject}y`), /81 characters/);
  });
});

describe('branch names', () => {
  it('accepts the conventional names and every daily cut', () => {
    for (const [branch, target] of [['feature/ETP-6619', 'develop'], ['feature/ETP-3400-Y26', 'develop'],
      ['epic/ETP-3504', 'develop'], ['hotfix/#42-ETP-3400', 'main'], ['mergeblock/ETP-5717', 'main'],
      ['mergeblock/auto-20261204-1600', 'main'], ['mergeblock/manual-20261204-0900', 'main'],
      ['develop', 'develop'], ['main', 'develop']]) {
      assert.equal(lib('branch_problem', branch, target), '', branch);
    }
  });

  it('blocks a branch main does not accept and a name outside the convention', () => {
    assert.match(lib('branch_problem', 'feature/ETP-6619', 'main'), /cannot target main/);
    for (const branch of ['chore/bump-core', 'feature/etp-6619', 'feature/ETP-6619-extra']) {
      assert.match(lib('branch_problem', branch, 'develop'), /is not feature\/ETP-1234/, branch);
    }
  });
});

describe('PR titles', () => {
  it('accepts the commit prefixes, of any length', () => {
    for (const title of ['Feature ETP-6619: Check the conventions', 'Issue #42: Fix NPE on session expiry',
      'Feature ETP-6516: Support the Remesas redesign with empty defaults and line refresh']) {
      assert.equal(lib('pr_title_problem', title), '', title);
    }
  });

  it('rejects other prefixes and the characters Git Police banned', () => {
    for (const title of ['Mergeblock 04/12 16:08 (auto)', 'Fix the totals', '']) {
      assert.match(lib('pr_title_problem', title), /must start with/, title);
    }
    for (const char of ['"', "'", '`', '$', '\\', '\t', '°', '©', '®', '¿', '¡', '•']) {
      assert.match(lib('pr_title_problem', `Feature ETP-6040: Assign the cut${char}s owner`),
        /not allowed in a PR title/, JSON.stringify(char));
    }
  });
});

describe('scripts/check-git-conventions.sh', () => {
  let repo;
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
    { cwd: repo, encoding: 'utf8', env: isolatedGitEnv() }).trim();
  const commit = (message) => git('commit', '-q', '--allow-empty', '-m', message);
  const check = ({ branch = 'feature/ETP-6619', target = 'develop', title = 'Feature ETP-6619: Check it' } = {}) =>
    spawnSync('bash', [CHECK, 'develop', 'HEAD', branch, target, title],
      { cwd: repo, encoding: 'utf8', env: isolatedGitEnv() });

  before(() => {
    repo = mkdtempSync(join(tmp, 'repo-'));
    git('init', '-q', '-b', 'develop');
    commit('Feature ETP-1: Start the history');
    git('switch', '-q', '-c', 'feature/ETP-6619');
  });

  it('passes a conventional PR and skips real merge commits', () => {
    commit('Feature ETP-6619: Add the check');
    git('switch', '-q', 'develop');
    commit('Feature ETP-2: Move develop ahead');
    git('switch', '-q', 'feature/ETP-6619');
    git('merge', '-q', '--no-ff', '-m', "Merge branch 'develop' into feature/ETP-6619", 'develop');
    commit('Issue #42: Mention the Auto-Mergeblock job\n\nETP-6619');
    const run = check();
    assert.equal(run.status, 0, run.stdout);
    assert.match(run.stdout, /Commits checked: 2/);
  });

  it('skips the daily cut and the back-merge', () => {
    for (const [branch, target] of [['mergeblock/auto-20261204-1600', 'main'], ['main', 'develop']]) {
      const run = check({ branch, target, title: 'Mergeblock 04/12 16:08 (auto)' });
      assert.equal(run.status, 0, run.stdout);
      assert.match(run.stdout, /Skipped/);
    }
  });

  it('fails on a bad branch, title or commit, and on a commit git did not squash', () => {
    commit('fix the check');
    commit('fixup! Feature ETP-6619: Add the check');
    const run = check({ branch: 'chore/check', title: "Feature ETP-6619: The check's title" });
    assert.equal(run.status, 1, run.stdout);
    assert.equal(run.stdout.split('::error::').length - 1, 4, run.stdout);
    assert.match(run.stdout, /did not squash it away/);
  });
});
