import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

// Exercise real Git repositories without requiring a tmux installation.
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>();
  return {
    ...actual,
    execSync: vi.fn((command: string, options: any) => (
      command === 'tmux -V' ? 'tmux 3.3\n' : actual.execSync(command, options)
    )),
  };
});

import { validateSystemRequirements } from '../src/utils/systemCheck.js';

let root: string;
let repository: string;
let worktree: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: 'pipe' }).trim();
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'dmux-startup-git-'));
  repository = path.join(root, 'project with spaces');
  mkdirSync(repository);
  git(repository, 'init');
  git(repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'Initial commit');
  mkdirSync(path.join(repository, 'src'));
  worktree = path.join(root, 'linked worktree');
  git(repository, 'worktree', 'add', '--detach', worktree);
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('Git repository startup validation', () => {
  it('rejects a directory outside Git and explains how to initialize it', async () => {
    const directory = path.join(root, 'not a repository');
    mkdirSync(directory);
    const result = await validateSystemRequirements(directory);
    expect(result.canRun).toBe(false);
    expect(result.errors.join('\n')).toMatch(/git init/);
    expect(result.errors.join('\n')).toMatch(/initial commit/i);
    expect(readdirSync(directory)).toEqual([]);
  });

  it('rejects a newly initialized repository until its first commit exists', async () => {
    const directory = path.join(root, 'unborn branch');
    mkdirSync(directory);
    git(directory, 'init');
    const result = await validateSystemRequirements(directory);
    expect(result.canRun).toBe(false);
    expect(result.errors.join('\n')).toMatch(/initial commit/i);
    expect(existsSync(path.join(directory, '.dmux'))).toBe(false);
    expect(existsSync(path.join(directory, '.gitignore'))).toBe(false);
  });

  it('rejects a bare repository', async () => {
    const directory = path.join(root, 'bare.git');
    git(root, 'clone', '--bare', repository, directory);
    const result = await validateSystemRequirements(directory);
    expect(result.canRun).toBe(false);
    expect(result.errors.join('\n')).toMatch(/working tree/i);
  });

  it('rejects the Git metadata directory', async () => {
    const result = await validateSystemRequirements(path.join(repository, '.git'));
    expect(result.canRun).toBe(false);
    expect(result.errors.join('\n')).toMatch(/working tree/i);
  });

  it.each([
    ['repository root', () => repository],
    ['nested directory', () => path.join(repository, 'src')],
    ['linked worktree with a .git file', () => worktree],
  ] as const)('accepts a %s with a commit', async (_name, directory) => {
    const result = await validateSystemRequirements(directory());
    expect(result).toEqual({ canRun: true, warnings: [], errors: [] });
  });
});
