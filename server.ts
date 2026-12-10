import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApiApp } from './src/server/app.ts';

function resolvePort(): number {
  for (let i = 0; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg === '--port' && process.argv[i + 1]) {
      const parsed = Number(process.argv[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  const envPort = Number(process.env.PORT);
  return Number.isFinite(envPort) && envPort > 0 ? envPort : 3000;
}

function resolveDistDir(): string {
  const fromFile = path.resolve(import.meta.dirname, 'dist');
  if (fs.existsSync(fromFile)) return fromFile;
  return path.resolve(process.cwd(), 'dist');
}

async function startServer() {
  const app = createApiApp();
  const port = resolvePort();
  const distDir = resolveDistDir();
  const distIndex = path.resolve(distDir, 'index.html');

  const isDevCommand =
    process.env.NODE_ENV === 'development' ||
    process.argv.some((arg) => arg === '--port' || arg.startsWith('--port=')) ||
    process.execArgv.some((arg) => arg.includes('tsx'));

  const isProd =
    process.env.NODE_ENV === 'production' || (!isDevCommand && fs.existsSync(distIndex));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (fs.existsSync(distIndex)) {
        res.sendFile(distIndex);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`PalletGrid server running on http://0.0.0.0:${port}`);
  });

  server.on('error', (err) => {
    console.error('HTTP server failed to bind:', err);
    process.exit(1);
  });
}

startServer().catch((err) => {
  console.error('Failed to start PalletGrid server:', err);
  process.exit(1);
});
