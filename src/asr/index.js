import fs from 'node:fs/promises';
import path from 'node:path';
import { splitAudio } from '../media.js';
import { ensureDir, info, readJson, writeJson } from '../util.js';

export const BACKEND = (process.env.ASR_BACKEND || 'local').toLowerCase();

/**
 * Transcribe un wav largo troceandolo. Cada trozo se cachea en disco,
 * asi un corte de red o un cierre inesperado no repite horas de trabajo.
 */
export async function transcribeFile(wavFile, { language, cacheDir }) {
  const backend = BACKEND === 'api' ? await import('./api.js') : await import('./local.js');
  await ensureDir(cacheDir);

  const chunkSeconds = Number(process.env.ASR_CHUNK_SECONDS || 600);
  const manifestFile = path.join(cacheDir, 'chunks.json');
  const existing = await readJson(manifestFile);

  let chunks = existing?.chunks;
  if (!chunks) {
    const dir = path.join(cacheDir, 'audio');
    await ensureDir(dir);
    info(`Troceando audio en bloques de ${chunkSeconds}s`);
    await splitAudio(wavFile, dir, chunkSeconds);
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.wav')).sort();
    if (!files.length) throw new Error('No se genero ningun trozo de audio');

    chunks = [];
    let offset = 0;
    for (const file of files) {
      const { probe } = await import('../media.js');
      const info2 = await probe(path.join(dir, file));
      chunks.push({ file: path.join(dir, file), offset, duration: info2.duration });
      offset += info2.duration;
    }
    await writeJson(manifestFile, { chunks });
  }

  const allWords = [];
  const allSegments = [];

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const label = `[${i + 1}/${chunks.length}]`;
    process.stdout.write(`\r${label} transcribiendo...                    `);

    const cacheFile = `${chunk.file}.json`;
    let result = await readJson(cacheFile);
    if (!result) {
      result = await backend.transcribeChunk(chunk.file, { language });
      await writeJson(cacheFile, result);
    }
    for (const word of result.words) {
      allWords.push({ ...word, start: word.start + chunk.offset, end: word.end + chunk.offset });
    }
    for (const segment of result.segments) {
      allSegments.push({
        ...segment,
        start: segment.start + chunk.offset,
        end: segment.end + chunk.offset,
      });
    }
  }
  process.stdout.write('\n');

  const duration = chunks.reduce((acc, c) => acc + c.duration, 0);
  return {
    backend: BACKEND,
    language,
    duration,
    words: allWords,
    segments: allSegments,
    text: allSegments.map((s) => s.text).join(' '),
  };
}
