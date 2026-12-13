// Gives the gateway a public https address so phones can use the camera and microphone.
// Needs cloudflared (free, no account): https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
//   npm run tunnel        (keep it running next to "npm start")
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { root, env } from './env.mjs';

const port = env('GATEWAY_PORT', '8800');
const file = path.join(root, 'data', 'public-url');
fs.mkdirSync(path.dirname(file), { recursive: true });
const c = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
c.on('error', () => { console.error('cloudflared is not installed. Install it (see the link at the top of scripts/tunnel.mjs), or set PUBLIC_URL in .env to another https address that forwards to port ' + port + '.'); process.exit(1); });
let shown = false; const tail = [];
const scan = d => {
  for (const l of String(d).split('\n')) if (l.trim()) { tail.push(l); if (tail.length > 6) tail.shift(); }
  const m = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (m && !shown) {
    shown = true;
    fs.writeFileSync(file, m[0] + '\n');
    let key = ''; try { key = fs.readFileSync(path.join(root, 'data', 'demo-key'), 'utf8').trim(); } catch { /* start first */ }
    console.log(`\nPublic address: ${m[0]}\n  Live board (projector): ${m[0]}/live${key ? '?k=' + key : ''}\n  Phones scan the QR codes on the board. Ctrl+C closes the tunnel.\n`);
  }
};
c.stdout.on('data', scan); c.stderr.on('data', scan);
const stop = () => { try { fs.unlinkSync(file); } catch { /* gone */ } c.kill('SIGTERM'); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
c.on('exit', code => { try { fs.unlinkSync(file); } catch { /* gone */ } console.log(`cloudflared exited (${code}).${shown ? '' : `\n${tail.join('\n')}\nIf it says 429 or cannot reach trycloudflare.com: the network blocks quick tunnels. Switch to the phone hotspot and run npm run tunnel again.`}`); process.exit(code ?? 1); });
