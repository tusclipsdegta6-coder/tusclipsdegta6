import fs from 'node:fs/promises';
import path from 'node:path';
import { OUT_DIR, ROOT, color, fileExists, info, ok, readJson, warn, writeJson } from './util.js';
import { missingYoutubeConfig, setThumbnail, uploadShort, youtubeConfigured } from './youtube.js';
import { averageVolume } from './media.js';
import { makeThumb16x9 } from './thumb.js';

// Por debajo de esto el clip va mudo (la pista existe pero esta en silencio).
const SILENT_DB = -60;

// Las franjas se entienden en hora de Madrid, no la del reloj del PC: si algun dia
// esto corre en otro sitio, sigue subiendo a la hora que ve la audiencia.
const TZ = 'Europe/Madrid';

function madridMinutes(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

function madridClock(date = new Date()) {
  const total = madridMinutes(date);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** "14:30-15:30" -> {start, end} en minutos. Una ventana que cruza medianoche vale. */
function parseWindow(text) {
  const match = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(String(text).trim());
  if (!match) return null;
  return { start: Number(match[1]) * 60 + Number(match[2]), end: Number(match[3]) * 60 + Number(match[4]) };
}

/** Sin franjas configuradas se puede subir a cualquier hora. */
export function insideWindows(windows, date = new Date()) {
  const list = (windows || []).map(parseWindow).filter(Boolean);
  if (!list.length) return true;
  const now = madridMinutes(date);
  return list.some(({ start, end }) => (start <= end ? now >= start && now < end : now >= start || now < end));
}

/** Recorre output/ entera y llama a onPost por cada clip de cada posts.json. */
async function walkPosts(dir, onPost) {
  let entries = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const postsFile = path.join(dir, 'posts.json');
  if (entries.some((e) => e.isFile() && e.name === 'posts.json')) {
    const posts = await readJson(postsFile);
    if (Array.isArray(posts)) {
      posts.forEach((post, index) => onPost({ postsFile, posts, index, post }));
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory()) await walkPosts(path.join(dir, entry.name), onPost);
  }
}

/** Recorre output/ entera y devuelve los clips aprobados, los mas nuevos primero. */
export async function listApproved() {
  const found = [];
  await walkPosts(OUT_DIR, (entry) => {
    if (entry.post && entry.post.status === 'approved' && entry.post.file) found.push(entry);
  });
  return found.sort((a, b) => String(b.post.processedAt || '').localeCompare(String(a.post.processedAt || '')));
}

/** Clips con un estado concreto (pending, approved...), los mas nuevos primero. */
export async function listByStatus(status) {
  const found = [];
  await walkPosts(OUT_DIR, (entry) => {
    if (entry.post && entry.post.status === status && entry.post.file) found.push(entry);
  });
  return found.sort((a, b) =>
    String(b.post.processedAt || '').localeCompare(String(a.post.processedAt || '')),
  );
}

/** Fechas (ISO) de todo lo ya subido, para medir el hueco y el tope de 24 h. */
export async function uploadTimes() {
  const times = [];
  await walkPosts(OUT_DIR, (entry) => {
    const at = entry.post?.published?.youtube?.at;
    if (at) times.push(at);
  });
  return times.filter((t) => !Number.isNaN(Date.parse(t)));
}

/**
 * Decide si toca subir ahora: tope de N subidas en 24 h y hueco minimo entre
 * dos. Devuelve cuantas puede subir en esta pasada (0 = esperar).
 */
async function allowNow({ perDay, minGapMinutes, limit, windows = [] }) {
  const times = await uploadTimes();
  const now = Date.now();
  const dayAgo = now - 24 * 60 * 60 * 1000;
  const inWindow = times.filter((t) => Date.parse(t) > dayAgo).length;

  if (!insideWindows(windows)) {
    info(
      `Son las ${madridClock()} en Madrid y no es franja de subida ` +
        `(${windows.join(', ')}): no subo nada ahora.`,
    );
    return 0;
  }

  if (perDay > 0 && inWindow >= perDay) {
    info(`Ya hay ${inWindow} subidas en las ultimas 24 h (tope ${perDay}): no subo nada ahora.`);
    return 0;
  }

  const last = times.length ? Math.max(...times.map((t) => Date.parse(t))) : 0;
  if (minGapMinutes > 0 && last) {
    const minutes = Math.round((now - last) / 60000);
    if (minutes < minGapMinutes) {
      info(
        `La ultima subida fue hace ${minutes} min y el hueco es de ${minGapMinutes} min: ` +
          `espero ${minGapMinutes - minutes} min mas.`,
      );
      return 0;
    }
  }

  let room = limit;
  if (perDay > 0) room = Math.min(room, perDay - inWindow);
  if (minGapMinutes > 0) room = Math.min(room, 1);
  return Math.max(0, room);
}

function cleanHashtags(tags) {
  return (tags || [])
    .map((tag) => String(tag).replace(/^#+/, '').trim())
    .filter(Boolean);
}

function absPath(rel) {
  return path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
}

/** Sube un clip aprobado a YouTube y deja constancia en su posts.json. */
export async function publishOne(entry, { privacy, dryRun }) {
  const { post, posts, postsFile, index } = entry;
  const file = absPath(post.file);

  if (!(await fileExists(file))) {
    throw new Error(`no encuentro el archivo ${post.file}`);
  }
  if (post.published?.youtube?.id) {
    info(`Ya estaba en YouTube: ${post.published.youtube.url}`);
    return { skipped: true };
  }

  const title = post.title || 'Clip';
  const description = post.description || '';
  const tags = cleanHashtags(post.hashtags);

  if (dryRun) {
    console.log(
      `  ${color.dim('→')} ${title} ${color.dim(`(${post.language || '—'}, ${Math.round(post.duration || 0)}s)`)}`,
    );
    return { dryRun: true };
  }

  const volume = await averageVolume(file);
  if (volume !== null && volume <= SILENT_DB) {
    warn(`${title}: audio mudo (${volume} dB), no se sube`);
    return { silent: true };
  }

  const result = await uploadShort({
    file,
    title,
    description,
    tags,
    privacyStatus: privacy,
  });

  // Miniatura: se compone en 16:9 (marco nitido + titular) porque el poster del
  // render es vertical y en la parrilla del canal YouTube lo recortaba mal. Si
  // no se puede componer, se cae al poster de siempre. Si falla la subida (canal
  // sin verificar, Shorts que no la admiten...), el video se queda subido igual.
  if (result.id) {
    const thumbFile = `${post.file.replace(/\.mp4$/i, '')}_16x9.jpg`;
    const streamer = String(post.file).split('/')[1] || '';
    let thumb = null;
    try {
      await makeThumb16x9({ videoFile: file, title, streamer, outJpg: thumbFile });
      thumb = absPath(thumbFile);
    } catch (err) {
      warn(`${title}: no pude componer la miniatura 16:9 (${err.message.split('\n')[0]})`);
    }
    if (!thumb && post.poster && (await fileExists(absPath(post.poster)))) {
      thumb = absPath(post.poster);
    }
    if (thumb) {
      try {
        await setThumbnail({ videoId: result.id, file: thumb });
        ok(`${title}: miniatura puesta`);
      } catch (err) {
        warn(`${title}: sin miniatura (${err.message.split('\n')[0]})`);
      }
    }
  }

  posts[index] = {
    ...post,
    published: {
      ...(post.published || {}),
      youtube: { id: result.id, url: result.url, privacy, at: new Date().toISOString() },
    },
  };
  await writeJson(postsFile, posts);

  ok(`${title} → ${result.url}`);
  return { published: true, result };
}

/**
 * Publica los clips aprobados. Sin --dry-run sube de verdad a YouTube.
 */
export async function publishApproved({
  limit = 10,
  privacy = 'public',
  dryRun = false,
  perDay = 0,
  minGapMinutes = 0,
  windows = [],
} = {}) {
  const entries = await listApproved();

  if (!entries.length) {
    warn('No hay clips aprobados. Aprueba alguno en la mesa de revision (npm run review).');
    return { published: 0, skipped: 0, failed: 0, total: 0 };
  }

  if (!dryRun && !youtubeConfigured()) {
    throw new Error(`Falta configurar YouTube: ${missingYoutubeConfig().join(', ')}`);
  }

  const pending = entries.filter((entry) => !entry.post.published?.youtube?.id);
  if (!pending.length) {
    info(`Los ${entries.length} clips aprobados ya estaban publicados`);
    return { published: 0, skipped: entries.length, failed: 0, total: entries.length };
  }

  // Reparto en el tiempo: si no toca, esta pasada no sube nada.
  const room = await allowNow({
    perDay: Number(perDay) || 0,
    minGapMinutes: Number(minGapMinutes) || 0,
    limit: Math.max(1, Number(limit) || 10),
    windows: windows || [],
  });
  if (room === 0) {
    return { published: 0, skipped: 0, failed: 0, total: 0, waiting: true };
  }

  const batch = pending.slice(0, room);
  if (!dryRun) {
    info(`Subiendo ${batch.length} clip(s) a YouTube como "${privacy}"`);
  } else {
    info(`Simulacion: ${batch.length} clip(s) que se subirian`);
  }

  const summary = { published: 0, skipped: 0, silent: 0, failed: 0, total: batch.length, limitReached: false };

  for (const entry of batch) {
    try {
      const result = await publishOne(entry, { privacy, dryRun });
      if (result.published) summary.published += 1;
      else if (result.skipped) summary.skipped += 1;
      else if (result.silent) summary.silent += 1;
    } catch (err) {
      if (err.reason === 'uploadLimitExceeded') {
        summary.limitReached = true;
        warn('YouTube ha cortado: el canal llego a su limite diario de subidas.');
        info(`Quedan ${batch.length - summary.published - summary.failed} clip(s) para la proxima pasada.`);
        break;
      }
      summary.failed += 1;
      warn(`${entry.post.title || 'clip'}: ${err.message.split('\n')[0]}`);
    }
  }

  if (!dryRun) {
    ok(
      `${summary.published} publicado(s), ${summary.skipped} ya estaban, ` +
        `${summary.silent} con audio mudo, ${summary.failed} con error`,
    );
  }
  return summary;
}

/** Sube un archivo suelto (para probar la conexion sin aprobar nada). */
export async function publishFile({ file, title, description = '', tags = [], privacy = 'unlisted' }) {
  if (!youtubeConfigured()) {
    throw new Error(`Falta configurar YouTube: ${missingYoutubeConfig().join(', ')}`);
  }
  const abs = absPath(file);
  if (!(await fileExists(abs))) throw new Error(`No existe ${file}`);

  info(`Subiendo ${path.basename(abs)} como "${privacy}"...`);
  const result = await uploadShort({
    file: abs,
    title: title || path.basename(abs, path.extname(abs)),
    description,
    tags,
    privacyStatus: privacy,
  });
  ok(`${result.url} (${result.privacyStatus})`);
  return result;
}

