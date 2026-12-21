// Unsaved drafts and publishing for the Site Studio.
//
// Drafts: every change the studio writes (live edits, new pages, deletions, uploads)
// first keeps a copy of the file as it was at the last save, in studio/.drafts/.
//   Save        forget those copies: the changes stay.
//   Revert all  put every copy back: the files return to the last save.
// The copies are on disk, so unsaved drafts survive a restart of the studio.
//
// Publishing: commits the saved changes to the website's content files and pushes
// them to GitHub. GitHub Pages then rebuilds imxd.in (a minute or two).

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

export function createDrafts(root, dir) {
  const indexFile = path.join(dir, 'index.json');
  /** rel path -> { existed: boolean, copy: file name in dir, at: ms } */
  let index = {};
  try { index = JSON.parse(fs.readFileSync(indexFile, 'utf8')) || {}; } catch { index = {}; }

  const persist = async () => {
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(indexFile, JSON.stringify(index, null, 1), 'utf8');
  };
  const relOf = abs => path.relative(root, abs).split(path.sep).join('/');

  return {
    /** Call before changing, creating or deleting a file. */
    async remember(abs) {
      const rel = relOf(abs);
      if (index[rel]) return;
      const existed = fs.existsSync(abs);
      const copy = existed ? crypto.createHash('sha1').update(rel).digest('hex').slice(0, 16) : null;
      if (existed) {
        await fsp.mkdir(dir, { recursive: true });
        await fsp.copyFile(abs, path.join(dir, copy));
      }
      index[rel] = { existed, copy, at: Date.now() };
      await persist();
    },
    list() { return Object.keys(index).sort(); },
    has(rel) { return !!index[rel]; },
    get count() { return Object.keys(index).length; },
    /** Keep the changes. */
    async accept() {
      for (const { copy } of Object.values(index)) if (copy) await fsp.rm(path.join(dir, copy), { force: true });
      index = {};
      await persist();
    },
    /** Put every file back as it was at the last save. Returns the paths restored. */
    async revert() {
      const done = [];
      for (const [rel, { existed, copy }] of Object.entries(index)) {
        const abs = path.join(root, rel);
        if (existed) {
          await fsp.mkdir(path.dirname(abs), { recursive: true });
          await fsp.copyFile(path.join(dir, copy), abs);
          await fsp.rm(path.join(dir, copy), { force: true });
        } else {
          await fsp.rm(abs, { force: true });
        }
        done.push(rel);
      }
      index = {};
      await persist();
      return done;
    },
  };
}

// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

export function git(cwd, args, { timeout = 60000 } = {}) {
  return new Promise(resolve => {
    execFile('git', args, {
      cwd, timeout, windowsHide: true, maxBuffer: 20 * 1024 * 1024,
      // Never wait for a password typed in the studio's console window. (Git's own
      // sign-in window on Windows still works.)
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr), timedOut: !!err?.killed });
    });
  });
}

/** Changed files (compared with the last commit) under the given folders. */
export async function changedFiles(cwd, roots) {
  if (!roots.length) return [];
  const r = await git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...roots]);
  if (!r.ok) throw new Error(r.stderr.trim() || 'git status failed');
  const parts = r.stdout.split('\0');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry) continue;
    const xy = entry.slice(0, 2), file = entry.slice(3);
    let kind = 'changed';
    if (xy === '??' || xy.includes('A')) kind = 'new';
    else if (xy.includes('D')) kind = 'deleted';
    else if (xy.includes('R')) { kind = 'renamed'; i++; } // the next part is the old name
    out.push({ path: file, kind });
  }
  return out;
}

export async function branchInfo(cwd) {
  const cur = await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const head = await git(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  const live = head.ok ? head.stdout.trim().replace(/^origin\//, '') : 'master';
  const branch = cur.ok ? cur.stdout.trim() : null;
  // Commits here that GitHub doesn't have yet (e.g. a publish whose sending failed).
  const ahead = await git(cwd, ['rev-list', '--count', `refs/remotes/origin/${live}..HEAD`]);
  return { branch, liveBranch: live, unsent: ahead.ok ? Number(ahead.stdout.trim()) || 0 : 0 };
}

/**
 * Commit the given files and push them to the live branch on GitHub.
 * Returns { ok, commit, steps } or { ok: false, error, steps }.
 */
export async function publish(cwd, { paths, message, liveBranch }) {
  const steps = [];
  const run = async (label, args, opts) => {
    const r = await git(cwd, args, opts);
    steps.push({ label, ok: r.ok, out: (r.stdout + r.stderr).trim().slice(-2000) });
    return r;
  };
  const fail = error => ({ ok: false, error, steps });

  let r;
  // No files: only send commits made earlier whose sending failed.
  if (paths.length) {
    r = await run('Stage the files', ['add', '-A', '--', ...paths]);
    if (!r.ok) return fail('Could not prepare the files for publishing.');
    r = await run('Commit', ['commit', '-m', message, '--', ...paths]);
    if (!r.ok) return fail(/nothing to commit|no changes added/i.test(r.stdout + r.stderr) ? 'There was nothing new to publish.' : 'Could not record the changes (git commit failed).');
  }
  const commit = (await git(cwd, ['rev-parse', '--short', 'HEAD'])).stdout.trim();

  const push = () => run('Send to GitHub', ['push', 'origin', `HEAD:refs/heads/${liveBranch}`], { timeout: 180000 });
  r = await push();
  if (r.ok) return { ok: true, commit, steps };
  const text = r.stdout + r.stderr;
  if (r.timedOut) return fail(`GitHub did not answer in time. Your changes are saved in a local commit (${commit}); try Publish again later.`);
  if (/rejected|fetch first|non-fast-forward/i.test(text)) {
    // Someone else published in the meantime (e.g. with Pages CMS): take their
    // changes first, then send ours on top.
    const pull = await run('Get the newer changes from GitHub', ['pull', '--rebase', '--autostash', 'origin', liveBranch], { timeout: 180000 });
    if (!pull.ok) {
      await run('Undo the merge attempt', ['rebase', '--abort']);
      return fail(`Someone else changed the same lines on GitHub. Nothing was published. Your changes are kept in a local commit (${commit}); ask for help merging them.`);
    }
    r = await push();
    if (r.ok) return { ok: true, commit: (await git(cwd, ['rev-parse', '--short', 'HEAD'])).stdout.trim(), steps };
  }
  if (/Authentication|could not read Username|403|denied/i.test(text)) {
    return fail(`GitHub refused the sign-in. Your changes are kept in a local commit (${commit}). Sign in to GitHub on this computer (for example by pushing once from GitHub Desktop or VS Code) and publish again.`);
  }
  return fail(`Sending to GitHub failed. Your changes are kept in a local commit (${commit}).`);
}
