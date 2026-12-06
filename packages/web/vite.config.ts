import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { byokDevProxy } from './vite.byok-proxy';

const webRoot = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(webRoot, '../..');
const docsDir = resolve(repoRoot, 'docs');

/** `git rev-parse --short=12 HEAD` at config load, or `"dev"` when that fails. */
const gitBuild = (): string => {
  try {
    const sha = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim();
    return sha.length > 0 ? sha : 'dev';
  } catch {
    return 'dev';
  }
};

/**
 * GitHub Pages serves this package at `/conquarrow/` under
 * `games.hochgi.com` (same pattern as `ninja_grip`). Use `--mode pages` for that
 * deploy; local `vite` / default `vite build` keep `/`.
 *
 * BYOK: Pages calls the host directly when Proxy URL is empty (ADR 0003).
 * `pnpm dev` still mounts `/__byok` for hosts that refuse browser CORS.
 */
export default defineConfig(({ mode }) => ({
  base: mode === 'pages' ? '/conquarrow/' : '/',
  define: {
    __CONQUARROW_BUILD__: JSON.stringify(gitBuild()),
  },
  plugins: [react(), byokDevProxy()],
  root: '.',
  server: {
    port: 5173,
    fs: { allow: [repoRoot, docsDir] },
  },
  resolve: {
    // Workspace packages export .ts sources; Vite handles them directly.
    alias: { docs: docsDir },
    dedupe: ['react', 'react-dom'],
  },
}));
