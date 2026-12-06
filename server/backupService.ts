import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type {
  BackupConfig,
  SnapshotRepoRecord,
  SnapshotRun,
  StorageOverview,
} from '../src/types.ts';
import {
  DATA_DIR,
  REPOS_DIR,
  ensureInitialized,
  execGit,
  listRepositories,
  normalizeRepoName,
  resolveRepoPath,
} from './gitService.ts';

const CONFIG_FILE = path.join(DATA_DIR, 'backup-config.json');
const HISTORY_FILE = path.join(DATA_DIR, 'backup-history.json');
const DEFAULT_TARGET_DIR = path.join(DATA_DIR, 'network-drive-snapshots');

const FORBIDDEN_ROOTS = new Set([
  '/',
  '/bin',
  '/sbin',
  '/usr',
  '/etc',
  '/lib',
  '/lib64',
  '/boot',
  '/dev',
  '/proc',
  '/sys',
  '/run',
]);

let snapshotInProgress = false;
let schedulerHandle: ReturnType<typeof setInterval> | null = null;

export function resolveSafeTargetDir(rawPath: string): string {
  if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.includes('\0')) {
    throw new Error('Target network drive path is required');
  }
  const trimmed = rawPath.trim();
  const normalizedSegments = trimmed.replace(/\\/g, '/').split('/');
  if (normalizedSegments.includes('..')) {
    throw new Error('Target path cannot contain ".." traversal segments');
  }
  const resolved = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(process.cwd(), trimmed);

  if (FORBIDDEN_ROOTS.has(resolved)) {
    throw new Error('Target path cannot be a system directory');
  }
  return resolved;
}

function getDefaultConfig(): BackupConfig {
  return {
    organizationName: 'Local Engineering',
    nightlyEnabled: true,
    nightlyTime: '02:00',
    targetDrivePath: DEFAULT_TARGET_DIR,
    retentionCount: 30,
    lastNightlyRunDate: null,
    lastRunAt: null,
  };
}

export async function getBackupConfig(): Promise<BackupConfig> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(CONFIG_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BackupConfig>;
    const defaults = getDefaultConfig();
    return {
      organizationName:
        typeof parsed.organizationName === 'string' && parsed.organizationName.trim()
          ? parsed.organizationName.trim()
          : defaults.organizationName,
      nightlyEnabled:
        typeof parsed.nightlyEnabled === 'boolean' ? parsed.nightlyEnabled : defaults.nightlyEnabled,
      nightlyTime:
        typeof parsed.nightlyTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.nightlyTime)
          ? parsed.nightlyTime
          : defaults.nightlyTime,
      targetDrivePath:
        typeof parsed.targetDrivePath === 'string' && parsed.targetDrivePath.trim()
          ? parsed.targetDrivePath.trim()
          : defaults.targetDrivePath,
      retentionCount:
        typeof parsed.retentionCount === 'number' && parsed.retentionCount >= 1 && parsed.retentionCount <= 365
          ? Math.floor(parsed.retentionCount)
          : defaults.retentionCount,
      lastNightlyRunDate: typeof parsed.lastNightlyRunDate === 'string' ? parsed.lastNightlyRunDate : null,
      lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : null,
    };
  } catch {
    const defaults = getDefaultConfig();
    await fs.writeFile(CONFIG_FILE, JSON.stringify(defaults, null, 2), 'utf8');
    return defaults;
  }
}

export async function updateBackupConfig(updates: Partial<BackupConfig>): Promise<BackupConfig> {
  const current = await getBackupConfig();

  let targetDrivePath = current.targetDrivePath;
  if (typeof updates.targetDrivePath === 'string') {
    targetDrivePath = resolveSafeTargetDir(updates.targetDrivePath);
  }

  let nightlyTime = current.nightlyTime;
  if (typeof updates.nightlyTime === 'string') {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(updates.nightlyTime.trim())) {
      throw new Error('Nightly schedule time must be in 24-hour HH:MM format');
    }
    nightlyTime = updates.nightlyTime.trim();
  }

  let retentionCount = current.retentionCount;
  if (typeof updates.retentionCount === 'number') {
    if (!Number.isFinite(updates.retentionCount) || updates.retentionCount < 1 || updates.retentionCount > 365) {
      throw new Error('Retention count must be between 1 and 365 snapshots');
    }
    retentionCount = Math.floor(updates.retentionCount);
  }

  const next: BackupConfig = {
    organizationName:
      typeof updates.organizationName === 'string' && updates.organizationName.trim()
        ? updates.organizationName.trim().slice(0, 80)
        : current.organizationName,
    nightlyEnabled:
      typeof updates.nightlyEnabled === 'boolean' ? updates.nightlyEnabled : current.nightlyEnabled,
    nightlyTime,
    targetDrivePath,
    retentionCount,
    lastNightlyRunDate:
      updates.lastNightlyRunDate !== undefined ? updates.lastNightlyRunDate : current.lastNightlyRunDate,
    lastRunAt: updates.lastRunAt !== undefined ? updates.lastRunAt : current.lastRunAt,
  };

  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(CONFIG_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export async function testTargetDrivePath(rawPath: string): Promise<{
  resolvedPath: string;
  exists: boolean;
  writable: boolean;
  message: string;
}> {
  const resolvedPath = resolveSafeTargetDir(rawPath);
  const exists = fsSync.existsSync(resolvedPath);
  try {
    await fs.mkdir(resolvedPath, { recursive: true });
    const probeFile = path.join(resolvedPath, `.offlinegit-probe-${Date.now()}`);
    await fs.writeFile(probeFile, 'ok', 'utf8');
    await fs.unlink(probeFile);
    return {
      resolvedPath,
      exists: true,
      writable: true,
      message: exists
        ? 'Drive path is mounted and writable.'
        : 'Directory created and verified writable.',
    };
  } catch (err) {
    return {
      resolvedPath,
      exists,
      writable: false,
      message: err instanceof Error ? err.message : 'Path is not writable',
    };
  }
}

export async function getBackupHistory(): Promise<SnapshotRun[]> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(HISTORY_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SnapshotRun[]) : [];
  } catch {
    return [];
  }
}

async function saveBackupHistory(history: SnapshotRun[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(HISTORY_FILE, JSON.stringify(history.slice(0, 200), null, 2), 'utf8');
}

async function sha256File(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  const buf = await fs.readFile(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function formatSnapshotTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${yyyy}-${mm}-${dd}_${hh}-${min}-${ss}`;
}

function formatLocalDateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function isValidSnapshotId(id: string): boolean {
  return /^offlinegit-snapshot-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(id);
}

async function pruneOldSnapshots(targetDir: string, retentionCount: number): Promise<void> {
  try {
    const entries = await fs.readdir(targetDir, { withFileTypes: true });
    const snapshotDirs = entries
      .filter((e) => e.isDirectory() && isValidSnapshotId(e.name))
      .map((e) => e.name)
      .sort()
      .reverse();

    if (snapshotDirs.length <= retentionCount) return;
    const toDelete = snapshotDirs.slice(retentionCount);
    for (const dirName of toDelete) {
      const fullPath = path.resolve(targetDir, dirName);
      if (fullPath.startsWith(targetDir + path.sep)) {
        await fs.rm(fullPath, { recursive: true, force: true });
      }
    }
  } catch {
    // non-fatal cleanup error
  }
}

export async function runSnapshot(trigger: 'manual' | 'nightly-auto' = 'manual'): Promise<SnapshotRun> {
  if (snapshotInProgress) {
    throw new Error('A backup snapshot is already running');
  }
  snapshotInProgress = true;
  const startedAt = Date.now();
  const now = new Date();
  const snapshotId = `offlinegit-snapshot-${formatSnapshotTimestamp(now)}`;

  try {
    await ensureInitialized();
    const config = await getBackupConfig();
    const targetDir = resolveSafeTargetDir(config.targetDrivePath);
    await fs.mkdir(targetDir, { recursive: true });

    const snapshotDir = path.resolve(targetDir, snapshotId);
    if (!snapshotDir.startsWith(targetDir + path.sep)) {
      throw new Error('Invalid snapshot directory path');
    }
    await fs.mkdir(snapshotDir, { recursive: true });

    const repos = await listRepositories();
    const repoRecords: SnapshotRepoRecord[] = [];
    let backedUpCount = 0;
    let totalSizeBytes = 0;
    let failedCount = 0;

    for (const repo of repos) {
      const { repoPath } = resolveRepoPath(repo.name);
      if (repo.commitCount === 0) {
        repoRecords.push({
          name: repo.name,
          status: 'empty_skipped',
          bundleFile: null,
          sizeBytes: 0,
          sha256: null,
          verified: true,
          commitCount: 0,
        });
        continue;
      }

      const bundleFileName = `${repo.name}.bundle`;
      const bundlePath = path.join(snapshotDir, bundleFileName);
      try {
        await execGit(['bundle', 'create', bundlePath, '--all'], repoPath);
        await execGit(['bundle', 'verify', bundlePath], repoPath);
        const stat = await fs.stat(bundlePath);
        const checksum = await sha256File(bundlePath);

        // Copy repository metadata file alongside bundle
        const metaSrc = path.join(repoPath, 'offlinegit.json');
        if (fsSync.existsSync(metaSrc)) {
          await fs.copyFile(metaSrc, path.join(snapshotDir, `${repo.name}.meta.json`));
        }

        backedUpCount += 1;
        totalSizeBytes += stat.size;
        repoRecords.push({
          name: repo.name,
          status: 'backed_up',
          bundleFile: bundleFileName,
          sizeBytes: stat.size,
          sha256: checksum,
          verified: true,
          commitCount: repo.commitCount,
        });
      } catch (err) {
        failedCount += 1;
        repoRecords.push({
          name: repo.name,
          status: 'failed',
          bundleFile: null,
          sizeBytes: 0,
          sha256: null,
          verified: false,
          commitCount: repo.commitCount,
          error: err instanceof Error ? err.message : 'Bundle creation failed',
        });
      }
    }

    const status: SnapshotRun['status'] =
      failedCount === 0 ? 'verified' : backedUpCount > 0 ? 'partial' : 'failed';

    const runRecord: SnapshotRun = {
      id: snapshotId,
      timestamp: now.toISOString(),
      trigger,
      targetDrivePath: targetDir,
      snapshotDir,
      repoCount: repos.length,
      backedUpCount,
      totalSizeBytes,
      durationMs: Date.now() - startedAt,
      status,
      repos: repoRecords,
    };

    await fs.writeFile(path.join(snapshotDir, 'manifest.json'), JSON.stringify(runRecord, null, 2), 'utf8');
    await pruneOldSnapshots(targetDir, config.retentionCount);

    const history = await getBackupHistory();
    history.unshift(runRecord);
    await saveBackupHistory(history);

    await updateBackupConfig({
      lastRunAt: now.toISOString(),
      ...(trigger === 'nightly-auto' ? { lastNightlyRunDate: formatLocalDateKey(now) } : {}),
    });

    return runRecord;
  } finally {
    snapshotInProgress = false;
  }
}

export async function verifySnapshot(snapshotId: string): Promise<{
  id: string;
  valid: boolean;
  details: Array<{ name: string; valid: boolean; reason: string }>;
}> {
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error('Invalid snapshot ID');
  }
  const history = await getBackupHistory();
  const entry = history.find((h) => h.id === snapshotId);
  const config = await getBackupConfig();
  const baseDir = entry ? resolveSafeTargetDir(entry.targetDrivePath) : resolveSafeTargetDir(config.targetDrivePath);
  const snapshotDir = path.resolve(baseDir, snapshotId);
  if (!snapshotDir.startsWith(baseDir + path.sep) || !fsSync.existsSync(snapshotDir)) {
    throw new Error('Snapshot directory not found on disk');
  }

  const manifestRaw = await fs.readFile(path.join(snapshotDir, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw) as SnapshotRun;
  const details: Array<{ name: string; valid: boolean; reason: string }> = [];

  for (const repo of manifest.repos) {
    if (repo.status !== 'backed_up' || !repo.bundleFile) {
      details.push({ name: repo.name, valid: true, reason: 'Empty repository (skipped)' });
      continue;
    }
    const bundlePath = path.resolve(snapshotDir, repo.bundleFile);
    if (!bundlePath.startsWith(snapshotDir + path.sep) || !fsSync.existsSync(bundlePath)) {
      details.push({ name: repo.name, valid: false, reason: 'Bundle file missing from snapshot' });
      continue;
    }
    const actualSha = await sha256File(bundlePath);
    if (repo.sha256 && actualSha !== repo.sha256) {
      details.push({ name: repo.name, valid: false, reason: 'SHA-256 checksum mismatch' });
      continue;
    }
    try {
      await execGit(['bundle', 'verify', bundlePath]);
      details.push({ name: repo.name, valid: true, reason: 'SHA-256 & git bundle verified' });
    } catch (err) {
      // git bundle verify needs a repo if shallow/incremental, full --all bundles verify headers;
      // check git bundle list-heads as fallback verification when run outside a repo
      try {
        const { stdout } = await execGit(['bundle', 'list-heads', bundlePath]);
        if (stdout.trim()) {
          details.push({ name: repo.name, valid: true, reason: 'SHA-256 & bundle headers verified' });
        } else {
          details.push({ name: repo.name, valid: false, reason: 'Bundle contains no refs' });
        }
      } catch {
        details.push({
          name: repo.name,
          valid: false,
          reason: err instanceof Error ? err.message : 'Verification failed',
        });
      }
    }
  }

  return {
    id: snapshotId,
    valid: details.every((d) => d.valid),
    details,
  };
}

export async function restoreRepoFromSnapshot(
  snapshotId: string,
  sourceRepoName: string,
  targetRepoName: string
): Promise<{ restoredName: string }> {
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error('Invalid snapshot ID');
  }
  const cleanSource = normalizeRepoName(sourceRepoName);
  const { name: cleanTarget, repoPath: targetRepoPath } = resolveRepoPath(targetRepoName);

  if (fsSync.existsSync(targetRepoPath)) {
    throw new Error(`Target repository "${cleanTarget}" already exists. Choose a new name to restore safely.`);
  }

  const history = await getBackupHistory();
  const entry = history.find((h) => h.id === snapshotId);
  const config = await getBackupConfig();
  const baseDir = entry ? resolveSafeTargetDir(entry.targetDrivePath) : resolveSafeTargetDir(config.targetDrivePath);
  const snapshotDir = path.resolve(baseDir, snapshotId);
  if (!snapshotDir.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid snapshot path');
  }

  const bundlePath = path.resolve(snapshotDir, `${cleanSource}.bundle`);
  if (!bundlePath.startsWith(snapshotDir + path.sep) || !fsSync.existsSync(bundlePath)) {
    throw new Error(`Bundle for "${cleanSource}" was not found in snapshot ${snapshotId}`);
  }

  await fs.mkdir(REPOS_DIR, { recursive: true });
  await execGit(['clone', '--bare', bundlePath, targetRepoPath]);
  await execGit(['config', 'http.receivepack', 'true'], targetRepoPath);

  const metaSrc = path.join(snapshotDir, `${cleanSource}.meta.json`);
  const metaDest = path.join(targetRepoPath, 'offlinegit.json');
  if (fsSync.existsSync(metaSrc)) {
    await fs.copyFile(metaSrc, metaDest);
  } else {
    await fs.writeFile(
      metaDest,
      JSON.stringify(
        {
          description: `Restored from snapshot ${snapshotId}`,
          archived: false,
          createdAt: new Date().toISOString(),
        },
        null,
        2
      ),
      'utf8'
    );
  }

  return { restoredName: cleanTarget };
}

export async function deleteSnapshot(snapshotId: string): Promise<void> {
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error('Invalid snapshot ID');
  }
  const history = await getBackupHistory();
  const entry = history.find((h) => h.id === snapshotId);
  const config = await getBackupConfig();
  const baseDir = entry ? resolveSafeTargetDir(entry.targetDrivePath) : resolveSafeTargetDir(config.targetDrivePath);
  const snapshotDir = path.resolve(baseDir, snapshotId);

  if (snapshotDir.startsWith(baseDir + path.sep) && fsSync.existsSync(snapshotDir)) {
    await fs.rm(snapshotDir, { recursive: true, force: true });
  }

  const updated = history.filter((h) => h.id !== snapshotId);
  await saveBackupHistory(updated);
}

async function dirSizeRecursive(dirPath: string): Promise<number> {
  if (!fsSync.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += await dirSizeRecursive(full);
    } else if (entry.isFile()) {
      const st = await fs.stat(full);
      total += st.size;
    }
  }
  return total;
}

export async function getStorageOverview(serverHost: string): Promise<StorageOverview> {
  await ensureInitialized();
  const config = await getBackupConfig();
  const repos = await listRepositories();
  const reposSizeBytes = repos.reduce((acc, r) => acc + r.sizeBytes, 0);

  let snapshotsCount = 0;
  let snapshotsSizeBytes = 0;
  try {
    const targetDir = resolveSafeTargetDir(config.targetDrivePath);
    if (fsSync.existsSync(targetDir)) {
      const entries = await fs.readdir(targetDir, { withFileTypes: true });
      const snapDirs = entries.filter((e) => e.isDirectory() && isValidSnapshotId(e.name));
      snapshotsCount = snapDirs.length;
      for (const s of snapDirs) {
        snapshotsSizeBytes += await dirSizeRecursive(path.join(targetDir, s.name));
      }
    }
  } catch {
    // ignore unreachable mount during overview check
  }

  return {
    reposDir: REPOS_DIR,
    reposCount: repos.length,
    reposSizeBytes,
    snapshotsCount,
    snapshotsSizeBytes,
    serverHost,
  };
}

export function startNightlyScheduler(): void {
  if (schedulerHandle) return;

  const checkAndRun = async () => {
    try {
      const config = await getBackupConfig();
      if (!config.nightlyEnabled || snapshotInProgress) return;

      const now = new Date();
      const todayKey = formatLocalDateKey(now);
      if (config.lastNightlyRunDate === todayKey) return;

      const [targetHourStr, targetMinStr] = config.nightlyTime.split(':');
      const targetMinutes = Number(targetHourStr) * 60 + Number(targetMinStr);
      const currentMinutes = now.getHours() * 60 + now.getMinutes();

      // Trigger once the scheduled local minute is reached on that day
      if (currentMinutes >= targetMinutes && currentMinutes - targetMinutes <= 5) {
        await runSnapshot('nightly-auto');
      }
    } catch {
      // Scheduler error should never crash the server
    }
  };

  schedulerHandle = setInterval(() => {
    void checkAndRun();
  }, 30_000);
}
