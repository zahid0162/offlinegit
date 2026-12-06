import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CommitDetail,
  CommitEntry,
  FileBlob,
  RefItem,
  RepoLastCommit,
  RepositorySummary,
  TreeEntry,
} from '../src/types.ts';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const REPOS_DIR = path.join(DATA_DIR, 'repos');

interface RepoMetaFile {
  description: string;
  archived: boolean;
  createdAt: string;
}

export function normalizeRepoName(raw: string): string {
  if (typeof raw !== 'string') {
    throw new Error('Repository name is required');
  }
  const trimmed = raw.trim().replace(/\.git$/i, '');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(trimmed)) {
    throw new Error(
      'Repository name must start with a letter or number and contain only letters, numbers, dots, underscores, or hyphens (max 64 chars)'
    );
  }
  if (trimmed.includes('..')) {
    throw new Error('Invalid repository name');
  }
  return trimmed;
}

export function resolveRepoPath(rawName: string): { name: string; repoPath: string } {
  const name = normalizeRepoName(rawName);
  const repoPath = path.resolve(REPOS_DIR, `${name}.git`);
  if (!repoPath.startsWith(REPOS_DIR + path.sep)) {
    throw new Error('Repository path escapes storage directory');
  }
  return { name, repoPath };
}

export function validateRef(rawRef: string): string {
  if (typeof rawRef !== 'string' || !rawRef.trim()) {
    throw new Error('Git ref is required');
  }
  const ref = rawRef.trim();
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(ref) ||
    ref.includes('..') ||
    ref.includes('//') ||
    ref.includes('@{') ||
    ref.endsWith('/') ||
    ref.endsWith('.lock') ||
    ref.startsWith('-')
  ) {
    throw new Error('Invalid git ref');
  }
  return ref;
}

export function validateSubpath(rawPath: string | undefined): string {
  if (!rawPath) return '';
  if (typeof rawPath !== 'string' || rawPath.includes('\0')) {
    throw new Error('Invalid file path');
  }
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) return '';
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error('Invalid path segment');
    }
  }
  return segments.join('/');
}

export function execGit(args: string[], cwd?: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        maxBuffer: 25 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
        },
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || err.message || 'Git command failed').trim();
          reject(new Error(msg));
          return;
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

export function execGitBuffer(args: string[], cwd?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        encoding: 'buffer',
        maxBuffer: 30 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
        },
      },
      (err, stdout, stderr) => {
        if (err) {
          const errStr = Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr || err.message);
          reject(new Error(errStr.trim() || 'Git command failed'));
          return;
        }
        resolve(stdout);
      }
    );
  });
}

async function getDirectorySize(dirPath: string): Promise<number> {
  let total = 0;
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += await getDirectorySize(full);
    } else if (entry.isFile()) {
      const stat = await fs.stat(full);
      total += stat.size;
    }
  }
  return total;
}

async function readRepoMeta(repoPath: string): Promise<RepoMetaFile> {
  const metaPath = path.join(repoPath, 'offlinegit.json');
  try {
    const raw = await fs.readFile(metaPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<RepoMetaFile>;
    return {
      description: typeof parsed.description === 'string' ? parsed.description : '',
      archived: Boolean(parsed.archived),
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
    };
  } catch {
    const stat = await fs.stat(repoPath);
    return {
      description: '',
      archived: false,
      createdAt: stat.birthtime.toISOString(),
    };
  }
}

async function writeRepoMeta(repoPath: string, meta: RepoMetaFile): Promise<void> {
  const metaPath = path.join(repoPath, 'offlinegit.json');
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');
}

async function getDefaultBranch(repoPath: string): Promise<string> {
  try {
    const { stdout } = await execGit(['symbolic-ref', '--short', 'HEAD'], repoPath);
    const branch = stdout.trim();
    if (branch) return branch;
  } catch {
    // ignore
  }
  return 'main';
}

async function listBranchNames(repoPath: string): Promise<string[]> {
  try {
    const { stdout } = await execGit(
      ['for-each-ref', '--format=%(refname:short)', 'refs/heads'],
      repoPath
    );
    return stdout
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function getLastCommit(repoPath: string, ref: string): Promise<RepoLastCommit | null> {
  try {
    const { stdout } = await execGit(
      ['log', '-1', '--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI', ref],
      repoPath
    );
    const line = stdout.trim();
    if (!line) return null;
    const [sha, shortSha, message, author, date] = line.split('\x1f');
    return { sha, shortSha, message, author, date };
  } catch {
    return null;
  }
}

async function getCommitCount(repoPath: string, ref: string): Promise<number> {
  try {
    const { stdout } = await execGit(['rev-list', '--count', ref], repoPath);
    return Number.parseInt(stdout.trim(), 10) || 0;
  } catch {
    return 0;
  }
}

export async function ensureInitialized(): Promise<void> {
  if (fsSync.existsSync(REPOS_DIR)) {
    return;
  }
  await fs.mkdir(REPOS_DIR, { recursive: true });

  // Bootstrap two genuine bare repositories with initial commits so the local hub
  // has inspectable, clonable repositories right away.
  await createRepository({
    name: 'core-services',
    description: 'Internal API gateway, service discovery, and shared health check utilities',
    initReadme: true,
    starterFiles: [
      {
        path: 'src/health.ts',
        content: `export interface ServiceHealth {
  service: string;
  status: 'nominal' | 'degraded';
  uptimeSeconds: number;
}

export function checkLocalHealth(service: string, uptimeSeconds: number): ServiceHealth {
  return {
    service,
    status: uptimeSeconds >= 0 ? 'nominal' : 'degraded',
    uptimeSeconds,
  };
}
`,
      },
      {
        path: 'config/lan-endpoints.json',
        content: JSON.stringify(
          {
            environment: 'internal-lan',
            externalEgress: false,
            registryPort: 3000,
          },
          null,
          2
        ),
      },
    ],
  });

  await createRepository({
    name: 'ops-runbooks',
    description: 'Organization infrastructure runbooks, NAS mount guides, and disaster recovery checklists',
    initReadme: true,
    starterFiles: [
      {
        path: 'backup-mount-guide.md',
        content: `# Local Network Drive Backup Mount Guide

Mount your organization NAS share before configuring the nightly snapshot target path in offlinegit:

\`\`\`bash
# Example NFS mount on Linux host
sudo mkdir -p /mnt/nas/offlinegit-backups
sudo mount -t nfs 192.168.1.50:/volume1/git-backups /mnt/nas/offlinegit-backups
\`\`\`

Once mounted, set \`/mnt/nas/offlinegit-backups\` in **Nightly Backups > Target Drive Path** and click **Test Path**.
`,
      },
    ],
  });
}

export async function getRepositorySummary(rawName: string): Promise<RepositorySummary> {
  const { name, repoPath } = resolveRepoPath(rawName);
  const stat = await fs.stat(repoPath).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    throw new Error(`Repository "${name}" not found`);
  }

  const meta = await readRepoMeta(repoPath);
  const branches = await listBranchNames(repoPath);
  let defaultBranch = await getDefaultBranch(repoPath);
  if (branches.length > 0 && !branches.includes(defaultBranch)) {
    defaultBranch = branches[0];
  }

  const hasCommits = branches.length > 0;
  const [commitCount, lastCommit, sizeBytes] = await Promise.all([
    hasCommits ? getCommitCount(repoPath, defaultBranch) : Promise.resolve(0),
    hasCommits ? getLastCommit(repoPath, defaultBranch) : Promise.resolve(null),
    getDirectorySize(repoPath),
  ]);

  return {
    name,
    description: meta.description,
    defaultBranch,
    commitCount,
    branchCount: branches.length,
    sizeBytes,
    archived: meta.archived,
    createdAt: meta.createdAt,
    lastCommit,
    localPath: repoPath,
  };
}

export async function listRepositories(): Promise<RepositorySummary[]> {
  await ensureInitialized();
  const entries = await fs.readdir(REPOS_DIR, { withFileTypes: true });
  const repos: RepositorySummary[] = [];
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.endsWith('.git')) {
      const name = entry.name.slice(0, -4);
      try {
        const summary = await getRepositorySummary(name);
        repos.push(summary);
      } catch {
        // skip unreadable or invalid folder
      }
    }
  }
  repos.sort((a, b) => {
    const timeA = a.lastCommit?.date || a.createdAt;
    const timeB = b.lastCommit?.date || b.createdAt;
    return timeB.localeCompare(timeA);
  });
  return repos;
}

export interface CreateRepoOptions {
  name: string;
  description?: string;
  initReadme?: boolean;
  defaultBranch?: string;
  starterFiles?: Array<{ path: string; content: string }>;
}

export async function createRepository(options: CreateRepoOptions): Promise<RepositorySummary> {
  await fs.mkdir(REPOS_DIR, { recursive: true });
  const { name, repoPath } = resolveRepoPath(options.name);
  const branch = validateRef(options.defaultBranch || 'main');

  if (fsSync.existsSync(repoPath)) {
    throw new Error(`Repository "${name}" already exists`);
  }

  await execGit(['init', '--bare', `--initial-branch=${branch}`, repoPath]);
  await execGit(['config', 'http.receivepack', 'true'], repoPath);
  await execGit(['config', 'receive.denyNonFastforwards', 'false'], repoPath);

  await writeRepoMeta(repoPath, {
    description: (options.description || '').trim(),
    archived: false,
    createdAt: new Date().toISOString(),
  });

  if (options.initReadme || (options.starterFiles && options.starterFiles.length > 0)) {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'offlinegit-init-'));
    try {
      await execGit(['init', `--initial-branch=${branch}`], tmpDir);
      await execGit(['config', 'user.name', 'offlinegit'], tmpDir);
      await execGit(['config', 'user.email', 'admin@offlinegit.local'], tmpDir);

      const readmeBody = `# ${name}\n\n${options.description ? `${options.description}\n\n` : ''}Hosted locally on offlinegit.\n`;
      await fs.writeFile(path.join(tmpDir, 'README.md'), readmeBody, 'utf8');
      await fs.writeFile(path.join(tmpDir, '.gitignore'), 'node_modules/\n.env\n.DS_Store\ndist/\n', 'utf8');

      if (options.starterFiles) {
        for (const file of options.starterFiles) {
          const cleanSub = validateSubpath(file.path);
          if (!cleanSub) continue;
          const target = path.resolve(tmpDir, cleanSub);
          if (!target.startsWith(tmpDir + path.sep)) {
            throw new Error('Invalid starter file path');
          }
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.writeFile(target, file.content, 'utf8');
        }
      }

      await execGit(['add', '.'], tmpDir);
      await execGit(['commit', '-m', 'Initial repository setup'], tmpDir);
      await execGit(['remote', 'add', 'origin', repoPath], tmpDir);
      await execGit(['push', '-u', 'origin', branch], tmpDir);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }

  return getRepositorySummary(name);
}

export async function updateRepositoryMeta(
  rawName: string,
  updates: { description?: string; archived?: boolean }
): Promise<RepositorySummary> {
  const { name, repoPath } = resolveRepoPath(rawName);
  if (!fsSync.existsSync(repoPath)) {
    throw new Error(`Repository "${name}" not found`);
  }
  const current = await readRepoMeta(repoPath);
  const next: RepoMetaFile = {
    description: typeof updates.description === 'string' ? updates.description.trim() : current.description,
    archived: typeof updates.archived === 'boolean' ? updates.archived : current.archived,
    createdAt: current.createdAt,
  };
  await writeRepoMeta(repoPath, next);
  return getRepositorySummary(name);
}

export async function deleteRepository(rawName: string): Promise<void> {
  const { name, repoPath } = resolveRepoPath(rawName);
  if (!fsSync.existsSync(repoPath)) {
    throw new Error(`Repository "${name}" not found`);
  }
  await fs.rm(repoPath, { recursive: true, force: true });
}

export async function listRefs(rawName: string): Promise<{ branches: RefItem[]; tags: RefItem[]; defaultBranch: string }> {
  const { repoPath } = resolveRepoPath(rawName);
  const defaultBranch = await getDefaultBranch(repoPath);

  const branches: RefItem[] = [];
  const tags: RefItem[] = [];

  try {
    const { stdout } = await execGit(
      [
        'for-each-ref',
        '--sort=-committerdate',
        '--format=%(refname:short)%x1f%(refname)%x1f%(objectname)%x1f%(objectname:short)%x1f%(committerdate:iso-strict)%x1f%(subject)',
        'refs/heads',
        'refs/tags',
      ],
      repoPath
    );

    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue;
      const [name, fullRef, sha, shortSha, date, subject] = line.split('\x1f');
      const isTag = fullRef.startsWith('refs/tags/');
      const item: RefItem = {
        name,
        type: isTag ? 'tag' : 'branch',
        sha,
        shortSha,
        date: date || '',
        subject: subject || '',
        isDefault: !isTag && name === defaultBranch,
      };
      if (isTag) tags.push(item);
      else branches.push(item);
    }
  } catch {
    // empty repo
  }

  return { branches, tags, defaultBranch };
}

export async function createBranch(rawName: string, newBranchRaw: string, fromRefRaw: string): Promise<void> {
  const { repoPath } = resolveRepoPath(rawName);
  const newBranch = validateRef(newBranchRaw);
  const fromRef = validateRef(fromRefRaw);
  await execGit(['branch', newBranch, fromRef], repoPath);
}

export async function deleteBranch(rawName: string, branchRaw: string): Promise<void> {
  const { repoPath } = resolveRepoPath(rawName);
  const branch = validateRef(branchRaw);
  const defaultBranch = await getDefaultBranch(repoPath);
  if (branch === defaultBranch) {
    throw new Error('Cannot delete the default branch');
  }
  await execGit(['branch', '-D', branch], repoPath);
}

export async function getTree(
  rawName: string,
  rawRef: string,
  rawSubpath?: string
): Promise<{ ref: string; path: string; entries: TreeEntry[] }> {
  const { repoPath } = resolveRepoPath(rawName);
  const ref = validateRef(rawRef);
  const subpath = validateSubpath(rawSubpath);

  const branches = await listBranchNames(repoPath);
  if (branches.length === 0) {
    return { ref, path: subpath, entries: [] };
  }

  const treeTarget = subpath ? `${ref}:${subpath}` : ref;
  const { stdout } = await execGit(['ls-tree', '-l', treeTarget], repoPath);

  const entries: TreeEntry[] = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    // Format: <mode> <type> <object> <size>\t<file>
    const tabIdx = line.indexOf('\t');
    if (tabIdx === -1) continue;
    const metaPart = line.slice(0, tabIdx).trim().split(/\s+/);
    const entryName = line.slice(tabIdx + 1);
    if (metaPart.length < 4) continue;
    const [mode, type, sha, sizeStr] = metaPart;
    if (type !== 'blob' && type !== 'tree') continue;

    const entryPath = subpath ? `${subpath}/${entryName}` : entryName;
    const sizeBytes = sizeStr === '-' ? null : Number.parseInt(sizeStr, 10);

    let lastCommitMessage = '';
    let lastCommitDate = '';
    try {
      const { stdout: logOut } = await execGit(
        ['log', '-1', '--format=%s%x1f%aI', ref, '--', entryPath],
        repoPath
      );
      const trimmedLog = logOut.trim();
      if (trimmedLog) {
        const [msg, dt] = trimmedLog.split('\x1f');
        lastCommitMessage = msg || '';
        lastCommitDate = dt || '';
      }
    } catch {
      // ignore per-file log failure
    }

    entries.push({
      mode,
      type,
      sha,
      name: entryName,
      path: entryPath,
      sizeBytes,
      lastCommitMessage,
      lastCommitDate,
    });
  }

  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'tree' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return { ref, path: subpath, entries };
}

export async function getBlob(rawName: string, rawRef: string, rawFilePath: string): Promise<FileBlob> {
  const { repoPath } = resolveRepoPath(rawName);
  const ref = validateRef(rawRef);
  const filePath = validateSubpath(rawFilePath);
  if (!filePath) {
    throw new Error('File path is required');
  }

  const objectSpec = `${ref}:${filePath}`;
  const { stdout: shaOut } = await execGit(['rev-parse', objectSpec], repoPath);
  const sha = shaOut.trim();
  const buf = await execGitBuffer(['cat-file', 'blob', objectSpec], repoPath);

  const sample = buf.subarray(0, Math.min(buf.length, 8192));
  const isBinary = sample.includes(0);

  return {
    path: filePath,
    ref,
    sizeBytes: buf.length,
    isBinary,
    content: isBinary ? '' : buf.toString('utf8'),
    sha,
  };
}

export async function listCommits(
  rawName: string,
  rawRef: string,
  limit = 50
): Promise<CommitEntry[]> {
  const { repoPath } = resolveRepoPath(rawName);
  const ref = validateRef(rawRef);
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));

  const branches = await listBranchNames(repoPath);
  if (branches.length === 0) return [];

  const { stdout } = await execGit(
    [
      'log',
      ref,
      `-n`,
      String(safeLimit),
      '--format=%H%x1f%h%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%aI%x1f%P%x1e',
    ],
    repoPath
  );

  const commits: CommitEntry[] = [];
  for (const record of stdout.split('\x1e')) {
    const trimmed = record.trim();
    if (!trimmed) continue;
    const [sha, shortSha, subject, body, authorName, authorEmail, date, parentsStr] = trimmed.split('\x1f');
    commits.push({
      sha,
      shortSha,
      subject: subject || '',
      body: (body || '').trim(),
      authorName: authorName || 'Unknown',
      authorEmail: authorEmail || '',
      date: date || '',
      parents: (parentsStr || '').split(' ').filter(Boolean),
    });
  }

  return commits;
}

export async function getCommitDetail(rawName: string, rawSha: string): Promise<CommitDetail> {
  const { repoPath } = resolveRepoPath(rawName);
  const sha = validateRef(rawSha);

  const { stdout: metaOut } = await execGit(
    ['show', '-s', '--format=%H%x1f%h%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%aI%x1f%P', sha],
    repoPath
  );
  const [fullSha, shortSha, subject, body, authorName, authorEmail, date, parentsStr] = metaOut
    .trim()
    .split('\x1f');

  const { stdout: statOut } = await execGit(['show', '--stat', '--format=', sha], repoPath);
  const { stdout: diffOut } = await execGit(['show', '--format=', '--patch', sha], repoPath);

  return {
    sha: fullSha,
    shortSha,
    subject: subject || '',
    body: (body || '').trim(),
    authorName: authorName || 'Unknown',
    authorEmail: authorEmail || '',
    date: date || '',
    parents: (parentsStr || '').split(' ').filter(Boolean),
    stats: statOut.trim(),
    diff: diffOut,
  };
}

export async function commitFileToRepo(options: {
  repoName: string;
  branch: string;
  filePath: string;
  content: string;
  commitMessage: string;
  authorName?: string;
  authorEmail?: string;
}): Promise<void> {
  const { repoPath } = resolveRepoPath(options.repoName);
  const branch = validateRef(options.branch);
  const filePath = validateSubpath(options.filePath);
  if (!filePath) {
    throw new Error('File path is required');
  }
  const message = (options.commitMessage || `Update ${filePath}`).trim();
  const authorName = (options.authorName || 'offlinegit-web').trim();
  const authorEmail = (options.authorEmail || 'web@offlinegit.local').trim();

  const branches = await listBranchNames(repoPath);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'offlinegit-commit-'));
  try {
    if (branches.includes(branch)) {
      await execGit(['clone', '--branch', branch, '--single-branch', repoPath, tmpDir]);
    } else if (branches.length > 0) {
      await execGit(['clone', repoPath, tmpDir]);
      await execGit(['checkout', '-b', branch], tmpDir);
    } else {
      await execGit(['init', `--initial-branch=${branch}`], tmpDir);
      await execGit(['remote', 'add', 'origin', repoPath], tmpDir);
    }

    await execGit(['config', 'user.name', authorName], tmpDir);
    await execGit(['config', 'user.email', authorEmail], tmpDir);

    const target = path.resolve(tmpDir, filePath);
    if (!target.startsWith(tmpDir + path.sep)) {
      throw new Error('File path escapes working tree');
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, options.content, 'utf8');

    await execGit(['add', '--', filePath], tmpDir);

    // Check if there are staged changes
    const diffStatus = await execGit(['status', '--porcelain'], tmpDir);
    if (!diffStatus.stdout.trim()) {
      throw new Error('No changes detected to commit');
    }

    await execGit(['commit', '-m', message], tmpDir);
    await execGit(['push', 'origin', branch], tmpDir);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

export async function exportArchiveBuffer(rawName: string, rawRef: string): Promise<Buffer> {
  const { name, repoPath } = resolveRepoPath(rawName);
  const ref = validateRef(rawRef);
  return execGitBuffer(['archive', '--format=tar.gz', `--prefix=${name}/`, ref], repoPath);
}

export async function exportBundleFile(rawName: string): Promise<{ tmpDir: string; bundlePath: string; fileName: string }> {
  const { name, repoPath } = resolveRepoPath(rawName);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'offlinegit-bundle-'));
  const fileName = `${name}.bundle`;
  const bundlePath = path.join(tmpDir, fileName);
  await execGit(['bundle', 'create', bundlePath, '--all'], repoPath);
  return { tmpDir, bundlePath, fileName };
}
