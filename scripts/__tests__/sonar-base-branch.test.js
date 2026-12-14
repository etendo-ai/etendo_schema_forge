// @covers scripts/sonar-base-branch.sh
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolatedGitEnv } from './isolatedGitEnv.js';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'sonar-base-branch.sh');

let root;
let count = 0;

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: isolatedGitEnv() }).trim();
}

function commit(cwd, file) {
  writeFileSync(join(cwd, file), `${file}\n`);
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', file);
}

/**
 * A clone of a bare origin, on feature/x, whose local main is where origin's main was when it was
 * cloned. `behind` commits then land on origin's main and are fetched, so the local main lags.
 */
function makeClone({ behind = 0 } = {}) {
  count += 1;
  const origin = join(root, `origin-${count}.git`);
  const seed = join(root, `seed-${count}`);
  const clone = join(root, `clone-${count}`);
  git(root, 'init', '-q', '--bare', origin);
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  git(seed, 'config', 'user.email', 't@example.com');
  git(seed, 'config', 'user.name', 'T');
  commit(seed, 'base.txt');
  git(seed, 'remote', 'add', 'origin', origin);
  git(seed, 'push', '-q', 'origin', 'main');
  git(root, 'clone', '-q', '-b', 'main', origin, clone);
  git(clone, 'config', 'user.email', 't@example.com');
  git(clone, 'config', 'user.name', 'T');
  git(clone, 'switch', '-q', '-c', 'feature/x');
  for (let i = 0; i < behind; i += 1) commit(seed, `origin-${i}.txt`);
  git(seed, 'push', '-q', 'origin', 'main');
  git(clone, 'fetch', '-q', 'origin');
  return clone;
}

/** Adds a commit to the clone's local main without leaving feature/x. */
function commitOnLocalMain(clone) {
  git(clone, 'switch', '-q', 'main');
  commit(clone, 'local.txt');
  git(clone, 'switch', '-q', 'feature/x');
}

function run(cwd, ...args) {
  return spawnSync('bash', [SCRIPT, ...args], { cwd, encoding: 'utf8', env: isolatedGitEnv() });
}

const sha = (clone, ref) => git(clone, 'rev-parse', ref);

before(() => {
  root = mkdtempSync(join(tmpdir(), 'sonar-base-branch-'));
});

after(() => rmSync(root, { recursive: true, force: true }));

describe('sonar-base-branch.sh', () => {
  it('leaves a local branch that matches origin alone, and prints the base', () => {
    const clone = makeClone();
    const out = run(clone, 'origin/main');
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stdout, new RegExp(`^==> Sonar base: main @ ${sha(clone, 'main').slice(0, 7)}\\w* \\(\\d{4}-\\d{2}-\\d{2}\\)$`, 'm'));
  });

  it('fast-forwards a local branch that is only behind, to the origin ref already fetched', () => {
    const clone = makeClone({ behind: 2 });
    const before = sha(clone, 'main');
    const out = run(clone, 'origin/main');
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(sha(clone, 'main'), sha(clone, 'origin/main'));
    assert.match(out.stdout, new RegExp(`fast-forwarded from ${before.slice(0, 7)}`));
    assert.equal(git(clone, 'branch', '--show-current'), 'feature/x', 'the checked-out branch does not change');
  });

  it('is fine without a local branch: Sonar then reads origin', () => {
    const clone = makeClone({ behind: 1 });
    git(clone, 'branch', '-q', '-D', 'main');
    const out = run(clone, 'origin/main');
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stdout, /no local main, so Sonar reads origin's/);
    assert.equal(git(clone, 'branch', '--list', 'main'), '', 'it does not create the branch');
  });

  it('warns on a local branch with commits of its own, ahead or diverged, but lets the run go on and leaves it as it is', () => {
    for (const behind of [0, 1]) {
      const clone = makeClone({ behind });
      commitOnLocalMain(clone);
      const local = sha(clone, 'main');
      const out = run(clone, 'origin/main');
      assert.equal(out.status, 0, out.stdout + out.stderr);
      assert.match(out.stdout, /^==> Sonar base: origin\/main @ \w+ \(.+\) \(ETP-6608: Sonar reads origin's\)$/m);
      assert.match(out.stdout, /^WARNING: the local main, at \w+ \(.+\), has 1 commit\(s\) that origin\/main lacks\.$/m);
      assert.match(out.stdout, /git branch -f main origin\/main/);
      assert.equal(sha(clone, 'main'), local);
    }
  });

  it('lets the run go on when the branch is behind while checked out, here or in another worktree, and leaves it as it is', () => {
    const elsewhere = makeClone({ behind: 1 });
    const stale = sha(elsewhere, 'main');
    git(elsewhere, 'worktree', 'add', '-q', join(root, `wt-${count}`), 'main');
    const out = run(elsewhere, 'origin/main');
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stdout, new RegExp(`^==> Sonar base: origin/main @ ${sha(elsewhere, 'origin/main').slice(0, 7)}\\w* \\(.+\\) \\(ETP-6608: Sonar reads origin's\\)$`, 'm'));
    assert.match(out.stdout, new RegExp(`The local main, at ${stale.slice(0, 7)}\\w* \\(.+\\), is behind but checked out, so it stays as it is`));
    assert.doesNotMatch(out.stdout, /ERROR/);
    assert.equal(sha(elsewhere, 'main'), stale);

    const here = makeClone({ behind: 1 });
    git(here, 'switch', '-q', 'main');
    assert.equal(run(here, 'origin/main').status, 0);
  });

  describe('--verify, after the scan', () => {
    /** A clone whose feature/x already has origin's newer main, while the local main lags. */
    function cloneWithStaleMain() {
      const clone = makeClone({ behind: 2 });
      git(clone, 'merge', '-q', '--ff-only', 'origin/main');
      return clone;
    }
    function scannerLog(...shas) {
      const file = join(root, `scanner-${count}.log`);
      writeFileSync(file, ['INFO  SCM Publisher SCM provider for this project is: git',
        ...shas.map((s) => `12:00:00.000 INFO  Merge base sha1: ${s}`), 'INFO  EXECUTION SUCCESS'].join('\n'));
      return file;
    }

    it('passes when the scanner took the merge base of HEAD and origin/<name>', () => {
      const clone = cloneWithStaleMain();
      const expected = git(clone, 'merge-base', 'HEAD', 'origin/main');
      const out = run(clone, '--verify', 'origin/main', scannerLog(expected, expected));
      assert.equal(out.status, 0, out.stdout + out.stderr);
      assert.match(out.stdout, new RegExp(`^==> Sonar merge base: ${expected.slice(0, 7)}\\w* \\(.+\\), the merge base of HEAD and origin/main$`, 'm'));
    });

    it('fails when the scanner took the stale local branch instead, and says how to get by', () => {
      const clone = cloneWithStaleMain();
      const local = git(clone, 'merge-base', 'HEAD', 'main');
      const out = run(clone, '--verify', 'origin/main', scannerLog(local));
      assert.equal(out.status, 1, out.stdout + out.stderr);
      assert.match(out.stdout, new RegExp(`^ERROR: the scanner took ${local.slice(0, 7)}\\w* \\(.+\\) as the merge base, but the merge base of HEAD and origin/main is ${sha(clone, 'origin/main').slice(0, 7)}`, 'm'));
      assert.match(out.stdout, /ETP-6608/);
      assert.match(out.stdout, /git merge --ff-only origin\/main/);
    });

    it('fails when the scanner logged no merge base at all', () => {
      const clone = cloneWithStaleMain();
      const out = run(clone, '--verify', 'origin/main', scannerLog());
      assert.equal(out.status, 1, out.stdout + out.stderr);
      assert.match(out.stdout, /^ERROR: the scanner did not log 'Merge base sha1: <sha>'/m);
    });

    it('does not check a base that is not an origin branch, and rejects bad usage', () => {
      const clone = cloneWithStaleMain();
      const out = run(clone, '--verify', 'main', scannerLog());
      assert.equal(out.status, 0, out.stdout + out.stderr);
      assert.match(out.stdout, /not checked, main is not an origin branch/);
      assert.equal(run(clone, '--verify', 'origin/main').status, 2);
      assert.equal(run(clone, '--verify', 'origin/main', join(root, 'missing.log')).status, 2);
    });
  });

  it('leaves a base that is not an origin branch alone, and rejects bad usage', () => {
    const clone = makeClone({ behind: 1 });
    const stale = sha(clone, 'main');
    for (const base of ['main', stale]) {
      const out = run(clone, base);
      assert.equal(out.status, 0, out.stdout + out.stderr);
      assert.match(out.stdout, new RegExp(`^==> Sonar base: ${base} @ `));
    }
    assert.equal(sha(clone, 'main'), stale);
    assert.equal(run(clone).status, 2);
    assert.equal(run(clone, '').status, 2);
  });
});
