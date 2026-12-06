import React, { useMemo, useState } from 'react';
import { FolderGit2, GitBranch, Plus, Search, X } from 'lucide-react';
import type { RepositorySummary } from '../types.ts';
import { formatBytes, formatRelativeTime } from '../utils/format.ts';

interface RepositoriesViewProps {
  repos: RepositorySummary[];
  loading: boolean;
  error: string | null;
  onSelectRepo: (name: string) => void;
  onRefresh: () => Promise<void>;
  createModalOpen: boolean;
  onCloseCreateModal: () => void;
  onOpenCreateModal: () => void;
}

type RepoFilter = 'all' | 'active' | 'archived';

export const RepositoriesView: React.FC<RepositoriesViewProps> = ({
  repos,
  loading,
  error,
  onSelectRepo,
  onRefresh,
  createModalOpen,
  onCloseCreateModal,
  onOpenCreateModal,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<RepoFilter>('all');

  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [defaultBranch, setDefaultBranch] = useState('main');
  const [initReadme, setInitReadme] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const filteredRepos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return repos.filter((repo) => {
      if (filter === 'active' && repo.archived) return false;
      if (filter === 'archived' && !repo.archived) return false;
      if (!q) return true;
      return (
        repo.name.toLowerCase().includes(q) ||
        repo.description.toLowerCase().includes(q)
      );
    });
  }, [repos, search, filter]);

  const counts = useMemo(() => {
    const active = repos.filter((r) => !r.archived).length;
    const archived = repos.length - active;
    return { all: repos.length, active, archived };
  }, [repos]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const res = await fetch('/api/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName,
          description: newDesc,
          defaultBranch,
          initReadme,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create repository');
      }
      setNewName('');
      setNewDesc('');
      setDefaultBranch('main');
      setInitReadme(true);
      onCloseCreateModal();
      await onRefresh();
      if (data.repo?.name) {
        onSelectRepo(data.repo.name);
      }
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create repository');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Find a repository..."
            aria-label="Find a repository"
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white pr-3 pl-9 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:border-neutral-400"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-100 p-1 dark:border-neutral-800 dark:bg-neutral-900">
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'active', label: `Active (${counts.active})` },
              { id: 'archived', label: `Archived (${counts.archived})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                filter === tab.id
                  ? 'bg-white text-neutral-900 shadow-xs dark:bg-neutral-800 dark:text-neutral-100'
                  : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
        {loading ? (
          <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="flex items-center justify-between px-5 py-4">
                <div className="space-y-2">
                  <div className="h-4 w-40 animate-pulse rounded bg-neutral-200 dark:bg-neutral-800" />
                  <div className="h-3 w-72 animate-pulse rounded bg-neutral-100 dark:bg-neutral-800/60" />
                </div>
                <div className="h-3 w-24 animate-pulse rounded bg-neutral-100 dark:bg-neutral-800/60" />
              </div>
            ))}
          </div>
        ) : filteredRepos.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <FolderGit2 className="mx-auto h-8 w-8 text-neutral-400" aria-hidden="true" />
            <h3 className="mt-3 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              {repos.length === 0 ? 'No repositories yet' : 'No matching repositories'}
            </h3>
            <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
              {repos.length === 0
                ? 'Create your first bare Git repository on this local organization server.'
                : 'Try adjusting your search query or archive filter.'}
            </p>
            {repos.length === 0 && (
              <button
                type="button"
                onClick={onOpenCreateModal}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New Repository
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {filteredRepos.map((repo) => (
              <button
                key={repo.name}
                type="button"
                onClick={() => onSelectRepo(repo.name)}
                className="flex w-full flex-col gap-2 px-5 py-4 text-left transition-colors hover:bg-neutral-50 sm:flex-row sm:items-center sm:justify-between dark:hover:bg-neutral-800/40"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5">
                    <span className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                      {repo.name}
                    </span>
                    {repo.archived && (
                      <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                        · Archived
                      </span>
                    )}
                  </div>
                  {repo.description ? (
                    <p className="mt-0.5 truncate text-sm text-neutral-600 dark:text-neutral-400">
                      {repo.description}
                    </p>
                  ) : (
                    <p className="mt-0.5 text-sm text-neutral-400 dark:text-neutral-500">
                      No description provided
                    </p>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
                    <span className="inline-flex items-center gap-1 font-mono">
                      <GitBranch className="h-3 w-3" aria-hidden="true" />
                      {repo.defaultBranch}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {repo.commitCount} {repo.commitCount === 1 ? 'commit' : 'commits'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{formatBytes(repo.sizeBytes)}</span>
                    {repo.lastCommit && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate max-w-sm">
                          {repo.lastCommit.message}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="shrink-0 text-left sm:text-right">
                  <div className="font-mono text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                    {repo.lastCommit ? formatRelativeTime(repo.lastCommit.date) : formatRelativeTime(repo.createdAt)}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-neutral-400 tabular-nums dark:text-neutral-500">
                    {repo.lastCommit ? repo.lastCommit.shortSha : 'empty'}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {createModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-repo-title"
        >
          <div className="w-full max-w-md rounded-xl border border-neutral-200 bg-white p-6 shadow-lg dark:border-neutral-800 dark:bg-neutral-900">
            <div className="flex items-center justify-between">
              <h2 id="create-repo-title" className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                Create Local Repository
              </h2>
              <button
                type="button"
                onClick={onCloseCreateModal}
                aria-label="Close modal"
                className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="mt-4 space-y-4">
              {createError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                  {createError}
                </div>
              )}

              <div>
                <label htmlFor="repo-name" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Repository Name
                </label>
                <input
                  id="repo-name"
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="internal-api"
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 font-mono text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100 dark:focus:border-neutral-400"
                />
                <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                  Letters, numbers, dots, underscores, or hyphens. Stored as a bare Git repo.
                </p>
              </div>

              <div>
                <label htmlFor="repo-desc" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Description
                </label>
                <input
                  id="repo-desc"
                  type="text"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Optional short summary for your team"
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100 dark:focus:border-neutral-400"
                />
              </div>

              <div>
                <label htmlFor="repo-branch" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Default Branch
                </label>
                <input
                  id="repo-branch"
                  type="text"
                  value={defaultBranch}
                  onChange={(e) => setDefaultBranch(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 font-mono text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100 dark:focus:border-neutral-400"
                />
              </div>

              <label className="flex items-start gap-2.5 text-sm text-neutral-700 dark:text-neutral-300">
                <input
                  type="checkbox"
                  checked={initReadme}
                  onChange={(e) => setInitReadme(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                />
                <span>
                  Initialize with <span className="font-mono text-xs">README.md</span> and{' '}
                  <span className="font-mono text-xs">.gitignore</span>
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onCloseCreateModal}
                  className="rounded-lg border border-neutral-200 px-4 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating || !newName.trim()}
                  className="rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
                >
                  {creating ? 'Creating...' : 'Create Repository'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
