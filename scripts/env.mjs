// Reads .env (if present) without overriding variables already set in the shell.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

export const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const file = path.join(root, '.env');
if (fs.existsSync(file)) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
export const env = (k, d = '') => (process.env[k] ?? '') || d;
export const TRUEFORGE_URL = env('TRUEFORGE_URL', 'http://127.0.0.1:8790').replace(/\/+$/, '');
export const CUREFUND_URL = `http://127.0.0.1:${env('CUREFUND_PORT', '8794')}`;

/** The secret Curefund's /mcp requires (same file the server uses: data/mcp-token, git-ignored). */
export function curefundToken() {
  if (process.env.CUREFUND_MCP_TOKEN) return process.env.CUREFUND_MCP_TOKEN;
  const f = path.join(root, 'data', 'mcp-token');
  try { const t = fs.readFileSync(f, 'utf8').trim(); if (t.length >= 32) return t; } catch { /* first run */ }
  const t = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, t + '\n', { mode: 0o600 });
  return t;
}
