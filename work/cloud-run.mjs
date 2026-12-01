// Pasada de la agencia en la nube (GitHub Actions).
//
// Que hace, en orden:
//   1. Cuenta cuántas piezas se han subido al canal en las últimas 24 h (API).
//      Si ya hay una, se va: la nube sube como mucho UNA al día para no repetir
//      el mismo clip (cada pasada empieza con el disco vacío).
//   2. Mira la hora de Madrid. Fuera de franja espera hasta que abra (máx. 70 min).
//   3. Llama al reloj ya probado (`clips reloj --once`) cada 3 minutos hasta que
//      sube una pieza o se acaba el tiempo.
//
// Uso: node work/cloud-run.mjs [--dry-run] [--guard-only]
import { spawn } from 'node:child_process';
import { ROOT, loadEnv } from '../src/util.js';
import { getAccessToken } from '../src/youtube.js';

await loadEnv();
const dryRun = process.argv.includes('--dry-run');
const TOKEN = await getAccessToken();
const API = 'https://www.googleapis.com/youtube/v3';
const h = { authorization: `Bearer ${TOKEN}` };

const MADRID = 'Europe/Madrid';
const WINDOWS = [
  [18 * 60, 19 * 60],
  [21 * 60 + 30, 22 * 60 + 30],
];

function madridMinutes(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: MADRID,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return (
    Number(parts.find((p) => p.type === 'hour')?.value ?? 0) * 60 +
    Number(parts.find((p) => p.type === 'minute')?.value ?? 0)
  );
}
const clock = () => {
  const t = madridMinutes();
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
const insideWindow = (t = madridMinutes()) => WINDOWS.some(([a, b]) => t >= a && t < b);

/** Subidas de las últimas 24 h, leídas del propio canal (no del disco). */
async function uploadsLastDay() {
  const ch = await (await fetch(`${API}/channels?part=contentDetails&mine=true`, { headers: h })).json();
  const uploads = ch.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) throw new Error('no encuentro la lista de subidas del canal');
  const list = await (
    await fetch(`${API}/playlistItems?part=snippet,contentDetails&maxResults=20&playlistId=${uploads}`, {
      headers: h,
    })
  ).json();
  const since = Date.now() - 24 * 3600 * 1000;
  const fresh = (list.items || []).filter(
    (i) => new Date(i.contentDetails?.videoPublishedAt || i.snippet?.publishedAt || 0) > new Date(since),
  );
  return { count: fresh.length, titles: fresh.map((i) => i.snippet?.title || '') };
}

async function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Milisegundos hasta el comienzo de la próxima franja (0 si ya estamos dentro). */
function msUntilWindow() {
  const now = new Date();
  const t = madridMinutes(now);
  if (insideWindow(t)) return 0;
  for (const [a] of WINDOWS) {
    if (t < a) return (a - t) * 60 * 1000;
  }
  return (24 * 60 - t + WINDOWS[0][0]) * 60 * 1000;
}

const before = await uploadsLastDay();
console.log(`Subidas en 24 h: ${before.count} · ahora son las ${clock()} (Madrid)`);
if (before.count >= 1) {
  console.log('Ya hay una pieza en las últimas 24 h: la nube no sube otra (evita repetir el mismo clip). Fin.');
  process.exit(0);
}

const waitMs = msUntilWindow();
if (waitMs > 70 * 60 * 1000) {
  console.log(`La próxima franja queda a ${Math.round(waitMs / 60000)} min, demasiado lejos para esperar. Fin.`);
  process.exit(0);
}
if (waitMs > 0) {
  console.log(`Fuera de franja (${clock()}). Espero ${Math.round(waitMs / 60000)} min a que abra.`);
  if (!dryRun) await wait(waitMs + 30 * 1000);
}

if (process.argv.includes('--guard-only')) {
  console.log('Solo comprobación (--guard-only): hasta aquí se ha leído el canal y la hora. Fin.');
  process.exit(0);
}

const deadline = Date.now() + 65 * 60 * 1000;
let intento = 0;
while (Date.now() < deadline) {
  intento++;
  console.log(`\n── pasada ${intento} (${clock()}) ──`);
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['src/cli.js', 'reloj', '--once'], {
      cwd: ROOT,
      stdio: 'inherit',
      env: process.env,
    });
    child.on('exit', resolve);
    child.on('error', () => resolve(1));
  });
  const after = await uploadsLastDay();
  if (after.count > before.count) {
    console.log(`\n✓ Pieza subida. En las últimas 24 h hay ${after.count}. Nada más por aquí.`);
    process.exit(0);
  }
  if (!insideWindow()) {
    console.log('Se acabó la franja sin subir. Fin.');
    process.exit(0);
  }
  if (Date.now() + 3 * 60 * 1000 >= deadline) break;
  await wait(3 * 60 * 1000);
}

console.log('\nTiempo agotado sin pieza (la cola no tenía nada que llegue al listón). Fin.');
process.exit(1);
