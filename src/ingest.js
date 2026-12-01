import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { FFMPEG, FFPROBE } from './media.js';
import { CACHE_DIR, fileExists, info, run, slugify } from './util.js';

const require = createRequire(import.meta.url);

let toolsDir = null;

/**
 * yt-dlp necesita encontrar ffmpeg para descargar HLS (Twitch, Kick) y para
 * cortar secciones. Se lo damos en una carpeta propia del proyecto, sin
 * depender de que ffmpeg este en el PATH del sistema.
 */
export async function ffmpegLocation() {
  if (toolsDir) return toolsDir;
  const dir = path.join(CACHE_DIR, 'tools');
  await fs.mkdir(dir, { recursive: true });

  const isWindows = process.platform === 'win32';
  const wanted = [
    { src: FFMPEG, name: isWindows ? 'ffmpeg.exe' : 'ffmpeg' },
    { src: FFPROBE, name: isWindows ? 'ffprobe.exe' : 'ffprobe' },
  ];

  for (const { src, name } of wanted) {
    if (!src) continue;
    const dest = path.join(dir, name);
    if (await fileExists(dest)) continue;
    try {
      await fs.link(src, dest);
    } catch {
      await fs.copyFile(src, dest);
    }
  }

  toolsDir = dir;
  return dir;
}

/** Localiza el binario de yt-dlp que instala el paquete npm (no necesita Python). */
export async function resolveYtdlp() {
  if (process.env.YTDLP_PATH) return process.env.YTDLP_PATH;

  const candidates = [];
  try {
    const pkgDir = path.dirname(require.resolve('youtube-dl-exec/package.json'));
    const binDir = path.join(pkgDir, 'bin');
    for (const name of ['yt-dlp.exe', 'yt-dlp', 'yt-dlp_linux', 'yt-dlp_macos']) {
      candidates.push(path.join(binDir, name));
    }
    try {
      const files = await fs.readdir(binDir);
      for (const f of files) candidates.push(path.join(binDir, f));
    } catch {
      /* sin carpeta bin */
    }
  } catch {
    /* paquete no instalado */
  }

  for (const candidate of candidates) {
    if (await fileExists(candidate)) return candidate;
  }

  // Ultimo recurso: uno instalado en el sistema.
  try {
    await run('yt-dlp', ['--version']);
    return 'yt-dlp';
  } catch {
    throw new Error(
      'No encuentro yt-dlp. Ejecuta "npm install" o define YTDLP_PATH en el .env',
    );
  }
}

export async function ytdlpVersion() {
  const bin = await resolveYtdlp();
  const { stdout } = await run(bin, ['--version']);
  return stdout.trim();
}

export function channelUrl(streamer) {
  const channel = String(streamer.channel || '').replace(/^@/, '');
  switch ((streamer.platform || 'twitch').toLowerCase()) {
    case 'kick':
      return `https://kick.com/${channel}/videos`;
    case 'youtube':
      return `https://www.youtube.com/@${channel}/streams`;
    case 'twitch':
    default:
      return `https://www.twitch.tv/${channel}/videos`;
  }
}

/** Ultimo VOD publicado del canal (o el VOD concreto si se pasa --vod). */
export async function latestVod(streamer) {
  const bin = await resolveYtdlp();
  const url = channelUrl(streamer);
  info(`Buscando el ultimo VOD de ${streamer.name} (${url})`);

  const { stdout } = await run(bin, [
    '--dump-single-json',
    '--flat-playlist',
    '--playlist-items',
    '1',
    '--no-warnings',
    '--skip-download',
    url,
  ]);
  const data = parseJson(stdout);
  const entry = data.entries?.[0] || data;
  if (!entry) throw new Error(`El canal ${streamer.channel} no devolvio ningun video`);

  const vodUrl =
    entry.webpage_url ||
    entry.url ||
    (entry.id ? `https://www.twitch.tv/videos/${entry.id}` : null);
  if (!vodUrl) throw new Error('No pude resolver la URL del VOD');

  return {
    url: vodUrl,
    id: slugify(entry.id || path.basename(String(vodUrl)), 40),
    title: entry.title || 'VOD',
    duration: Number(entry.duration || 0),
  };
}

export function vodMeta(vodUrl) {
  return {
    url: vodUrl,
    id: slugify(vodUrl.split('/').filter(Boolean).pop() || 'vod', 40),
    title: 'VOD',
    duration: 0,
  };
}

/** Descarga solo la pista de audio del VOD (barato frente a bajar el video entero). */
export async function downloadAudio(vodUrl, dir) {
  const bin = await resolveYtdlp();
  info('Descargando audio del VOD...');
  await run(
    bin,
    [
      '--no-warnings',
      '--no-playlist',
      '--ffmpeg-location',
      await ffmpegLocation(),
      '-f',
      'bestaudio/best',
      '-o',
      path.join(dir, 'audio.%(ext)s'),
      vodUrl,
    ],
    {
      onStderr: (text) => {
        const pct = text.match(/(\d{1,3}(?:\.\d)?%)/g);
        if (pct) process.stdout.write(`\r  audio ${pct[pct.length - 1]}   `);
      },
    },
  );
  process.stdout.write('\n');

  const files = await fs.readdir(dir);
  const audio = files.find((f) => f.startsWith('audio.') && !f.endsWith('.part'));
  if (!audio) throw new Error('yt-dlp no dejo ningun archivo de audio');
  return path.join(dir, audio);
}

/**
 * Descarga el video completo con la altura limitada.
 * Es la via fiable para Twitch y Kick: sus VOD son HLS y no admiten saltar a un
 * minuto concreto sin descargar todo lo anterior, asi que bajamos una sola vez
 * y cortamos los clips en local.
 */
export async function downloadVideo(vodUrl, dir, maxHeight = 720) {
  const bin = await resolveYtdlp();
  info(`Descargando video completo (hasta ${maxHeight}p)...`);

  await run(
    bin,
    [
      '--no-warnings',
      '--no-playlist',
      '--ffmpeg-location',
      await ffmpegLocation(),
      '--retries',
      '5',
      '--fragment-retries',
      '10',
      '-f',
      `bv*[height<=${maxHeight}]+ba/b[height<=${maxHeight}]/bv*+ba/b`,
      '--merge-output-format',
      'mp4',
      '-o',
      path.join(dir, 'video.%(ext)s'),
      vodUrl,
    ],
    {
      onStderr: (text) => {
        const pct = text.match(/(\d{1,3}(?:\.\d)?%)/g);
        if (pct) process.stdout.write(`\r  video ${pct[pct.length - 1]}   `);
      },
    },
  );
  process.stdout.write('\n');

  const files = await fs.readdir(dir);
  const video = files.find((f) => f.startsWith('video.') && !f.endsWith('.part'));
  if (!video) throw new Error('yt-dlp no dejo ningun archivo de video');
  return path.join(dir, video);
}

/**
 * Descarga unicamente el trozo de video del highlight (segundos enteros).
 * Solo util en plataformas con soporte real de rangos (YouTube).
 * Devuelve la ruta del segmento; los tiempos empiezan en 0 dentro del archivo.
 */
export async function downloadSection(vodUrl, startSeconds, endSeconds, outFile, maxHeight = 1080) {
  const bin = await resolveYtdlp();
  const start = Math.max(0, Math.floor(startSeconds));
  const end = Math.ceil(endSeconds);
  info(`Descargando trozo ${start}s-${end}s del VOD`);

  await run(bin, [
    '--no-warnings',
    '--no-playlist',
    '--ffmpeg-location',
    await ffmpegLocation(),
    '--download-sections',
    `*${start}-${end}`,
    '--force-keyframes-at-cuts',
    '-f',
    `bv*[height<=${maxHeight}][ext=mp4]+ba[ext=m4a]/b[height<=${maxHeight}]/bv*+ba/b`,
    '--merge-output-format',
    'mp4',
    '-o',
    outFile,
    vodUrl,
  ]);

  if (!(await fileExists(outFile))) {
    const files = await fs.readdir(path.dirname(outFile));
    const match = files.find((f) => f.startsWith(path.basename(outFile, '.mp4')));
    if (!match) throw new Error('yt-dlp no genero el segmento de video');
    return { file: path.join(path.dirname(outFile), match), offset: 0 };
  }
  return { file: outFile, offset: 0 };
}

function parseJson(text) {
  const trimmed = String(text).trim();
  const start = trimmed.indexOf('{');
  if (start === -1) throw new Error('yt-dlp no devolvio JSON');
  return JSON.parse(trimmed.slice(start));
}
