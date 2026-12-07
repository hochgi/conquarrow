#!/usr/bin/env node
/**
 * Orchestrator + watchdog for the bot-hang repro hunt. See stress-bot-hang-child.ts.
 *
 *   OUT=/dir WORKERS=7 BUDGET_MIN=150 node scripts/stress-bot-hang.mjs
 *
 * Roots: MAIN_ROOT (default: this checkout) and OLD_ROOT (a checkout of the
 * 2026-11-06 build, a5acaea, optional; needs its own node_modules and a copy
 * of the child script). Watchdog: a turn running > FLAG_S (60) is flagged with
 * the moves so far (state reproducer); > KILL_S (600) kills the child.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const MAIN_ROOT = resolve(process.env.MAIN_ROOT ?? join(here, '..'));
const OLD_ROOT = process.env.OLD_ROOT ? resolve(process.env.OLD_ROOT) : undefined;
const OUT = resolve(process.env.OUT ?? '/workspace/conquarrow-notes/analysis/stress-hang');
const WORKERS = Number(process.env.WORKERS ?? 7);
const BUDGET_MS = Number(process.env.BUDGET_MIN ?? 150) * 60_000;
const NOLAUNCH_MS = BUDGET_MS - Number(process.env.TAIL_MIN ?? 25) * 60_000;
const FLAG_S = Number(process.env.FLAG_S ?? 60);
const KILL_S = Number(process.env.KILL_S ?? 600);
const GAME_WALL_MS = Number(process.env.GAME_WALL_MIN ?? 20) * 60_000;
const LOGS = (process.env.LOGS ?? '').split(',').filter(Boolean);

for (const d of ['jobs', 'moves', 'flags']) mkdirSync(join(OUT, d), { recursive: true });
const vnode = (root) => {
  const base = join(root, 'node_modules/.pnpm');
  const d = readdirSync(base).find((x) => x.startsWith('vite-node@'));
  return join(base, d, 'node_modules/vite-node/vite-node.mjs');
};

// ---- job list ----------------------------------------------------------
const jobs = [];
for (const [i, log] of LOGS.entries()) {
  const name = log.split('/').slice(-2).join('_').replace(/\.json$/, '');
  jobs.push({ id: `replay-main-${name}`, arm: 'main', mode: 'replay', log });
  if (OLD_ROOT) jobs.push({ id: `replay-nov6-${name}`, arm: 'nov6', mode: 'replay', log });
}
const seedNext = {};
const pattern = [
  ['main', 6], ['main', 6], ['main', 3], ['main', 4], ['main', 5], ['main', 2],
  ['nov6', 6], ['main', 6], ['nov6', 3], ['main', 3], ['main', 6], ['nov6', 5],
];
const gameJob = (n) => {
  const [arm, players] = pattern[n % pattern.length];
  if (arm === 'nov6' && !OLD_ROOT) return gameJob(n + 1);
  const k = `${arm}-${players}`;
  seedNext[k] = (seedNext[k] ?? 0) + 1;
  const seed = seedNext[k] + (arm === 'nov6' ? 1000 : 0);
  return { id: `game-${arm}-p${players}-s${seed}`, arm, mode: 'game', players, seed };
};

// ---- run ---------------------------------------------------------------
const t0 = Date.now();
const stats = { launched: 0, finished: 0, flagged: 0, killed: 0, turns: 0 };
const running = new Map();
let gameN = 0;
let jobIdx = 0;
const nextJob = () => {
  if (Date.now() - t0 > NOLAUNCH_MS) return undefined;
  if (jobIdx < jobs.length) return jobs[jobIdx++];
  return gameJob(gameN++);
};
const note = (msg) => appendFileSync(join(OUT, 'orchestrator.log'), `${new Date().toISOString()} ${msg}\n`);

const launch = (job) =>
  new Promise((done) => {
    const root = job.arm === 'nov6' ? OLD_ROOT : MAIN_ROOT;
    const movesFile = join(OUT, 'moves', `${job.id}.jsonl`);
    const outFile = join(OUT, 'jobs', `${job.id}.jsonl`);
    writeFileSync(outFile, '');
    const env = {
      ...process.env, MODE: job.mode, PLAYERS: String(job.players ?? ''), SEED: String(job.seed ?? ''),
      LOG: job.log ?? '', MOVES_FILE: movesFile, WALL_MS: String(GAME_WALL_MS), TURNS: '1200',
    };
    const child = spawn('node', [vnode(root), 'scripts/stress-bot-hang-child.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const st = { job, turnStart: undefined, turn: -1, seat: '', flagged: false, last: Date.now() };
    running.set(child.pid, st);
    stats.launched += 1;
    note(`start ${job.id} pid=${child.pid}`);
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        appendFileSync(outFile, `${line}\n`);
        try {
          const o = JSON.parse(line);
          if (o.k === 'S') { st.turnStart = Date.now(); st.turn = o.turn; st.seat = o.seat; st.flagged = false; }
          else if (o.k === 'T') { st.turnStart = undefined; stats.turns += 1; }
        } catch { /* ignore */ }
      }
    });
    child.stderr.on('data', (d) => appendFileSync(join(OUT, 'jobs', `${job.id}.err`), d));
    child.on('exit', (code, sig) => { running.delete(child.pid); stats.finished += 1; note(`exit ${job.id} code=${code} sig=${sig}`); done(); });
    st.child = child;
  });

setInterval(() => {
  const now = Date.now();
  for (const st of running.values()) {
    if (st.turnStart === undefined) continue;
    const s = (now - st.turnStart) / 1000;
    const base = { job: st.job, turn: st.turn, seat: st.seat, secsSoFar: Math.round(s) };
    if (s > FLAG_S && !st.flagged) {
      st.flagged = true; stats.flagged += 1;
      const mv = join(OUT, 'moves', `${st.job.id}.jsonl`);
      const keep = join(OUT, 'flags', `${st.job.id}-turn${st.turn}.moves.jsonl`);
      if (existsSync(mv)) copyFileSync(mv, keep);
      writeFileSync(join(OUT, 'flags', `${st.job.id}-turn${st.turn}.json`), JSON.stringify({ ...base, kind: 'slow-flag', at: new Date().toISOString(), movesCopy: keep }, null, 1));
      note(`FLAG ${st.job.id} turn ${st.turn} seat ${st.seat} running ${Math.round(s)}s`);
    }
    if (s > KILL_S) {
      stats.killed += 1;
      writeFileSync(join(OUT, 'flags', `${st.job.id}-turn${st.turn}.KILLED.json`), JSON.stringify({ ...base, kind: 'watchdog-kill', at: new Date().toISOString() }, null, 1));
      note(`KILL ${st.job.id} turn ${st.turn} after ${Math.round(s)}s`);
      st.child.kill('SIGKILL'); st.turnStart = undefined;
    }
  }
  if (Date.now() - t0 > BUDGET_MS) { // hard end: kill stragglers (recorded as budget kills, not hangs)
    for (const st of running.values()) { note(`BUDGET-KILL ${st.job.id} turn ${st.turn}`); st.child.kill('SIGKILL'); }
  }
}, 2000);
setInterval(() => writeFileSync(join(OUT, 'status.json'), JSON.stringify({ ...stats, running: [...running.values()].map((x) => ({ id: x.job.id, turn: x.turn })), elapsedMin: Math.round((Date.now() - t0) / 60000) }, null, 1)), 10000);

const worker = async () => {
  for (;;) {
    const j = nextJob();
    if (!j) return;
    await launch(j);
  }
};
await Promise.all(Array.from({ length: WORKERS }, worker));
note(`ALL DONE ${JSON.stringify(stats)}`);
writeFileSync(join(OUT, 'status.json'), JSON.stringify({ ...stats, done: true, elapsedMin: Math.round((Date.now() - t0) / 60000) }, null, 1));
process.exit(0);
