import React, { useCallback, useEffect, useState } from 'react';
import {
  FolderGit2,
  GitBranch,
  HardDriveDownload,
  Menu,
  Moon,
  Plus,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { BackupConfig, RepositorySummary } from './types.ts';
import { RepositoriesView } from './components/RepositoriesView.tsx';
import { RepoDetailView } from './components/RepoDetailView.tsx';
import { BackupsView } from './components/BackupsView.tsx';
import { SettingsView } from './components/SettingsView.tsx';

type NavSection = 'repositories' | 'backups' | 'settings';

export default function App() {
  const [section, setSection] = useState<NavSection>('repositories');
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);

  const [repos, setRepos] = useState<RepositorySummary[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [reposError, setReposError] = useState<string | null>(null);

  const [backupConfig, setBackupConfig] = useState<BackupConfig | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  const loadRepos = useCallback(async () => {
    setLoadingRepos(true);
    setReposError(null);
    try {
      const res = await fetch('/api/repos');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load repositories');
      setRepos(data.repos || []);
    } catch (err) {
      setReposError(err instanceof Error ? err.message : 'Failed to load repositories');
    } finally {
      setLoadingRepos(false);
    }
  }, []);

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/backups/config');
      const data = await res.json();
      if (res.ok && data.config) {
        setBackupConfig(data.config);
      }
    } catch {
      // ignore initial config error
    }
  }, []);

  useEffect(() => {
    void loadRepos();
    void loadConfig();
  }, [loadRepos, loadConfig]);

  const navigateTo = (target: NavSection) => {
    setSection(target);
    if (target !== 'repositories') {
      setSelectedRepo(null);
    }
    setMobileMenuOpen(false);
  };

  const handleOpenNewRepo = () => {
    setSection('repositories');
    setSelectedRepo(null);
    setCreateModalOpen(true);
  };

  const renderBreadcrumb = () => {
    if (section === 'repositories' && selectedRepo) {
      return (
        <div className="flex items-center gap-2 text-sm">
          <button
            type="button"
            onClick={() => setSelectedRepo(null)}
            className="text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
          >
            Repositories
          </button>
          <span className="text-neutral-400" aria-hidden="true">/</span>
          <span className="font-semibold text-neutral-900 dark:text-neutral-100">{selectedRepo}</span>
        </div>
      );
    }
    if (section === 'backups') {
      return <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Nightly Backups</span>;
    }
    if (section === 'settings') {
      return <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Organization Settings</span>;
    }
    return <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Repositories</span>;
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between">
      <div>
        <div className="flex h-14 items-center justify-between border-b border-neutral-200 px-5 dark:border-neutral-800">
          <button
            type="button"
            onClick={() => {
              setSection('repositories');
              setSelectedRepo(null);
              setMobileMenuOpen(false);
            }}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900">
              <GitBranch className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-base font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
              offlinegit
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation"
            className="rounded-md p-1 text-neutral-500 hover:bg-neutral-100 lg:hidden dark:hover:bg-neutral-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="space-y-1 p-3" aria-label="Workspace navigation">
          <button
            type="button"
            onClick={() => {
              setSection('repositories');
              setSelectedRepo(null);
              setMobileMenuOpen(false);
            }}
            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              section === 'repositories'
                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100'
            }`}
          >
            <FolderGit2 className="h-4 w-4" aria-hidden="true" />
            Repositories
          </button>

          <button
            type="button"
            onClick={() => navigateTo('backups')}
            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              section === 'backups'
                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100'
            }`}
          >
            <HardDriveDownload className="h-4 w-4" aria-hidden="true" />
            Nightly Backups
          </button>

          <button
            type="button"
            onClick={() => navigateTo('settings')}
            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              section === 'settings'
                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100'
            }`}
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
            Organization
          </button>
        </nav>
      </div>

      <div className="border-t border-neutral-200 p-4 dark:border-neutral-800">
        <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
          {backupConfig?.organizationName || 'Local Engineering'}
        </div>
        <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
          {backupConfig?.nightlyEnabled
            ? `Nightly snapshot · ${backupConfig.nightlyTime}`
            : 'Nightly snapshot paused'}
        </div>
        <div className="mt-3 flex items-center justify-between border-t border-neutral-200 pt-3 dark:border-neutral-800">
          <span className="text-xs text-neutral-500 dark:text-neutral-400">Appearance</span>
          <button
            type="button"
            onClick={() => setDarkMode((prev) => !prev)}
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {darkMode ? 'Light' : 'Dark'}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-neutral-200 bg-white lg:block dark:border-neutral-800 dark:bg-neutral-900">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-64 border-r border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-8 border-b border-neutral-200 bg-white/95 px-4 backdrop-blur-xs sm:px-8 dark:border-neutral-800 dark:bg-neutral-900/95">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-md p-1.5 text-neutral-600 hover:bg-neutral-100 lg:hidden dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="truncate">{renderBreadcrumb()}</div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleOpenNewRepo}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg bg-neutral-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Repository
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-8">
          {section === 'repositories' && !selectedRepo && (
            <RepositoriesView
              repos={repos}
              loading={loadingRepos}
              error={reposError}
              onSelectRepo={(name) => setSelectedRepo(name)}
              onRefresh={loadRepos}
              createModalOpen={createModalOpen}
              onCloseCreateModal={() => setCreateModalOpen(false)}
              onOpenCreateModal={() => setCreateModalOpen(true)}
            />
          )}

          {section === 'repositories' && selectedRepo && (
            <RepoDetailView
              repoName={selectedRepo}
              onBack={() => setSelectedRepo(null)}
              onRepoDeleted={async () => {
                setSelectedRepo(null);
                await loadRepos();
              }}
              onRepoUpdated={loadRepos}
            />
          )}

          {section === 'backups' && (
            <BackupsView
              onRepoRestored={async () => {
                await loadRepos();
              }}
              onConfigUpdated={(cfg) => setBackupConfig(cfg)}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              config={backupConfig}
              onConfigUpdated={(cfg) => setBackupConfig(cfg)}
            />
          )}
        </main>
      </div>
    </div>
  );
}
