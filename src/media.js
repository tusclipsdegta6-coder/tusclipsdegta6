import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import path from 'node:path';
import { run } from './util.js';

const ffprobePath =
  typeof ffprobeStatic === 'string' ? ffprobeStatic : ffprobeStatic?.path;

export const FFMPEG = process.env.FFMPEG_PATH || ffmpegPath;
export const FFPROBE = process.env.FFPROBE_PATH || ffprobePath;

let filterCache = null;

/** Lista de filtros disponibles en el ffmpeg actual (para saber si hay libass o drawtext). */
export async function availableFilters() {
  if (filterCache) return filterCache;
  const { stdout } = await run(FFMPEG, ['-hide_banner', '-filters']);
  filterCache = new Set(
    stdout
      .split(/\r?\n/)
      .map((line) => line.trim().match(/^[TSC.]{3}\s+(\S+)/))
      .filter(Boolean)
      .map((m) => m[1]),
  );
  return filterCache;
}

export async function hasFilter(name) {
  return (await availableFilters()).has(name);
}

export async function version() {
  const { stdout } = await run(FFMPEG, ['-hide_banner', '-version']);
  return stdout.split(/\r?\n/)[0].trim();
}

export async function probe(file) {
  const { stdout } = await run(FFPROBE, [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    file,
  ]);
  const data = JSON.parse(stdout);
  const video = data.streams?.find((s) => s.codec_type === 'video');
  const audio = data.streams?.find((s) => s.codec_type === 'audio');
  return {
    duration: Number(data.format?.duration || video?.duration || 0),
    width: Number(video?.width || 0),
    height: Number(video?.height || 0),
    hasVideo: Boolean(video),
    hasAudio: Boolean(audio),
    raw: data,
  };
}

/**
 * Extrae audio mono 16 kHz PCM, el formato que espera Whisper. Con `seconds`
 * saca solo el principio: es la escucha corta que decide si el clip es un grito.
 */
export async function extractAudio(input, outWav, { seconds = null } = {}) {
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    input,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-c:a',
    'pcm_s16le',
  ];
  if (seconds) args.push('-t', String(seconds));
  args.push(outWav);
  await run(FFMPEG, args);
  return outWav;
}

/** Corta un wav largo en trozos para transcribirlo sin cargar horas de audio en RAM. */
export async function splitAudio(wav, outDir, chunkSeconds = 600) {
  await run(FFMPEG, [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    wav,
    '-f',
    'segment',
    '-segment_time',
    String(chunkSeconds),
    '-c',
    'copy',
    path.join(outDir, 'chunk_%03d.wav'),
  ]);
  return outDir;
}

/**
 * Curva de volumen por ventana de 100 ms usando ebur128 (sin cargar el audio en RAM).
 * Devuelve valores normalizados 0..1, utiles para detectar picos de hype.
 */
export async function loudnessCurve(wav) {
  const values = [];
  let pending = '';
  // ebur128 escribe una linea cada 100 ms a nivel verbose:
  // t: 12.3  TARGET:-23 LUFS    M:-18.4 S:-19.1 ...
  const re = /t:\s*([\d.]+).*?M:\s*(-?[\d.]+|-inf)/;

  const consume = (text) => {
    pending += text;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? '';
    if (pending.length > 4000) pending = '';
    for (const line of lines) {
      if (!line.includes('M:')) continue;
      const match = line.match(re);
      if (!match) continue;
      const momentary = match[2] === '-inf' ? -70 : Number(match[2]);
      values.push(Number.isFinite(momentary) ? momentary : -70);
    }
  };

  try {
    await run(
      FFMPEG,
      [
        '-hide_banner',
        '-nostats',
        '-loglevel',
        'verbose',
        '-i',
        wav,
        '-af',
        'ebur128=framelog=verbose',
        '-f',
        'null',
        '-',
      ],
      { onStderr: consume },
    );
  } catch {
    return null;
  }
  if (values.length < 10) return null;

  // Normaliza por percentiles para que funcione igual en audio bajo o saturado.
  const sorted = [...values].sort((a, b) => a - b);
  const low = sorted[Math.floor(sorted.length * 0.1)];
  const high = sorted[Math.floor(sorted.length * 0.97)];
  const span = Math.max(4, high - low);
  const norm = values.map((v) => Math.min(1, Math.max(0, (v - low) / span)));

  // Suavizado de 5 ventanas (~0,5 s).
  const smooth = norm.map((_, i) => {
    const from = Math.max(0, i - 2);
    const to = Math.min(norm.length, i + 3);
    const slice = norm.slice(from, to);
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  });
  return { step: 0.1, values: smooth };
}

export function loudnessAt(loudness, time) {
  if (!loudness || !loudness.values.length) return null;
  const idx = Math.round(time / loudness.step);
  return loudness.values[Math.min(loudness.values.length - 1, Math.max(0, idx))];
}

/**
 * Volumen medio del clip en dB. Sirve para cazar clips con la pista muda:
 * un MP4 con audio silencioso devuelve -91 dB y no se debe publicar.
 */
export async function averageVolume(video) {
  let stderr = '';
  try {
    await run(
      FFMPEG,
      ['-hide_banner', '-nostats', '-i', video, '-af', 'volumedetect', '-f', 'null', '-'],
      { onStderr: (chunk) => (stderr += chunk) },
    );
  } catch {
    return null;
  }
  const mean = stderr.match(/mean_volume:\s*(-?[\d.]+|-inf) dB/);
  if (!mean) return null;
  if (mean[1] === '-inf') return -100;
  return Number(mean[1]);
}

export async function posterFrame(video, atSeconds, outJpg) {
  await run(FFMPEG, [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-ss',
    String(Math.max(0, atSeconds)),
    '-i',
    video,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    outJpg,
  ]);
  return outJpg;
}
