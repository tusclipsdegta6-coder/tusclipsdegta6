/**
 * Arranca y para el robot de cosecha desde la propia mesa de revision, sin
 * depender de una terminal abierta: el proceso se lanza suelto (detached) y
 * sigue vivo aunque cierres la pagina. Si se cae, queda su ultimo aviso en el
 * registro para saber por que.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, WORK_DIR, ensureDir, readJson, writeJson } from './util.js';

const STATE_FILE = path.join(WORK_DIR, 'bot.json');
const LOG_FILE = path.join(WORK_DIR, 'bot.log');
const CLI = path.join(ROOT, 'src', 'cli.js');

function alive(pid) {
  const n = Number(pid);
  if (!Number.isFinite(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    // EPERM = existe pero es de otro usuario: sigue vivo.
    return err.code === 'EPERM';
  }
}

async function logTail(lines = 6) {
  const text = await fs.readFile(LOG_FILE, 'utf8').catch(() => '');
  if (!text) return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\x1b\[[0-9;]*m/g, '').trim())
    .filter(Boolean)
    .slice(-lines);
}

/** Estado del robot: si el proceso sigue vivo, desde cuando y que dijo al final. */
export async function botStatus() {
  const state = (await readJson(STATE_FILE)) || {};
  const running = alive(state.pid);
  const tail = await logTail(running ? 3 : 6);
  return {
    running,
    pid: running ? Number(state.pid) : null,
    startedAt: state.startedAt || null,
    stoppedAt: running ? null : state.stoppedAt || null,
    intervalMinutes: Number(state.intervalMinutes) || 30,
    log: LOG_FILE,
    last: tail.at(-1) || null,
    tail,
  };
}

export async function startBot({ intervalMinutes = 30 } = {}) {
  const status = await botStatus();
  if (status.running) return { ...status, already: true };

  await ensureDir(WORK_DIR);
  const fd = await fs.open(LOG_FILE, 'a');
  const stamp = new Date().toISOString();
  await fd.write(`\n=== Robot iniciado ${stamp} (cada ${intervalMinutes} min) ===\n`);

  const child = spawn(
    process.execPath,
    [CLI, 'worker', '--interval', String(intervalMinutes)],
    {
      cwd: ROOT,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', fd.fd, fd.fd],
    },
  );
  child.unref();
  await fd.close();

  await writeJson(STATE_FILE, {
    pid: child.pid,
    startedAt: stamp,
    intervalMinutes,
  });

  return { ...(await botStatus()), started: true };
}

export async function stopBot() {
  const state = (await readJson(STATE_FILE)) || {};
  const pid = Number(state.pid);
  if (!alive(pid)) {
    await writeJson(STATE_FILE, { ...state, pid: null, stoppedAt: new Date().toISOString() });
    return { ...(await botStatus()), stopped: false };
  }

  // Se para el arbol entero: el robot puede tener un ffmpeg o yt-dlp colgando.
  if (process.platform === 'win32') {
    await new Promise((resolve) => {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('exit', resolve);
      killer.on('error', resolve);
    });
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {}
    }
  }

  for (let i = 0; i < 20 && alive(pid); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  await writeJson(STATE_FILE, { ...state, pid: null, stoppedAt: new Date().toISOString() });
  return { ...(await botStatus()), stopped: true };
}
