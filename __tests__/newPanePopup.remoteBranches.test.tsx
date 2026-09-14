import React from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'ink-testing-library';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import stripAnsi from 'strip-ansi';

let tempDir: string;
let repoRoot: string;
let remoteCommit: string;
let NewPanePopupApp: typeof import('../src/components/popups/newPanePopup.js').NewPanePopupApp;
let resultIndex = 0;

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf-8', stdio: 'pipe' }).trim();
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmux-remote-base-'));
  repoRoot = path.join(tempDir, 'project with spaces');
  fs.mkdirSync(repoRoot);
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('commit', '--allow-empty', '-m', 'Initial commit');
  remoteCommit = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Remote branch tip');
  for (const name of ['origin/main', 'origin/main-v2', 'origin/release/2026.04', 'upstream/feature/foo']) {
    git('update-ref', `refs/remotes/${name}`, remoteCommit);
  }
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git('symbolic-ref', 'refs/remotes/origin/stable', 'refs/remotes/origin/main');
  git('tag', 'v1.0');

  const originalArgs = process.argv;
  try {
    process.argv = [originalArgs[0], originalArgs[1], '', repoRoot, '1'];
    ({ NewPanePopupApp } = await import('../src/components/popups/newPanePopup.js'));
  } finally {
    process.argv = originalArgs;
  }
});

afterEach(() => cleanup());
afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

async function openGitOptions() {
  const resultFile = path.join(tempDir, `result-${resultIndex++}.json`);
  const popup = render(<NewPanePopupApp resultFile={resultFile} />);
  const frame = () => stripAnsi(popup.lastFrame() ?? '');
  const send = async (value: string) => {
    popup.stdin.write(value);
    await new Promise((resolve) => setTimeout(resolve, 30));
  };
  await new Promise((resolve) => setTimeout(resolve, 60));
  await send('fix it');
  await vi.waitFor(() => expect(frame()).toContain('> fix it'));
  await send('\r');
  await vi.waitFor(() => expect(frame()).toContain('Base branch override (optional)'));
  return { resultFile, frame, send };
}

describe('new pane remote base branches', () => {
  it('suggests remote-only branches without duplicate local names or symbolic refs', async () => {
    const { frame } = await openGitOptions();
    expect(frame()).toContain('origin/release/2026.04');
    expect(frame()).toContain('upstream/feature/foo');
    expect(frame()).toMatch(/(?:▶ |  )main\s/);
    expect(frame()).not.toMatch(/(?:▶ |  )origin\/main\s/);
    expect(frame()).not.toContain('origin/HEAD');
    expect(frame()).not.toContain('origin/stable');
    expect(frame()).not.toContain('v1.0');
  });

  it.each([
    ['origin/release/2026.04', '\r'],
    ['upstream/feature/foo', '\t'],
    ['origin/main', '\r'],
    ['origin/main', '\t'],
  ])('submits %s after leaving the base field with %j', async (baseBranch, navigationKey) => {
    const { resultFile, send } = await openGitOptions();
    await send(baseBranch);
    await send(navigationKey);
    await send('\r');

    await vi.waitFor(() => expect(fs.existsSync(resultFile)).toBe(true));
    const result = JSON.parse(fs.readFileSync(resultFile, 'utf-8'));
    expect(result.success).toBe(true);
    expect(result.data.baseBranch).toBe(baseBranch);
    expect(result.data.prompt).toBe('fix it');
    expect(result.data.goalMode).toBe(false);

    const worktree = path.join(tempDir, `worktree-${resultIndex}`);
    git('worktree', 'add', '--detach', worktree, result.data.baseBranch);
    expect(execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: worktree, encoding: 'utf-8',
    }).trim()).toBe(remoteCommit);
  });

  it.each(['origin/missing', 'origin/HEAD', 'origin/stable', 'v1.0'])(
    'rejects %s as a base branch',
    async (baseBranch) => {
      const { resultFile, frame, send } = await openGitOptions();
      await send(baseBranch);
      await send('\t');
      await send('\r');
      expect(fs.existsSync(resultFile)).toBe(false);
      expect(frame()).toContain('Base branch must match');
    }
  );
});
