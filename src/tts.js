import fs from 'node:fs/promises';
import path from 'node:path';
import { run, sleep } from './util.js';
import { FFMPEG } from './media.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
const MAX_CHARS = 170;

/** Parte el texto en trozos que el endpoint acepta (limite ~200 caracteres). */
export function splitForTts(text, max = MAX_CHARS) {
  const parts = [];
  let current = '';
  for (const word of String(text || '').split(/\s+/).filter(Boolean)) {
    if (!current) current = word;
    else if (`${current} ${word}`.length <= max) current = `${current} ${word}`;
    else {
      parts.push(current);
      current = word;
    }
  }
  if (current) parts.push(current);
  return parts;
}

async function fetchTts(text, lang, outFile) {
  const url =
    'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob' +
    `&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(text)}`;

  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 800) throw new Error('El TTS devolvio audio vacio');
  await fs.writeFile(outFile, buffer);
}

/**
 * Sintetiza una frase en la voz del idioma pedido y devuelve un WAV mono 48 kHz.
 * Usa la voz publica de Google Translate: gratis, sin clave y con muchos idiomas.
 */
export async function synthesizeToWav(text, { lang = 'es', outFile, workDir }) {
  const chunkDir = path.join(workDir, 'tts');
  await fs.mkdir(chunkDir, { recursive: true });

  const chunks = splitForTts(text);
  if (!chunks.length) return null;

  const files = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const mp3 = path.join(chunkDir, `part_${Date.now()}_${i}.mp3`);
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await fetchTts(chunks[i], lang, mp3);
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        await sleep(400 * (attempt + 1));
      }
    }
    if (lastError) throw lastError;
    files.push(mp3);
  }

  if (files.length === 1) {
    await run(FFMPEG, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', files[0], '-ar', '48000', '-ac', '1', outFile,
    ]);
  } else {
    const args = ['-y', '-hide_banner', '-loglevel', 'error'];
    for (const file of files) args.push('-i', file);
    const inputs = files.map((_, i) => `[${i}:a]`).join('');
    args.push(
      '-filter_complex',
      `${inputs}concat=n=${files.length}:v=0:a=1[a]`,
      '-map', '[a]', '-ar', '48000', '-ac', '1', outFile,
    );
    await run(FFMPEG, args);
  }

  for (const file of files) {
    await fs.unlink(file).catch(() => {});
  }
  return outFile;
}
