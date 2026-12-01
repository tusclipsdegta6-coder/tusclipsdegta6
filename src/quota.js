import fs from 'node:fs/promises';
import path from 'node:path';
import { OUT_DIR, color, header, info, log, warn } from './util.js';

/** Cuota diaria de videos.insert en un proyecto de Google Cloud. */
export const PROJECT_DAILY_UPLOADS = 100;

/** La cuota del proyecto resetea a medianoche del Pacifico. */
const TZ = 'America/Los_Angeles';
const DAY_MS = 24 * 60 * 60 * 1000;

const laFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function laParts(date) {
  const parts = {};
  for (const part of laFormat.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return { y: parts.year, m: parts.month, d: parts.day, h: parts.hour, mi: parts.minute };
}

/** Instante UTC de una hora de pared del Pacifico. */
function laInstant(y, m, d, h = 0, mi = 0) {
  const target = Date.UTC(y, m - 1, d, h, mi);
  let ts = target;
  for (let i = 0; i < 2; i += 1) {
    const p = laParts(new Date(ts));
    ts += target - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
  }
  return ts;
}

/** Proximo reseteo de la cuota del proyecto. */
export function nextProjectReset(now = new Date()) {
  const p = laParts(now);
  const nextDay = new Date(Date.UTC(p.y, p.m - 1, p.d) + DAY_MS);
  return new Date(
    laInstant(nextDay.getUTCFullYear(), nextDay.getUTCMonth() + 1, nextDay.getUTCDate(), 0, 0),
  );
}

async function findPostsFiles(dir, depth = 0) {
  if (depth > 4) return [];
  let entries = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const found = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await findPostsFiles(full, depth + 1)));
    else if (entry.name === 'posts.json') found.push(full);
  }
  return found;
}

/**
 * Lee todos los posts.json y separa lo ya subido de lo que esta aprobado
 * esperando turno.
 */
export async function collectUploads() {
  const uploads = [];
  let approved = 0;
  let pending = 0;

  for (const file of await findPostsFiles(OUT_DIR)) {
    let posts;
    try {
      posts = JSON.parse(await fs.readFile(file, 'utf8'));
    } catch {
      continue;
    }
    if (!Array.isArray(posts)) continue;

    const streamer = path.relative(OUT_DIR, path.dirname(file)).split(path.sep)[0];
    for (const post of posts) {
      const youtube = post?.published?.youtube;
      if (youtube?.id && youtube.at) {
        const at = new Date(youtube.at);
        if (!Number.isNaN(at.getTime())) {
          uploads.push({
            at,
            id: youtube.id,
            url: youtube.url,
            title: post.title || '(sin titulo)',
            streamer,
          });
        }
        continue;
      }
      if (post?.status === 'approved') approved += 1;
      else if (post?.status === 'pending') pending += 1;
    }
  }

  uploads.sort((a, b) => a.at - b.at);
  return { uploads, approved, pending };
}

function clock(date) {
  return new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function since(date) {
  const hours = Math.floor((Date.now() - date.getTime()) / (60 * 60 * 1000));
  if (hours < 1) return 'hace menos de 1 h';
  return `hace ${hours} h`;
}

function humanWait(ms) {
  if (ms <= 0) return 'ya';
  const totalMinutes = Math.ceil(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${minutes} min`;
  return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
}

/** Ensenya cuantas subidas quedan por delante, hoy y en la cola. */
export async function printQuota() {
  const now = new Date();
  const reset = nextProjectReset(now);
  const cycleStart = new Date(reset.getTime() - DAY_MS);
  const { uploads, approved, pending } = await collectUploads();

  const inCycle = uploads.filter((u) => u.at >= cycleStart);
  const last24 = uploads.filter((u) => now - u.at < DAY_MS);
  const oldest24 = last24[0];
  const leftProject = Math.max(0, PROJECT_DAILY_UPLOADS - inCycle.length);

  header('Cupo de subidas');

  console.log(`  Proyecto (limite ${PROJECT_DAILY_UPLOADS}/dia)`);
  info(`Usadas en este ciclo: ${color.bold(String(inCycle.length))} de ${PROJECT_DAILY_UPLOADS}`);
  info(`Quedan: ${color.bold(String(leftProject))}`);
  info(`Resetea a las ${clock(reset)} (hora peninsular), en ${humanWait(reset - now)}`);

  console.log('');
  console.log('  Canal');
  info(`Subidas en las ultimas 24 h: ${color.bold(String(last24.length))}`);
  if (oldest24) {
    const frees = new Date(oldest24.at.getTime() + DAY_MS);
    info(`La mas antigua de esa ventana salio ${since(oldest24.at)} (${clock(oldest24.at)}), libera sitio sobre las ${clock(frees)}`);
  }
  if (last24.length >= 10) {
    warn('A partir de ~10 seguidas el canal devuelve uploadLimitExceeded: eso no es la cuota de 100.');
    warn('Se arregla con Funciones avanzadas (telefono + identidad): youtube.com/verify');
  }

  console.log('');
  console.log('  Cola');
  info(`Aprobados esperando subir: ${color.bold(String(approved))}`);
  info(`Pendientes de revisar: ${pending}`);
  if (approved > 0 && leftProject > 0) {
    const perDay = Math.min(leftProject, 10);
    const dias = Math.ceil(approved / perDay);
    info(
      `A 10 por dia (el muro actual del canal) esto son ${dias} dia(s); con la cuota de 100, ${approved > leftProject ? 'sigues limitado por el canal' : 'cabe todo hoy'}.`,
    );
  }

  log('');
  info('Recuerda: borrar videos no devuelve cupo, y dos canales con la misma app comparten los mismos 100.');
}
