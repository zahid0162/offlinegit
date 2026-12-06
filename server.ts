import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express, { type Request, type Response } from 'express';
import {
  REPOS_DIR,
  commitFileToRepo,
  createBranch,
  createRepository,
  deleteBranch,
  deleteRepository,
  ensureInitialized,
  exportArchiveBuffer,
  exportBundleFile,
  getBlob,
  getCommitDetail,
  getRepositorySummary,
  getTree,
  listCommits,
  listRefs,
  listRepositories,
  resolveRepoPath,
  updateRepositoryMeta,
} from './server/gitService.ts';
import {
  deleteSnapshot,
  getBackupConfig,
  getBackupHistory,
  getStorageOverview,
  restoreRepoFromSnapshot,
  runSnapshot,
  startNightlyScheduler,
  testTargetDrivePath,
  updateBackupConfig,
  verifySnapshot,
} from './server/backupService.ts';

const PORT = Number(process.env.PORT) || 3000;
const GIT_HTTP_BACKEND = '/usr/lib/git-core/git-http-backend';

async function startServer() {
  await ensureInitialized();
  startNightlyScheduler();

  const app = express();

  // 1. Git Smart HTTP Backend (/git/<repo>.git/...) mounted BEFORE express.json()
  app.use('/git', (req: Request, res: Response) => {
    const rawUrl = req.url || '/';
    const qIndex = rawUrl.indexOf('?');
    const reqPath = qIndex === -1 ? rawUrl : rawUrl.slice(0, qIndex);
    const queryString = qIndex === -1 ? '' : rawUrl.slice(qIndex + 1);

    const match = reqPath.match(/^\/([^/]+?)(\/.*)$/);
    if (!match) {
      res.status(404).send('Repository not found');
      return;
    }

    const rawRepoSegment = match[1];
    const subPath = match[2];

    let repoName: string;
    let repoPath: string;
    try {
      const resolved = resolveRepoPath(rawRepoSegment);
      repoName = resolved.name;
      repoPath = resolved.repoPath;
    } catch {
      res.status(400).send('Invalid repository name');
      return;
    }

    if (!fsSync.existsSync(repoPath)) {
      res.status(404).send('Repository not found');
      return;
    }

    if (!fsSync.existsSync(GIT_HTTP_BACKEND)) {
      res.status(501).send('git-http-backend not available on host');
      return;
    }

    const pathInfo = `/${repoName}.git${subPath}`;
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_PROJECT_ROOT: REPOS_DIR,
      GIT_HTTP_EXPORT_ALL: '1',
      PATH_INFO: pathInfo,
      REMOTE_USER: 'local-org',
      REQUEST_METHOD: req.method,
      QUERY_STRING: queryString,
      CONTENT_TYPE: req.headers['content-type'] || '',
      CONTENT_LENGTH:
        req.headers['content-encoding'] === 'gzip'
          ? ''
          : req.headers['content-length'] || '',
    };

    const child = spawn(GIT_HTTP_BACKEND, [], { env });

    if (req.headers['content-encoding'] === 'gzip') {
      const gunzip = zlib.createGunzip();
      req.pipe(gunzip).pipe(child.stdin);
      gunzip.on('error', () => child.kill());
    } else {
      req.pipe(child.stdin);
    }

    child.stdin.on('error', () => {
      // ignore EPIPE if backend closes early
    });

    let headerParsed = false;
    let headerBuffer = Buffer.alloc(0);

    child.stdout.on('data', (chunk: Buffer) => {
      if (headerParsed) {
        res.write(chunk);
        return;
      }

      headerBuffer = Buffer.concat([headerBuffer, chunk]);
      const crlfIdx = headerBuffer.indexOf('\r\n\r\n');
      const lfIdx = headerBuffer.indexOf('\n\n');
      let sepIdx = -1;
      let sepLen = 0;

      if (crlfIdx !== -1 && (lfIdx === -1 || crlfIdx < lfIdx)) {
        sepIdx = crlfIdx;
        sepLen = 4;
      } else if (lfIdx !== -1) {
        sepIdx = lfIdx;
        sepLen = 2;
      }

      if (sepIdx === -1) return;

      headerParsed = true;
      const headerText = headerBuffer.subarray(0, sepIdx).toString('utf8');
      const bodyStart = headerBuffer.subarray(sepIdx + sepLen);

      let statusCode = 200;
      const lines = headerText.split(/\r?\n/);
      for (const line of lines) {
        const colonIdx = line.indexOf(':');
        if (colonIdx === -1) continue;
        const key = line.slice(0, colonIdx).trim();
        const val = line.slice(colonIdx + 1).trim();
        if (key.toLowerCase() === 'status') {
          const parsedStatus = Number.parseInt(val.split(' ')[0], 10);
          if (!Number.isNaN(parsedStatus)) statusCode = parsedStatus;
        } else {
          res.setHeader(key, val);
        }
      }

      res.status(statusCode);
      if (bodyStart.length > 0) {
        res.write(bodyStart);
      }
    });

    child.stdout.on('end', () => {
      if (!headerParsed && !res.headersSent) {
        res.status(500).send('Empty response from git backend');
        return;
      }
      res.end();
    });

    child.on('error', () => {
      if (!res.headersSent) {
        res.status(500).send('Failed to invoke git-http-backend');
      }
    });
  });

  // 2. JSON API routes
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/repos', async (_req: Request, res: Response) => {
    try {
      const repos = await listRepositories();
      res.json({ repos });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list repositories' });
    }
  });

  app.post('/api/repos', async (req: Request, res: Response) => {
    try {
      const { name, description, initReadme, defaultBranch } = req.body || {};
      const repo = await createRepository({
        name,
        description,
        initReadme: Boolean(initReadme),
        defaultBranch,
      });
      res.status(201).json({ repo });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create repository' });
    }
  });

  app.get('/api/repos/:name', async (req: Request, res: Response) => {
    try {
      const repo = await getRepositorySummary(String(req.params.name));
      res.json({ repo });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Repository not found' });
    }
  });

  app.patch('/api/repos/:name', async (req: Request, res: Response) => {
    try {
      const { description, archived } = req.body || {};
      const repo = await updateRepositoryMeta(String(req.params.name), { description, archived });
      res.json({ repo });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update repository' });
    }
  });

  app.delete('/api/repos/:name', async (req: Request, res: Response) => {
    try {
      await deleteRepository(String(req.params.name));
      res.json({ deleted: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete repository' });
    }
  });

  app.get('/api/repos/:name/refs', async (req: Request, res: Response) => {
    try {
      const data = await listRefs(String(req.params.name));
      res.json(data);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to list refs' });
    }
  });

  app.post('/api/repos/:name/branches', async (req: Request, res: Response) => {
    try {
      const { newBranch, fromRef } = req.body || {};
      await createBranch(String(req.params.name), newBranch, fromRef);
      res.status(201).json({ created: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create branch' });
    }
  });

  app.delete('/api/repos/:name/branches', async (req: Request, res: Response) => {
    try {
      const branch = (req.body && req.body.branch) || req.query.branch;
      await deleteBranch(String(req.params.name), String(branch || ''));
      res.json({ deleted: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete branch' });
    }
  });

  app.get('/api/repos/:name/tree', async (req: Request, res: Response) => {
    try {
      const ref = String(req.query.ref || 'main');
      const subpath = req.query.path ? String(req.query.path) : '';
      const tree = await getTree(String(req.params.name), ref, subpath);
      res.json(tree);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load tree' });
    }
  });

  app.get('/api/repos/:name/blob', async (req: Request, res: Response) => {
    try {
      const ref = String(req.query.ref || 'main');
      const filePath = String(req.query.path || '');
      const blob = await getBlob(String(req.params.name), ref, filePath);
      res.json({ blob });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load file' });
    }
  });

  app.post('/api/repos/:name/file', async (req: Request, res: Response) => {
    try {
      const { branch, filePath, content, commitMessage, authorName, authorEmail } = req.body || {};
      if (typeof content !== 'string') {
        res.status(400).json({ error: 'File content must be a string' });
        return;
      }
      await commitFileToRepo({
        repoName: String(req.params.name),
        branch: String(branch || 'main'),
        filePath: String(filePath || ''),
        content,
        commitMessage: String(commitMessage || ''),
        authorName: typeof authorName === 'string' ? authorName : undefined,
        authorEmail: typeof authorEmail === 'string' ? authorEmail : undefined,
      });
      res.status(201).json({ committed: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to commit file' });
    }
  });

  app.get('/api/repos/:name/commits', async (req: Request, res: Response) => {
    try {
      const ref = String(req.query.ref || 'main');
      const limit = Number(req.query.limit || 50);
      const commits = await listCommits(String(req.params.name), ref, limit);
      res.json({ commits });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load commits' });
    }
  });

  app.get('/api/repos/:name/commits/:sha', async (req: Request, res: Response) => {
    try {
      const detail = await getCommitDetail(String(req.params.name), String(req.params.sha));
      res.json({ commit: detail });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load commit diff' });
    }
  });

  app.get('/api/repos/:name/archive', async (req: Request, res: Response) => {
    try {
      const name = String(req.params.name);
      const ref = String(req.query.ref || 'main');
      const buf = await exportArchiveBuffer(name, ref);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', `attachment; filename="${name}-${ref}.tar.gz"`);
      res.send(buf);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to export archive' });
    }
  });

  app.get('/api/repos/:name/bundle', async (req: Request, res: Response) => {
    try {
      const { tmpDir, bundlePath, fileName } = await exportBundleFile(String(req.params.name));
      try {
        const buf = await fs.readFile(bundlePath);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.send(buf);
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to export git bundle' });
    }
  });

  // 3. Backups & Nightly Snapshot Endpoints
  app.get('/api/backups/config', async (_req: Request, res: Response) => {
    try {
      const config = await getBackupConfig();
      res.json({ config });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read backup config' });
    }
  });

  app.put('/api/backups/config', async (req: Request, res: Response) => {
    try {
      const config = await updateBackupConfig(req.body || {});
      res.json({ config });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update backup config' });
    }
  });

  app.post('/api/backups/test-path', async (req: Request, res: Response) => {
    try {
      const { targetDrivePath } = req.body || {};
      const result = await testTargetDrivePath(String(targetDrivePath || ''));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid path' });
    }
  });

  app.get('/api/backups/history', async (_req: Request, res: Response) => {
    try {
      const history = await getBackupHistory();
      res.json({ history });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read backup history' });
    }
  });

  app.post('/api/backups/run', async (_req: Request, res: Response) => {
    try {
      const run = await runSnapshot('manual');
      res.status(201).json({ run });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to run snapshot' });
    }
  });

  app.post('/api/backups/:id/verify', async (req: Request, res: Response) => {
    try {
      const result = await verifySnapshot(String(req.params.id));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to verify snapshot' });
    }
  });

  app.post('/api/backups/:id/restore', async (req: Request, res: Response) => {
    try {
      const { sourceRepoName, targetRepoName } = req.body || {};
      const result = await restoreRepoFromSnapshot(
        String(req.params.id),
        String(sourceRepoName || ''),
        String(targetRepoName || '')
      );
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to restore repository' });
    }
  });

  app.delete('/api/backups/:id', async (req: Request, res: Response) => {
    try {
      await deleteSnapshot(String(req.params.id));
      res.json({ deleted: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete snapshot' });
    }
  });

  app.get('/api/storage', async (req: Request, res: Response) => {
    try {
      const host = req.headers.host || `localhost:${PORT}`;
      const overview = await getStorageOverview(host);
      res.json({ overview });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read storage info' });
    }
  });

  // 4. Vite middleware (dev) or static dist serving (prod)
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`offlinegit running locally at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start offlinegit server:', err);
  process.exit(1);
});
