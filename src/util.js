import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WORK_DIR = path.join(ROOT, 'work');
export const OUT_DIR = path.join(ROOT, 'output');
export const CACHE_DIR = path.join(ROOT, '.cache');
export const CONFIG_PATH = path.join(ROOT, 'config', 'streamers.json');

const tty = process.stdout.isTTY;
const paint = (code) => (s) => (tty ? `\u001b[${code}m${s}\u001b[0m` : String(s));

export const color = {
  dim: paint('2'),
  bold: paint('1'),
  red: paint('31'),
  green: paint('32'),
  yellow: paint('33'),
  blue: paint('36'),
  magenta: paint('35'),
};

export const log = (...args) => console.log(...args);
export const info = (msg) => console.log(`${color.blue('›')} ${msg}`);
export const ok = (msg) => console.log(`${color.green('✓')} ${msg}`);
export const warn = (msg) => console.log(`${color.yellow('!')} ${msg}`);
export const fail = (msg) => console.error(`${color.red('✗')} ${msg}`);

export function header(title) {
  console.log(`\n${color.bold(title)}`);
  console.log(color.dim('─'.repeat(Math.min(64, title.length + 8))));
}

export async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export async function writeJson(file, data) {
  await ensureDir(path.dirname(file));
  await fs.writeFile(file, JSON.stringify(data, null, 2), 'utf8');
}

export function slugify(text, max = 60) {
  const base = String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (base || 'clip').slice(0, max).replace(/-+$/g, '');
}

export function fmtTime(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${m}:${String(sec).padStart(2, '0')}`;
}

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/**
 * Ejecuta un binario y devuelve stdout/stderr completos.
 * Lanza un error legible (con la cola del stderr) si el codigo de salida no es 0.
 */
export function run(cmd, args, { cwd, env, onStderr, timeoutMs = 0 } = {}) {
  if (process.env.CLIPS_DEBUG) {
    const printable = args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ');
    console.error(`[debug] ${path.basename(cmd)} ${printable}${cwd ? `  (cwd: ${cwd})` : ''}`);
  }
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, ...env },
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let killed = null;

    if (timeoutMs > 0) {
      killed = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    }

    child.stdout.on('data', (buf) => {
      stdout += buf.toString();
    });
    child.stderr.on('data', (buf) => {
      const text = buf.toString();
      stderr += text;
      if (stderr.length > 400_000) stderr = stderr.slice(-200_000);
      if (onStderr) onStderr(text);
    });
    child.on('error', (err) => {
      if (killed) clearTimeout(killed);
      reject(new Error(`No se pudo ejecutar "${cmd}": ${err.message}`));
    });
    child.on('close', (code) => {
      if (killed) clearTimeout(killed);
      if (code === 0) return resolve({ stdout, stderr });
      const tail = stderr.trim().split(/\r?\n/).slice(-12).join('\n');
      reject(new Error(`${path.basename(cmd)} salio con codigo ${code}\n${tail}`));
    });
  });
}

/** Carga .env sin dependencias externas (no sobreescribe variables ya definidas). */
export async function loadEnv() {
  let raw;
  try {
    raw = await fs.readFile(path.join(ROOT, '.env'), 'utf8');
  } catch {
    return;
  }
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const value = match[2].trim().replace(/^["']|["']$/g, '');
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  }
}

/** Escribe o reemplaza una clave en el .env (lo crea si no existe). */
export async function setEnvValue(key, value) {
  const file = path.join(ROOT, '.env');
  let raw = '';
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch {
    /* archivo nuevo */
  }

  const line = `${key}=${value}`;
  const re = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=.*$`, 'm');
  const next = re.test(raw)
    ? raw.replace(re, line)
    : `${raw.replace(/\s*$/, '')}${raw ? '\n' : ''}${line}\n`;

  await fs.writeFile(file, next.endsWith('\n') ? next : `${next}\n`, 'utf8');
  process.env[key] = value;
  return file;
}

/** Ventana de tiempo para peticiones HTTP. */
export async function fetchJson(url, options = {}, timeoutMs = 120_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} en ${url}\n${text.slice(0, 600)}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Respuesta no JSON de ${url}\n${text.slice(0, 600)}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
