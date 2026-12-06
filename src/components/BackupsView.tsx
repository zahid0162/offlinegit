import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderSync,
  HardDrive,
  Play,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { BackupConfig, SnapshotRun } from '../types.ts';
import { formatBytes, formatDateTime, formatRelativeTime } from '../utils/format.ts';

interface BackupsViewProps {
  onRepoRestored: () => Promise<void>;
  onConfigUpdated: (config: BackupConfig) => void;
}

export const BackupsView: React.FC<BackupsViewProps> = ({
  onRepoRestored,
  onConfigUpdated,
}) => {
  const [config, setConfig] = useState<BackupConfig | null>(null);
  const [history, setHistory] = useState<SnapshotRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningSnapshot, setRunningSnapshot] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Form fields
  const [nightlyEnabled, setNightlyEnabled] = useState(true);
  const [nightlyTime, setNightlyTime] = useState('02:00');
  const [targetDrivePath, setTargetDrivePath] = useState('');
  const [retentionCount, setRetentionCount] = useState(30);

  // Path test state
  const [testingPath, setTestingPath] = useState(false);
  const [pathTestResult, setPathTestResult] = useState<{
    writable: boolean;
    resolvedPath: string;
    message: string;
  } | null>(null);

  // Verification modal state
  const [verifyModal, setVerifyModal] = useState<{
    id: string;
    valid: boolean;
    details: Array<{ name: string; valid: boolean; reason: string }>;
  } | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  // Restore modal state
  const [restoreSnapshot, setRestoreSnapshot] = useState<SnapshotRun | null>(null);
  const [restoreSourceRepo, setRestoreSourceRepo] = useState('');
  const [restoreTargetName, setRestoreTargetName] = useState('');
  const [restoring, setRestoring] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cfgRes, histRes] = await Promise.all([
        fetch('/api/backups/config'),
        fetch('/api/backups/history'),
      ]);
      const cfgData = await cfgRes.json();
      const histData = await histRes.json();
      if (!cfgRes.ok) throw new Error(cfgData.error || 'Failed to load backup configuration');
      if (!histRes.ok) throw new Error(histData.error || 'Failed to load backup history');

      const c: BackupConfig = cfgData.config;
      setConfig(c);
      onConfigUpdated(c);
      setNightlyEnabled(c.nightlyEnabled);
      setNightlyTime(c.nightlyTime);
      setTargetDrivePath(c.targetDrivePath);
      setRetentionCount(c.retentionCount);
      setHistory(histData.history || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load backups');
    } finally {
      setLoading(false);
    }
  }, [onConfigUpdated]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/backups/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nightlyEnabled,
          nightlyTime,
          targetDrivePath,
          retentionCount: Number(retentionCount),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save configuration');
      setConfig(data.config);
      onConfigUpdated(data.config);
      setTargetDrivePath(data.config.targetDrivePath);
      setNotice('Nightly snapshot schedule and local drive path saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleTestPath = async () => {
    setTestingPath(true);
    setPathTestResult(null);
    setError(null);
    try {
      const res = await fetch('/api/backups/test-path', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetDrivePath }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Path check failed');
      setPathTestResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Path check failed');
    } finally {
      setTestingPath(false);
    }
  };

  const handleRunSnapshot = async () => {
    setRunningSnapshot(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/backups/run', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Snapshot run failed');
      setNotice(`Snapshot ${data.run.id} completed (${data.run.backedUpCount} repositories backed up).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Snapshot run failed');
    } finally {
      setRunningSnapshot(false);
    }
  };

  const handleVerifySnapshot = async (id: string) => {
    setVerifyingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/backups/${encodeURIComponent(id)}/verify`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Verification failed');
      setVerifyModal(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleDeleteSnapshot = async (id: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/backups/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Delete failed');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const openRestoreModal = (run: SnapshotRun) => {
    const backedUp = run.repos.filter((r) => r.status === 'backed_up');
    const first = backedUp[0]?.name || '';
    setRestoreSnapshot(run);
    setRestoreSourceRepo(first);
    setRestoreTargetName(first ? `${first}-restored` : '');
  };

  const handleRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restoreSnapshot) return;
    setRestoring(true);
    setError(null);
    try {
      const res = await fetch(`/api/backups/${encodeURIComponent(restoreSnapshot.id)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceRepoName: restoreSourceRepo,
          targetRepoName: restoreTargetName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Restore failed');
      setRestoreSnapshot(null);
      setNotice(`Restored "${restoreSourceRepo}" as new repository "${data.restoredName}".`);
      await onRepoRestored();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Configuration & Manual Trigger */}
      <div className="grid gap-6 lg:grid-cols-3">
        <form
          onSubmit={handleSaveConfig}
          className="rounded-lg border border-neutral-200 bg-white p-6 lg:col-span-2 dark:border-neutral-800 dark:bg-neutral-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-4 dark:border-neutral-800">
            <div>
              <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                Automatic Nightly Snapshot Schedule
              </h2>
              <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                Creates verified <span className="font-mono">.bundle</span> archives and SHA-256 manifests for every repository on your local network drive.
              </p>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-neutral-800 dark:text-neutral-200">
              <input
                type="checkbox"
                checked={nightlyEnabled}
                onChange={(e) => setNightlyEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
              />
              Enable nightly auto-backup
            </label>
          </div>

          <div className="mt-5 space-y-4">
            <div>
              <label htmlFor="target-drive-path" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                Local Network Drive / Mount Path
              </label>
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                <input
                  id="target-drive-path"
                  type="text"
                  required
                  value={targetDrivePath}
                  onChange={(e) => {
                    setTargetDrivePath(e.target.value);
                    setPathTestResult(null);
                  }}
                  placeholder="/mnt/nas/offlinegit-backups"
                  className="h-10 flex-1 rounded-lg border border-neutral-200 bg-white px-3 font-mono text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                />
                <button
                  type="button"
                  onClick={handleTestPath}
                  disabled={testingPath || !targetDrivePath.trim()}
                  className="h-10 whitespace-nowrap shrink-0 rounded-lg border border-neutral-200 px-3.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                >
                  {testingPath ? 'Testing...' : 'Test Drive Path'}
                </button>
              </div>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                Point to a mounted SMB/NFS share (e.g. <span className="font-mono">/mnt/nas/git-backups</span>) or local secondary disk path.
              </p>

              {pathTestResult && (
                <div
                  className={`mt-2 flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                    pathTestResult.writable
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300'
                  }`}
                >
                  {pathTestResult.writable ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <div>
                    <span className="font-medium">{pathTestResult.message}</span>{' '}
                    <span className="font-mono opacity-80">({pathTestResult.resolvedPath})</span>
                  </div>
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="nightly-time" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Nightly Snapshot Time (Server Local Time)
                </label>
                <input
                  id="nightly-time"
                  type="time"
                  required
                  value={nightlyTime}
                  onChange={(e) => setNightlyTime(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 font-mono text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="retention-count" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Snapshot Retention (Max Daily Snapshots)
                </label>
                <input
                  id="retention-count"
                  type="number"
                  min={1}
                  max={365}
                  required
                  value={retentionCount}
                  onChange={(e) => setRetentionCount(Number(e.target.value))}
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 font-mono text-sm tabular-nums text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                />
              </div>
            </div>

            <div className="flex items-center justify-end pt-2">
              <button
                type="submit"
                disabled={saving || loading}
                className="rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
              >
                {saving ? 'Saving...' : 'Save Schedule'}
              </button>
            </div>
          </div>
        </form>

        {/* Manual Snapshot Action Card */}
        <div className="flex flex-col justify-between rounded-lg border border-neutral-200 bg-white p-6 dark:border-neutral-800 dark:bg-neutral-900">
          <div>
            <div className="flex items-center gap-2 text-neutral-900 dark:text-neutral-100">
              <HardDrive className="h-4 w-4 text-neutral-500" aria-hidden="true" />
              <h2 className="text-base font-semibold">On-Demand Snapshot</h2>
            </div>
            <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
              Run an immediate full snapshot of all local bare repositories to your configured drive without waiting for the nightly window.
            </p>

            <dl className="mt-5 space-y-2.5 border-t border-neutral-200 pt-4 text-xs dark:border-neutral-800">
              <div className="flex items-center justify-between">
                <dt className="text-neutral-500 dark:text-neutral-400">Nightly status</dt>
                <dd className="font-medium text-neutral-900 dark:text-neutral-100">
                  {config?.nightlyEnabled ? `Active at ${config.nightlyTime}` : 'Paused'}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-neutral-500 dark:text-neutral-400">Last snapshot</dt>
                <dd className="font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                  {config?.lastRunAt ? formatRelativeTime(config.lastRunAt) : 'None yet'}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-neutral-500 dark:text-neutral-400">Stored snapshots</dt>
                <dd className="font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                  {history.length}
                </dd>
              </div>
            </dl>
          </div>

          <button
            type="button"
            onClick={handleRunSnapshot}
            disabled={runningSnapshot || loading}
            className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-neutral-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            {runningSnapshot ? 'Creating Snapshot...' : 'Run Snapshot Now'}
          </button>
        </div>
      </div>

      {/* Snapshot History Table */}
      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex items-center justify-between border-b border-neutral-200 bg-neutral-50 px-5 py-3 dark:border-neutral-800 dark:bg-neutral-950">
          <h3 className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
            Snapshot History
          </h3>
          <span className="font-mono text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
            {history.length} total
          </span>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-neutral-500 dark:text-neutral-400">Loading snapshots...</div>
        ) : history.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <FolderSync className="mx-auto h-8 w-8 text-neutral-400" aria-hidden="true" />
            <h4 className="mt-3 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              No snapshots recorded yet
            </h4>
            <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
              Click "Run Snapshot Now" to verify your local network drive backup pipeline immediately.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-neutral-200 text-xs font-medium text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
                  <th className="px-5 py-3">Timestamp</th>
                  <th className="px-4 py-3">Trigger</th>
                  <th className="px-4 py-3">Destination</th>
                  <th className="px-4 py-3 text-right">Repos</th>
                  <th className="px-4 py-3 text-right">Size</th>
                  <th className="px-4 py-3">Integrity</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {history.map((run) => (
                  <tr key={run.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-800/40">
                    <td className="whitespace-nowrap px-5 py-3">
                      <div className="font-mono text-xs font-medium text-neutral-900 tabular-nums dark:text-neutral-100">
                        {formatDateTime(run.timestamp)}
                      </div>
                      <div className="font-mono text-[11px] text-neutral-400 tabular-nums">
                        {run.id}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-neutral-600 dark:text-neutral-300">
                      {run.trigger === 'nightly-auto' ? 'Nightly Auto' : 'Manual'}
                    </td>
                    <td className="max-w-[220px] truncate px-4 py-3 font-mono text-xs text-neutral-600 dark:text-neutral-400" title={run.snapshotDir}>
                      {run.targetDrivePath}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs tabular-nums text-neutral-700 dark:text-neutral-300">
                      {run.backedUpCount}/{run.repoCount}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs tabular-nums text-neutral-700 dark:text-neutral-300">
                      {formatBytes(run.totalSizeBytes)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs">
                      {run.status === 'verified' ? (
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Verified
                        </span>
                      ) : run.status === 'partial' ? (
                        <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                          Partial
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-medium text-red-700 dark:text-red-400">
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                          Failed
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleVerifySnapshot(run.id)}
                          disabled={verifyingId === run.id}
                          className="inline-flex items-center gap-1 rounded border border-neutral-200 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                        >
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          {verifyingId === run.id ? 'Checking...' : 'Verify'}
                        </button>
                        {run.backedUpCount > 0 && (
                          <button
                            type="button"
                            onClick={() => openRestoreModal(run)}
                            className="inline-flex items-center gap-1 rounded border border-neutral-200 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            Restore
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteSnapshot(run.id)}
                          aria-label={`Delete snapshot ${run.id}`}
                          className="rounded p-1.5 text-neutral-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Verify Results Modal */}
      {verifyModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="verify-modal-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-neutral-200 bg-white p-6 shadow-lg dark:border-neutral-800 dark:bg-neutral-900">
            <div className="flex items-center justify-between">
              <h3 id="verify-modal-title" className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                Snapshot Integrity Report
              </h3>
              <button
                type="button"
                onClick={() => setVerifyModal(null)}
                aria-label="Close report"
                className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 font-mono text-xs text-neutral-500 dark:text-neutral-400">{verifyModal.id}</p>

            <div className="mt-4 divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
              {verifyModal.details.map((item) => (
                <div key={item.name} className="flex items-center justify-between px-4 py-2.5 text-xs">
                  <span className="font-mono font-medium text-neutral-900 dark:text-neutral-100">{item.name}</span>
                  <span
                    className={
                      item.valid
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-700 dark:text-red-400'
                    }
                  >
                    {item.reason}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setVerifyModal(null)}
                className="rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore Modal */}
      {restoreSnapshot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restore-modal-title"
        >
          <div className="w-full max-w-md rounded-xl border border-neutral-200 bg-white p-6 shadow-lg dark:border-neutral-800 dark:bg-neutral-900">
            <div className="flex items-center justify-between">
              <h3 id="restore-modal-title" className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                Restore Repository from Snapshot
              </h3>
              <button
                type="button"
                onClick={() => setRestoreSnapshot(null)}
                aria-label="Close restore modal"
                className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleRestore} className="mt-4 space-y-4">
              <div>
                <label htmlFor="restore-source" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Snapshot Repository Bundle
                </label>
                <select
                  id="restore-source"
                  value={restoreSourceRepo}
                  onChange={(e) => {
                    setRestoreSourceRepo(e.target.value);
                    setRestoreTargetName(`${e.target.value}-restored`);
                  }}
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 font-mono text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                >
                  {restoreSnapshot.repos
                    .filter((r) => r.status === 'backed_up')
                    .map((r) => (
                      <option key={r.name} value={r.name}>
                        {r.name} ({r.commitCount} commits · {formatBytes(r.sizeBytes)})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label htmlFor="restore-target" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Restore As Repository Name
                </label>
                <input
                  id="restore-target"
                  type="text"
                  required
                  value={restoreTargetName}
                  onChange={(e) => setRestoreTargetName(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 font-mono text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                />
                <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                  Restores safely into a new bare repository without overwriting live repositories.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRestoreSnapshot(null)}
                  className="rounded-lg border border-neutral-200 px-4 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={restoring || !restoreSourceRepo || !restoreTargetName.trim()}
                  className="rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
                >
                  {restoring ? 'Restoring...' : 'Restore Repository'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
