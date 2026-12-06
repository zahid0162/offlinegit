export interface RepoLastCommit {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  date: string;
}

export interface RepositorySummary {
  name: string;
  description: string;
  defaultBranch: string;
  commitCount: number;
  branchCount: number;
  sizeBytes: number;
  archived: boolean;
  createdAt: string;
  lastCommit: RepoLastCommit | null;
  localPath: string;
}

export interface TreeEntry {
  mode: string;
  type: 'blob' | 'tree';
  sha: string;
  name: string;
  path: string;
  sizeBytes: number | null;
  lastCommitMessage?: string;
  lastCommitDate?: string;
}

export interface FileBlob {
  path: string;
  ref: string;
  sizeBytes: number;
  isBinary: boolean;
  content: string;
  sha: string;
}

export interface CommitEntry {
  sha: string;
  shortSha: string;
  subject: string;
  body: string;
  authorName: string;
  authorEmail: string;
  date: string;
  parents: string[];
}

export interface CommitDetail extends CommitEntry {
  diff: string;
  stats: string;
}

export interface RefItem {
  name: string;
  type: 'branch' | 'tag';
  sha: string;
  shortSha: string;
  date: string;
  subject: string;
  isDefault: boolean;
}

export interface BackupConfig {
  organizationName: string;
  nightlyEnabled: boolean;
  nightlyTime: string;
  targetDrivePath: string;
  retentionCount: number;
  lastNightlyRunDate: string | null;
  lastRunAt: string | null;
}

export interface SnapshotRepoRecord {
  name: string;
  status: 'backed_up' | 'empty_skipped' | 'failed';
  bundleFile: string | null;
  sizeBytes: number;
  sha256: string | null;
  verified: boolean;
  commitCount: number;
  error?: string;
}

export interface SnapshotRun {
  id: string;
  timestamp: string;
  trigger: 'manual' | 'nightly-auto';
  targetDrivePath: string;
  snapshotDir: string;
  repoCount: number;
  backedUpCount: number;
  totalSizeBytes: number;
  durationMs: number;
  status: 'verified' | 'partial' | 'failed';
  repos: SnapshotRepoRecord[];
  error?: string;
}

export interface StorageOverview {
  reposDir: string;
  reposCount: number;
  reposSizeBytes: number;
  snapshotsCount: number;
  snapshotsSizeBytes: number;
  serverHost: string;
}
