import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Check,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FilePlus2,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  Pencil,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CommitDetail,
  CommitEntry,
  FileBlob,
  RefItem,
  RepositorySummary,
  TreeEntry,
} from '../types.ts';
import { copyToClipboard, formatBytes, formatDateTime, formatRelativeTime } from '../utils/format.ts';
import { MarkdownViewer } from './MarkdownViewer.tsx';

interface RepoDetailViewProps {
  repoName: string;
  onBack: () => void;
  onRepoDeleted: () => Promise<void>;
  onRepoUpdated: () => Promise<void>;
}

type DetailTab = 'code' | 'commits' | 'branches' | 'settings';

export const RepoDetailView: React.FC<RepoDetailViewProps> = ({
  repoName,
  onBack,
  onRepoDeleted,
  onRepoUpdated,
}) => {
  const [repo, setRepo] = useState<RepositorySummary | null>(null);
  const [branches, setBranches] = useState<RefItem[]>([]);
  const [tags, setTags] = useState<RefItem[]>([]);
  const [activeRef, setActiveRef] = useState('main');
  const [activeTab, setActiveTab] = useState<DetailTab>('code');

  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<TreeEntry[]>([]);
  const [readmeContent, setReadmeContent] = useState<string | null>(null);
  const [selectedBlob, setSelectedBlob] = useState<FileBlob | null>(null);
  const [loadingTree, setLoadingTree] = useState(false);

  const [commits, setCommits] = useState<CommitEntry[]>([]);
  const [selectedCommit, setSelectedCommit] = useState<CommitDetail | null>(null);
  const [loadingCommits, setLoadingCommits] = useState(false);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // File editor modal (Create or Edit file)
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorFilePath, setEditorFilePath] = useState('');
  const [editorContent, setEditorContent] = useState('');
  const [editorMessage, setEditorMessage] = useState('');
  const [editorIsNew, setEditorIsNew] = useState(true);
  const [committing, setCommitting] = useState(false);

  // Branch creation
  const [newBranchName, setNewBranchName] = useState('');
  const [branchSource, setBranchSource] = useState('main');

  // Settings state
  const [editDescription, setEditDescription] = useState('');
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  const isCloudPreview =
    typeof window !== 'undefined' && window.location.hostname.endsWith('.run.app');
  const origin =
    typeof window !== 'undefined' && !isCloudPreview
      ? window.location.origin
      : 'http://localhost:3000';
  const httpCloneUrl = `${origin}/git/${repoName}.git`;

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    }
  };

  const loadRepoHeader = useCallback(async () => {
    setError(null);
    try {
      const [repoRes, refsRes] = await Promise.all([
        fetch(`/api/repos/${encodeURIComponent(repoName)}`),
        fetch(`/api/repos/${encodeURIComponent(repoName)}/refs`),
      ]);
      const repoData = await repoRes.json();
      if (!repoRes.ok) throw new Error(repoData.error || 'Repository not found');

      const refsData = await refsRes.json();
      const summary: RepositorySummary = repoData.repo;
      setRepo(summary);
      setEditDescription(summary.description);
      setBranches(refsData.branches || []);
      setTags(refsData.tags || []);
      const defaultRef = refsData.defaultBranch || summary.defaultBranch || 'main';
      setActiveRef((prev) => {
        const allNames = [...(refsData.branches || []), ...(refsData.tags || [])].map((r: RefItem) => r.name);
        return allNames.includes(prev) ? prev : defaultRef;
      });
      setBranchSource(defaultRef);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load repository');
    }
  }, [repoName]);

  const loadTree = useCallback(
    async (ref: string, subpath: string) => {
      setLoadingTree(true);
      setSelectedBlob(null);
      setReadmeContent(null);
      try {
        const params = new URLSearchParams({ ref, path: subpath });
        const res = await fetch(`/api/repos/${encodeURIComponent(repoName)}/tree?${params.toString()}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load files');
        const list: TreeEntry[] = data.entries || [];
        setEntries(list);

        const readmeEntry = list.find(
          (e) => e.type === 'blob' && e.name.toLowerCase() === 'readme.md'
        );
        if (readmeEntry) {
          const blobParams = new URLSearchParams({ ref, path: readmeEntry.path });
          const blobRes = await fetch(`/api/repos/${encodeURIComponent(repoName)}/blob?${blobParams.toString()}`);
          if (blobRes.ok) {
            const blobData = await blobRes.json();
            if (blobData.blob && !blobData.blob.isBinary) {
              setReadmeContent(blobData.blob.content);
            }
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load repository tree');
      } finally {
        setLoadingTree(false);
      }
    },
    [repoName]
  );

  const loadBlob = async (ref: string, filePath: string) => {
    setLoadingTree(true);
    try {
      const params = new URLSearchParams({ ref, path: filePath });
      const res = await fetch(`/api/repos/${encodeURIComponent(repoName)}/blob?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load file');
      setSelectedBlob(data.blob);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read file');
    } finally {
      setLoadingTree(false);
    }
  };

  const loadCommits = useCallback(
    async (ref: string) => {
      setLoadingCommits(true);
      try {
        const params = new URLSearchParams({ ref, limit: '60' });
        const res = await fetch(`/api/repos/${encodeURIComponent(repoName)}/commits?${params.toString()}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load commits');
        setCommits(data.commits || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load commit history');
      } finally {
        setLoadingCommits(false);
      }
    },
    [repoName]
  );

  const loadCommitDetail = async (sha: string) => {
    setLoadingCommits(true);
    try {
      const res = await fetch(`/api/repos/${encodeURIComponent(repoName)}/commits/${encodeURIComponent(sha)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load commit');
      setSelectedCommit(data.commit);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load commit diff');
    } finally {
      setLoadingCommits(false);
    }
  };

  useEffect(() => {
    setCurrentPath('');
    setSelectedBlob(null);
    setSelectedCommit(null);
    setActiveTab('code');
    void loadRepoHeader();
  }, [repoName, loadRepoHeader]);

  useEffect(() => {
    if (!repo) return;
    if (activeTab === 'code' && !selectedBlob) {
      void loadTree(activeRef, currentPath);
    } else if (activeTab === 'commits') {
      void loadCommits(activeRef);
    }
  }, [repo, activeTab, activeRef, currentPath, selectedBlob, loadTree, loadCommits]);

  const openNewFileModal = () => {
    setEditorIsNew(true);
    setEditorFilePath(currentPath ? `${currentPath}/` : '');
    setEditorContent('');
    setEditorMessage('');
    setEditorOpen(true);
  };

  const openEditFileModal = (blob: FileBlob) => {
    setEditorIsNew(false);
    setEditorFilePath(blob.path);
    setEditorContent(blob.content);
    setEditorMessage(`Update ${blob.path}`);
    setEditorOpen(true);
  };

  const handleCommitFile = async (e: React.FormEvent) => {
    e.preventDefault();
    setCommitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/repos/${encodeURIComponent(repoName)}/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          branch: activeRef,
          filePath: editorFilePath,
          content: editorContent,
          commitMessage: editorMessage || `Update ${editorFilePath}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to commit file');
      setEditorOpen(false);
      await loadRepoHeader();
      await onRepoUpdated();
      if (selectedBlob && !editorIsNew) {
        await loadBlob(activeRef, editorFilePath);
      } else {
        setSelectedBlob(null);
        await loadTree(activeRef, currentPath);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Commit failed');
    } finally {
      setCommitting(false);
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch(`/api/repos/${encodeURIComponent(repoName)}/branches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newBranch: newBranchName, fromRef: branchSource }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create branch');
      setNewBranchName('');
      await loadRepoHeader();
      await onRepoUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Branch creation failed');
    }
  };

  const handleDeleteBranch = async (branchName: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/repos/${encodeURIComponent(repoName)}/branches`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: branchName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete branch');
      await loadRepoHeader();
      await onRepoUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Branch deletion failed');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setError(null);
    try {
      const res = await fetch(`/api/repos/${encodeURIComponent(repoName)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: editDescription }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update settings');
      setRepo(data.repo);
      await onRepoUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleArchive = async () => {
    if (!repo) return;
    setSavingSettings(true);
    setError(null);
    try {
      const res = await fetch(`/api/repos/${encodeURIComponent(repoName)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived: !repo.archived }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to toggle archive state');
      setRepo(data.repo);
      await onRepoUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update archive state');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDeleteRepo = async () => {
    if (deleteConfirmName !== repoName) return;
    setSavingSettings(true);
    setError(null);
    try {
      const res = await fetch(`/api/repos/${encodeURIComponent(repoName)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete repository');
      await onRepoDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
      setSavingSettings(false);
    }
  };

  const pathSegments = currentPath ? currentPath.split('/') : [];

  return (
    <div className="space-y-6">
      {/* Header summary + Clone bar */}
      <div className="rounded-lg border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                {repoName}
              </h1>
              {repo?.archived && (
                <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                  · Archived
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
              {repo?.description || 'Bare local Git repository hosted on offlinegit.'}
            </p>
            {repo && (
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
                <span className="font-mono tabular-nums">{repo.commitCount} commits</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{repo.branchCount} branches</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{formatBytes(repo.sizeBytes)}</span>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950">
                <span className="border-r border-neutral-200 px-2.5 py-2 text-xs font-medium text-neutral-500 whitespace-nowrap shrink-0 dark:border-neutral-800 dark:text-neutral-400">
                  Local Clone
                </span>
                <code className="max-w-[260px] truncate px-3 py-2 font-mono text-xs text-neutral-800 dark:text-neutral-200">
                  git clone {httpCloneUrl}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy('http', `git clone ${httpCloneUrl}`)}
                  aria-label="Copy HTTP clone command"
                  className="border-l border-neutral-200 px-2.5 py-2 text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                >
                  {copiedKey === 'http' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>

              {repo && (
                <div className="flex items-center gap-2">
                  {repo.commitCount > 0 && (
                    <a
                      href={`/api/repos/${encodeURIComponent(repoName)}/bundle`}
                      className="inline-flex whitespace-nowrap shrink-0 items-center justify-center gap-1.5 rounded-lg bg-neutral-900 px-3 py-2 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      .bundle
                    </a>
                  )}
                  <a
                    href={`/api/repos/${encodeURIComponent(repoName)}/archive?ref=${encodeURIComponent(activeRef)}`}
                    className="inline-flex whitespace-nowrap shrink-0 items-center justify-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    tar.gz
                  </a>
                </div>
              )}
            </div>
            {isCloudPreview && (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                To clone from this preview into your terminal, download <span className="font-mono">.bundle</span> and run{' '}
                <span className="font-mono">git clone {repoName}.bundle</span>. Use the HTTP URL when running on localhost/LAN.
              </p>
            )}
          </div>
        </div>

        {/* Sub-navigation tabs */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-3 dark:border-neutral-800">
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'code', label: 'Code', icon: FileCode2 },
                { id: 'commits', label: 'Commits', icon: GitCommitHorizontal },
                { id: 'branches', label: 'Branches & Tags', icon: GitBranch },
                { id: 'settings', label: 'Settings', icon: Archive },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    if (tab.id === 'commits') setSelectedCommit(null);
                  }}
                  className={`inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    activeTab === tab.id
                      ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                      : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onBack}
            className="text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
          >
            Back to all repositories
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* CODE TAB */}
      {activeTab === 'code' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <GitBranch className="h-4 w-4 text-neutral-500" aria-hidden="true" />
                <select
                  value={activeRef}
                  aria-label="Select branch or tag"
                  onChange={(e) => {
                    setActiveRef(e.target.value);
                    setCurrentPath('');
                    setSelectedBlob(null);
                  }}
                  className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 font-mono text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100"
                >
                  {branches.length === 0 && <option value="main">main</option>}
                  {branches.map((b) => (
                    <option key={`b-${b.name}`} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                  {tags.map((t) => (
                    <option key={`t-${t.name}`} value={t.name}>
                      tag: {t.name}
                    </option>
                  ))}
                </select>
              </div>

              {(currentPath || selectedBlob) && (
                <nav className="flex flex-wrap items-center gap-1 text-xs font-mono" aria-label="Directory path">
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentPath('');
                      setSelectedBlob(null);
                    }}
                    className="font-semibold text-neutral-900 hover:underline dark:text-neutral-100"
                  >
                    {repoName}
                  </button>
                  {(selectedBlob ? selectedBlob.path.split('/') : pathSegments).map((seg, idx, arr) => {
                    const targetPath = arr.slice(0, idx + 1).join('/');
                    const isLast = idx === arr.length - 1;
                    return (
                      <React.Fragment key={targetPath}>
                        <ChevronRight className="h-3.5 w-3.5 text-neutral-400" aria-hidden="true" />
                        {isLast && selectedBlob ? (
                          <span className="text-neutral-700 dark:text-neutral-300">{seg}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedBlob(null);
                              setCurrentPath(targetPath);
                            }}
                            className="text-neutral-700 hover:underline dark:text-neutral-300"
                          >
                            {seg}
                          </button>
                        )}
                      </React.Fragment>
                    );
                  })}
                </nav>
              )}
            </div>

            {!repo?.archived && (
              <button
                type="button"
                onClick={openNewFileModal}
                className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
              >
                <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                New File
              </button>
            )}
          </div>

          {selectedBlob ? (
            <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-50 px-4 py-2.5 dark:border-neutral-800 dark:bg-neutral-950">
                <div className="flex items-center gap-2 font-mono text-xs text-neutral-700 dark:text-neutral-300">
                  <span>{selectedBlob.path}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatBytes(selectedBlob.sizeBytes)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{selectedBlob.sha.slice(0, 7)}</span>
                </div>
                <div className="flex items-center gap-2">
                  {!selectedBlob.isBinary && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleCopy('blob', selectedBlob.content)}
                        className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
                      >
                        {copiedKey === 'blob' ? 'Copied' : 'Copy'}
                      </button>
                      {!repo?.archived && (
                        <button
                          type="button"
                          onClick={() => openEditFileModal(selectedBlob)}
                          className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          Edit
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {selectedBlob.isBinary ? (
                <div className="px-6 py-10 text-center text-sm text-neutral-500 dark:text-neutral-400">
                  Binary file ({formatBytes(selectedBlob.sizeBytes)}) — preview unavailable in browser.
                </div>
              ) : (
                <div className="overflow-x-auto bg-white p-0 dark:bg-neutral-950">
                  <table className="w-full border-collapse font-mono text-xs leading-5">
                    <tbody>
                      {selectedBlob.content.split(/\r?\n/).map((line, i) => (
                        <tr key={i} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/60">
                          <td className="w-12 select-none border-r border-neutral-200 px-3 py-0.5 text-right text-neutral-400 tabular-nums dark:border-neutral-800 dark:text-neutral-600">
                            {i + 1}
                          </td>
                          <td className="whitespace-pre px-4 py-0.5 text-neutral-800 dark:text-neutral-200">
                            {line || ' '}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
              {loadingTree ? (
                <div className="p-6 text-sm text-neutral-500 dark:text-neutral-400">
                  Loading repository tree...
                </div>
              ) : entries.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                    This repository is empty
                  </p>
                  <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                    Push commits via <code className="font-mono">git push {httpCloneUrl} main</code> or create a file directly.
                  </p>
                </div>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-neutral-200 bg-neutral-50 text-xs font-medium text-neutral-500 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-400">
                      <th className="px-4 py-2.5">Name</th>
                      <th className="hidden px-4 py-2.5 md:table-cell">Last commit</th>
                      <th className="px-4 py-2.5 text-right">Size</th>
                      <th className="px-4 py-2.5 text-right">Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {currentPath && (
                      <tr>
                        <td colSpan={4} className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              const parts = currentPath.split('/');
                              parts.pop();
                              setCurrentPath(parts.join('/'));
                            }}
                            className="font-mono text-xs font-medium text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
                          >
                            ..
                          </button>
                        </td>
                      </tr>
                    )}
                    {entries.map((entry) => (
                      <tr
                        key={entry.path}
                        className="transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/40"
                      >
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (entry.type === 'tree') {
                                setCurrentPath(entry.path);
                              } else {
                                void loadBlob(activeRef, entry.path);
                              }
                            }}
                            className="inline-flex items-center gap-2 font-mono text-xs font-medium text-neutral-900 hover:underline dark:text-neutral-100"
                          >
                            {entry.type === 'tree' ? (
                              <Folder className="h-4 w-4 text-neutral-500" aria-hidden="true" />
                            ) : (
                              <FileCode2 className="h-4 w-4 text-neutral-400" aria-hidden="true" />
                            )}
                            {entry.name}
                          </button>
                        </td>
                        <td className="hidden max-w-md truncate px-4 py-2.5 text-xs text-neutral-500 md:table-cell dark:text-neutral-400">
                          {entry.lastCommitMessage || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                          {entry.sizeBytes !== null ? formatBytes(entry.sizeBytes) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                          {entry.lastCommitDate ? formatRelativeTime(entry.lastCommitDate) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {!selectedBlob && readmeContent && (
            <div className="rounded-lg border border-neutral-200 bg-white p-6 dark:border-neutral-800 dark:bg-neutral-900">
              <div className="mb-4 border-b border-neutral-200 pb-2 font-mono text-xs font-medium text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
                README.md
              </div>
              <MarkdownViewer content={readmeContent} />
            </div>
          )}
        </div>
      )}

      {/* COMMITS TAB */}
      {activeTab === 'commits' && (
        <div className="space-y-4">
          {selectedCommit ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-neutral-200 bg-white px-5 py-4 dark:border-neutral-800 dark:bg-neutral-900">
                <div>
                  <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                    {selectedCommit.subject}
                  </h2>
                  {selectedCommit.body && (
                    <p className="mt-1 whitespace-pre-wrap text-sm text-neutral-600 dark:text-neutral-400">
                      {selectedCommit.body}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                    <span>{selectedCommit.authorName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{formatDateTime(selectedCommit.date)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{selectedCommit.sha}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCommit(null)}
                  className="rounded-lg border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                >
                  All commits
                </button>
              </div>

              {selectedCommit.stats && (
                <pre className="overflow-x-auto rounded-lg border border-neutral-200 bg-white p-4 font-mono text-xs text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300">
                  {selectedCommit.stats}
                </pre>
              )}

              <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950">
                <div className="border-b border-neutral-200 bg-neutral-50 px-4 py-2 font-mono text-xs font-medium text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
                  Patch Diff
                </div>
                <div className="overflow-x-auto p-3 font-mono text-xs leading-5">
                  {selectedCommit.diff.split('\n').map((line, idx) => {
                    let cls = 'text-neutral-700 dark:text-neutral-300';
                    if (line.startsWith('+') && !line.startsWith('+++')) {
                      cls = 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300';
                    } else if (line.startsWith('-') && !line.startsWith('---')) {
                      cls = 'bg-red-50 text-red-900 dark:bg-red-950/50 dark:text-red-300';
                    } else if (line.startsWith('@@')) {
                      cls = 'bg-neutral-100 text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400';
                    }
                    return (
                      <div key={idx} className={`whitespace-pre px-2 ${cls}`}>
                        {line || ' '}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
              {loadingCommits ? (
                <div className="p-6 text-sm text-neutral-500 dark:text-neutral-400">Loading commits...</div>
              ) : commits.length === 0 ? (
                <div className="p-10 text-center text-sm text-neutral-500 dark:text-neutral-400">
                  No commits on branch {activeRef}.
                </div>
              ) : (
                <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {commits.map((c) => (
                    <button
                      key={c.sha}
                      type="button"
                      onClick={() => void loadCommitDetail(c.sha)}
                      className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/40"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-neutral-900 dark:text-neutral-100">
                          {c.subject}
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                          <span>{c.authorName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{formatDateTime(c.date)}</span>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
                        {c.shortSha}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* BRANCHES & TAGS TAB */}
      {activeTab === 'branches' && (
        <div className="space-y-6">
          {!repo?.archived && (
            <form
              onSubmit={handleCreateBranch}
              className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-5 sm:flex-row sm:items-end dark:border-neutral-800 dark:bg-neutral-900"
            >
              <div className="flex-1">
                <label htmlFor="new-branch-name" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  New Branch Name
                </label>
                <input
                  id="new-branch-name"
                  type="text"
                  required
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
                  placeholder="feature/local-auth"
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 font-mono text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                />
              </div>
              <div className="sm:w-48">
                <label htmlFor="branch-source" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Source Ref
                </label>
                <select
                  id="branch-source"
                  value={branchSource}
                  onChange={(e) => setBranchSource(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-2.5 font-mono text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                >
                  {branches.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                disabled={!newBranchName.trim() || branches.length === 0}
                className="h-10 whitespace-nowrap shrink-0 rounded-lg bg-neutral-900 px-4 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
              >
                Create Branch
              </button>
            </form>
          )}

          <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
            <div className="border-b border-neutral-200 bg-neutral-50 px-5 py-3 text-xs font-semibold text-neutral-700 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300">
              Branches ({branches.length})
            </div>
            {branches.length === 0 ? (
              <div className="p-6 text-sm text-neutral-500 dark:text-neutral-400">No branches created yet.</div>
            ) : (
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {branches.map((b) => (
                  <div key={b.name} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-mono text-sm font-medium text-neutral-900 dark:text-neutral-100">
                        <GitBranch className="h-3.5 w-3.5 text-neutral-500" aria-hidden="true" />
                        <span>{b.name}</span>
                        {b.isDefault && (
                          <span className="font-sans text-xs font-normal text-neutral-500 dark:text-neutral-400">
                            · Default
                          </span>
                        )}
                      </div>
                      <div className="mt-1 truncate text-xs text-neutral-500 dark:text-neutral-400">
                        <span className="font-mono tabular-nums">{b.shortSha}</span> · {b.subject} ·{' '}
                        <span className="font-mono tabular-nums">{formatRelativeTime(b.date)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveRef(b.name);
                          setActiveTab('code');
                        }}
                        className="rounded-md border border-neutral-200 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                      >
                        Browse
                      </button>
                      {!b.isDefault && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteBranch(b.name)}
                          aria-label={`Delete branch ${b.name}`}
                          className="rounded-md p-1.5 text-neutral-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
            <div className="border-b border-neutral-200 bg-neutral-50 px-5 py-3 text-xs font-semibold text-neutral-700 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300">
              Tags ({tags.length})
            </div>
            {tags.length === 0 ? (
              <div className="p-6 text-sm text-neutral-500 dark:text-neutral-400">No tags pushed to this repository.</div>
            ) : (
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {tags.map((t) => (
                  <div key={t.name} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div className="flex items-center gap-2 font-mono text-sm text-neutral-900 dark:text-neutral-100">
                      <Tag className="h-3.5 w-3.5 text-neutral-500" aria-hidden="true" />
                      <span>{t.name}</span>
                      <span className="text-xs text-neutral-500 tabular-nums">· {t.shortSha}</span>
                    </div>
                    <span className="font-mono text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                      {formatRelativeTime(t.date)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SETTINGS TAB */}
      {activeTab === 'settings' && repo && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveSettings}
            className="rounded-lg border border-neutral-200 bg-white p-6 dark:border-neutral-800 dark:bg-neutral-900"
          >
            <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
              Repository Metadata & Exports
            </h2>
            <div className="mt-4 max-w-xl space-y-4">
              <div>
                <label htmlFor="edit-repo-desc" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Description
                </label>
                <input
                  id="edit-repo-desc"
                  type="text"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                />
              </div>

              <div>
                <div className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Local Filesystem Bare Path
                </div>
                <div className="mt-1.5 flex items-center justify-between rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 font-mono text-xs text-neutral-700 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300">
                  <span className="truncate">{repo.localPath}</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('localpath', `git clone ${repo.localPath}`)}
                    className="ml-2 shrink-0 text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
                  >
                    {copiedKey === 'localpath' ? 'Copied' : 'Copy clone cmd'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
                >
                  Save Description
                </button>
                {repo.commitCount > 0 && (
                  <a
                    href={`/api/repos/${encodeURIComponent(repoName)}/bundle`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 px-4 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download Full Git Bundle (.bundle)
                  </a>
                )}
              </div>
            </div>
          </form>

          <div className="rounded-lg border border-neutral-200 bg-white p-6 dark:border-neutral-800 dark:bg-neutral-900">
            <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Archive Repository
            </h3>
            <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
              Archived repositories become read-only in the web interface while remaining included in nightly backups.
            </p>
            <button
              type="button"
              onClick={handleToggleArchive}
              disabled={savingSettings}
              className="mt-4 rounded-lg border border-neutral-200 px-4 py-2 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
            >
              {repo.archived ? 'Unarchive Repository' : 'Archive Repository'}
            </button>
          </div>

          <div className="rounded-lg border border-red-200 bg-white p-6 dark:border-red-900/50 dark:bg-neutral-900">
            <h3 className="text-sm font-semibold text-red-700 dark:text-red-400">
              Delete Repository
            </h3>
            <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
              Permanently deletes the bare Git directory from local disk. Existing snapshots on your network drive remain intact.
            </p>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
              <input
                type="text"
                value={deleteConfirmName}
                onChange={(e) => setDeleteConfirmName(e.target.value)}
                placeholder={`Type "${repoName}" to confirm`}
                aria-label="Confirm repository name for deletion"
                className="h-10 max-w-xs rounded-lg border border-neutral-200 bg-white px-3 font-mono text-xs text-neutral-900 focus:border-red-600 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
              />
              <button
                type="button"
                disabled={deleteConfirmName !== repoName || savingSettings}
                onClick={handleDeleteRepo}
                className="h-10 rounded-lg bg-red-600 px-4 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-40"
              >
                Permanently Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT FILE MODAL */}
      {editorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="file-editor-title"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-neutral-200 bg-white p-6 shadow-lg dark:border-neutral-800 dark:bg-neutral-900">
            <div className="flex items-center justify-between">
              <h2 id="file-editor-title" className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                {editorIsNew ? `Create File on ${activeRef}` : `Edit ${editorFilePath}`}
              </h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="Close file editor"
                className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCommitFile} className="mt-4 flex flex-1 flex-col gap-4 overflow-y-auto">
              <div>
                <label htmlFor="editor-filepath" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  File Path
                </label>
                <input
                  id="editor-filepath"
                  type="text"
                  required
                  readOnly={!editorIsNew}
                  value={editorFilePath}
                  onChange={(e) => setEditorFilePath(e.target.value)}
                  placeholder="docs/architecture.md"
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 font-mono text-xs text-neutral-900 read-only:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100 dark:read-only:bg-neutral-900"
                />
              </div>

              <div className="flex-1">
                <label htmlFor="editor-content" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Content
                </label>
                <textarea
                  id="editor-content"
                  rows={12}
                  value={editorContent}
                  onChange={(e) => setEditorContent(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-neutral-200 bg-white p-3 font-mono text-xs leading-5 text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="editor-message" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Commit Message
                </label>
                <input
                  id="editor-message"
                  type="text"
                  required
                  value={editorMessage}
                  onChange={(e) => setEditorMessage(e.target.value)}
                  placeholder={`Add ${editorFilePath || 'file'}`}
                  className="mt-1.5 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="rounded-lg border border-neutral-200 px-4 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={committing || !editorFilePath.trim()}
                  className="rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
                >
                  {committing ? 'Committing...' : 'Commit Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
