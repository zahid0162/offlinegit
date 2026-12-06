import React, { useEffect, useState } from 'react';
import { Check, Copy, HardDrive, Lock, Terminal } from 'lucide-react';
import type { BackupConfig, StorageOverview } from '../types.ts';
import { copyToClipboard, formatBytes } from '../utils/format.ts';

interface SettingsViewProps {
  config: BackupConfig | null;
  onConfigUpdated: (config: BackupConfig) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  config,
  onConfigUpdated,
}) => {
  const [orgName, setOrgName] = useState(config?.organizationName || 'Local Engineering');
  const [storage, setStorage] = useState<StorageOverview | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  useEffect(() => {
    if (config?.organizationName) {
      setOrgName(config.organizationName);
    }
  }, [config]);

  useEffect(() => {
    const loadStorage = async () => {
      try {
        const res = await fetch('/api/storage');
        const data = await res.json();
        if (res.ok && data.overview) {
          setStorage(data.overview);
        }
      } catch {
        // ignore
      }
    };
    void loadStorage();
  }, []);

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/backups/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationName: orgName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update organization');
      onConfigUpdated(data.config);
      setNotice('Organization settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const isCloudPreview =
    typeof window !== 'undefined' && window.location.hostname.endsWith('.run.app');
  const origin =
    typeof window !== 'undefined' && !isCloudPreview
      ? window.location.origin
      : 'http://localhost:3000';
  const cliSnippet = `git clone ${origin}/git/<repo-name>.git\ncd <repo-name>\ngit commit -am "Local commit"\ngit push origin main`;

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

      <div className="grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleSaveOrg}
          className="rounded-lg border border-neutral-200 bg-white p-6 dark:border-neutral-800 dark:bg-neutral-900"
        >
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
            Organization Identity
          </h2>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            Displayed in your local sidebar workspace for your engineering team.
          </p>

          <div className="mt-4 space-y-4">
            <div>
              <label htmlFor="org-name" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                Organization Name
              </label>
              <input
                id="org-name"
                type="text"
                required
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
              />
            </div>

            <button
              type="submit"
              disabled={saving || !orgName.trim()}
              className="rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
            >
              {saving ? 'Saving...' : 'Save Organization'}
            </button>
          </div>
        </form>

        <div className="rounded-lg border border-neutral-200 bg-white p-6 dark:border-neutral-800 dark:bg-neutral-900">
          <div className="flex items-center gap-2 text-neutral-900 dark:text-neutral-100">
            <HardDrive className="h-4 w-4 text-neutral-500" aria-hidden="true" />
            <h2 className="text-base font-semibold">Local Disk Footprint</h2>
          </div>

          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex items-center justify-between border-b border-neutral-100 pb-2.5 dark:border-neutral-800">
              <dt className="text-neutral-500 dark:text-neutral-400">Bare Repositories Directory</dt>
              <dd className="max-w-[240px] truncate font-mono text-xs text-neutral-900 dark:text-neutral-100">
                {storage?.reposDir || './data/repos'}
              </dd>
            </div>
            <div className="flex items-center justify-between border-b border-neutral-100 pb-2.5 dark:border-neutral-800">
              <dt className="text-neutral-500 dark:text-neutral-400">Repositories Storage</dt>
              <dd className="font-mono text-xs tabular-nums text-neutral-900 dark:text-neutral-100">
                {storage ? `${storage.reposCount} repos · ${formatBytes(storage.reposSizeBytes)}` : '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-neutral-500 dark:text-neutral-400">Snapshots on Network Drive</dt>
              <dd className="font-mono text-xs tabular-nums text-neutral-900 dark:text-neutral-100">
                {storage ? `${storage.snapshotsCount} snapshots · ${formatBytes(storage.snapshotsSizeBytes)}` : '—'}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="rounded-lg border border-neutral-200 bg-white p-6 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-neutral-900 dark:text-neutral-100">
            <Terminal className="h-4 w-4 text-neutral-500" aria-hidden="true" />
            <h2 className="text-base font-semibold">Git CLI Access (Localhost & Internal LAN)</h2>
          </div>
          <button
            type="button"
            onClick={async () => {
              const ok = await copyToClipboard(cliSnippet);
              if (ok) {
                setCopiedCmd(true);
                setTimeout(() => setCopiedCmd(false), 1800);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            {copiedCmd ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedCmd ? 'Copied' : 'Copy'}
          </button>
        </div>

        <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
          Your team can clone and push directly over HTTP using standard Git CLI without any external accounts or internet connectivity.
        </p>

        <pre className="mt-3 overflow-x-auto rounded-lg border border-neutral-200 bg-neutral-50 p-4 font-mono text-xs leading-6 text-neutral-800 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-200">
          <code>{cliSnippet}</code>
        </pre>

        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-neutral-200 bg-neutral-50 p-3.5 text-xs text-neutral-600 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-400">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />
          <span>
            Air-gapped architecture: offlinegit runs its own Git Smart HTTP backend and nightly bundler locally on this machine. No telemetry, external fonts, CDN scripts, or remote APIs are contacted.
          </span>
        </div>
      </div>
    </div>
  );
};
