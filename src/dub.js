import fs from 'node:fs/promises';
import path from 'node:path';
import { FFMPEG, probe } from './media.js';
import { synthesizeToWav } from './tts.js';
import { translateText } from './translate.js';
import { info, run, sleep } from './util.js';

const MAX_BLOCKS = 10;
const MIN_TEXT = 3;

/** Agrupa los subtitulos de Whisper en bloques manejables dentro del clip. */
function pickBlocks(segments, start, end) {
  const inside = segments
    .filter((s) => s.end > start && s.start < end && String(s.text || '').trim().length >= MIN_TEXT)
    .map((s) => ({
      start: Math.max(start, s.start),
      end: Math.min(end, s.end),
      text: String(s.text).trim(),
    }))
    .sort((a, b) => a.start - b.start);

  if (inside.length <= MAX_BLOCKS) return inside;

  // Si hay muchas frases cortas, fusiona vecinas hasta bajar del limite.
  const merged = [];
  const groupSize = Math.ceil(inside.length / MAX_BLOCKS);
  for (let i = 0; i < inside.length; i += groupSize) {
    const group = inside.slice(i, i + groupSize);
    merged.push({
      start: group[0].start,
      end: Math.max(...group.map((g) => g.end)),
      text: group.map((g) => g.text).join(' '),
    });
  }
  return merged;
}

/** Texto normalizado para comparar segmentos y detectar repetidos. */
const normalize = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Whisper a veces devuelve el mismo trozo dos veces: nos quedamos con uno. */
function dedupe(lines) {
  const kept = [];
  for (const line of lines) {
    const key = normalize(line.text);
    if (!key) continue;
    const prev = kept[kept.length - 1];
    if (prev) {
      const prevKey = normalize(prev.text);
      if (prevKey.includes(key) || key.includes(prevKey)) {
        if (key.length > prevKey.length) {
          prev.text = line.text;
          prev.end = Math.max(prev.end, line.end);
        }
        continue;
      }
    }
    kept.push({ ...line });
  }
  return kept;
}

/** Parte el texto en trozos de como mucho dos lineas de subtitulo. */
function wrapToPieces(text, width = 40) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const rows = [];
  let row = '';
  for (const word of words) {
    if (!row) {
      row = word;
      continue;
    }
    if (`${row} ${word}`.length <= width) row = `${row} ${word}`;
    else {
      rows.push(row);
      row = word;
    }
  }
  if (row) rows.push(row);

  const pieces = [];
  for (let i = 0; i < rows.length; i += 2) pieces.push(rows.slice(i, i + 2).join(' '));
  return pieces.filter(Boolean);
}

/**
 * Lineas de subtitulo para la version original (sin doblar): una por frase de
 * la transcripcion, cortada cuando empieza la siguiente para que no se apilen.
 */
export function transcriptLines({ segments, start, end }) {
  const inside = (segments || [])
    .filter((segment) => segment.end > start && segment.start < end)
    .map((segment) => ({
      text: String(segment.text || '').trim(),
      start: Math.max(0, segment.start - start),
      end: Math.min(end - start, segment.end - start),
    }))
    .filter((line) => line.text && line.end > 0)
    .sort((a, b) => a.start - b.start);

  const kept = dedupe(inside);
  return kept.map((line, i) => {
    const nextStart = i + 1 < kept.length ? kept[i + 1].start : end - start;
    return {
      ...line,
      end: Math.max(line.start + 0.4, Math.min(line.end, nextStart, end - start)),
    };
  });
}

/**
 * Subtitulos traducidos SIN voz sintetica: cuando el clip se entiende con su
 * audio original y solo hace falta leerlo en otro idioma.
 */
export async function translateLines({ segments, start, end, targetLang, sourceLang }) {
  const lines = transcriptLines({ segments, start, end });
  if (!lines.length) return [];
  const total = end - start;

  // Se traduce FRASE COMPLETA: cortar por trozos de Whisper hacia que el
  // subtitulo empezara a media frase y la traduccion no hubiera quien la leyera.
  const MAX_CHUNK = 170;
  const chunks = [];
  let acc = null;
  for (const line of lines) {
    if (acc && acc.text.length + line.text.length + 1 > MAX_CHUNK) {
      chunks.push(acc);
      acc = null;
    }
    if (!acc) acc = { ...line };
    else {
      acc.text = `${acc.text} ${line.text}`;
      acc.end = Math.max(acc.end, line.end);
    }
    if (/[.!?…]$/.test(acc.text)) {
      chunks.push(acc);
      acc = null;
    }
  }
  if (acc) chunks.push(acc);

  const out = [];
  for (const chunk of chunks) {
    let text = chunk.text;
    try {
      const translated = await translateText(chunk.text, targetLang, sourceLang);
      if (translated) text = translated;
    } catch (err) {
      info(`Subtitulo sin traducir (${err.message.split('\n')[0]})`);
    }

    const pieces = wrapToPieces(text);
    if (!pieces.length) continue;

    // El tiempo de la frase se reparte segun lo que ocupa cada trozo.
    const span = Math.max(0.6, chunk.end - chunk.start);
    const chars = pieces.reduce((sum, piece) => sum + piece.length, 0) || 1;
    let at = chunk.start;
    pieces.forEach((piece, i) => {
      const to = i === pieces.length - 1 ? chunk.end : Math.min(chunk.end, at + (piece.length / chars) * span);
      out.push({ start: at, end: Math.max(at + 0.4, to), text: piece });
      at = to;
    });
  }

  return out.map((line, i) => {
    const nextStart = i + 1 < out.length ? out[i + 1].start : total;
    return { ...line, end: Math.max(line.start + 0.4, Math.min(line.end, nextStart, total)) };
  });
}

/**
 * Construye la pista doblada de un clip: traduce cada bloque, lo sintetiza,
 * lo ajusta al hueco disponible y lo coloca en su segundo exacto.
 */
export async function buildDub({
  segments,
  start,
  end,
  targetLang = 'es',
  sourceLang = 'auto',
  workDir,
  originalVolume = 0.18,
}) {
  const blocks = pickBlocks(segments, start, end);
  if (!blocks.length) return null;

  await fs.mkdir(workDir, { recursive: true });
  const duration = end - start;
  const pieces = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const next = blocks[i + 1];
    const at = Math.max(0, block.start - start);
    const available = Math.max(0.8, (next ? next.start : end) - block.start);

    let text = block.text;
    if (targetLang.split('-')[0] !== String(sourceLang).split('-')[0]) {
      try {
        text = await translateText(block.text, targetLang, sourceLang);
      } catch (err) {
        // Si la traduccion falla, mantenemos el original en vez de dejar el hueco vacio.
        info(`Bloque ${i + 1}: traduccion fallida (${err.message.split('\n')[0]})`);
        text = block.text;
      }
    }

    const rawWav = path.join(workDir, `seg_${String(i).padStart(2, '0')}_raw.wav`);
    const wav = path.join(workDir, `seg_${String(i).padStart(2, '0')}.wav`);

    try {
      await synthesizeToWav(text, { lang: targetLang.split('-')[0], outFile: rawWav, workDir });
    } catch (err) {
      info(`Bloque ${i + 1}: voz fallida (${err.message.split('\n')[0]})`);
      continue;
    }

    const spoken = await probe(rawWav);
    const spokenDuration = spoken.duration || 0;
    if (!spokenDuration) continue;

    // Si no cabe en el hueco, acelera ligeramente (hasta 1.8x) para no pisar el siguiente.
    let finalWav = rawWav;
    if (spokenDuration > available * 1.02) {
      const tempo = Math.min(1.8, Math.max(1.0, spokenDuration / available));
      if (tempo > 1.03) {
        await run(FFMPEG, [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-i', rawWav,
          '-filter:a', `atempo=${tempo.toFixed(3)}`,
          '-ar', '48000', '-ac', '1', wav,
        ]);
        finalWav = wav;
      }
    }

    const measured = await probe(finalWav);
    pieces.push({
      at,
      file: finalWav,
      duration: measured.duration || spokenDuration,
      text,
      blockStart: block.start,
    });
  }

  if (!pieces.length) return null;

  // Mezcla: silencio base + cada trozo retrasado a su segundo.
  const outWav = path.join(workDir, 'dub.wav');
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    // -t como opcion de ENTRADA del silencio: si fuese de salida, recortaria la voz.
    '-f', 'lavfi', '-t', duration.toFixed(3), '-i', 'anullsrc=r=48000:cl=mono',
  ];
  for (const piece of pieces) args.push('-i', piece.file);

  const chains = pieces.map(
    (piece, i) => `[${i + 1}:a]adelay=${Math.round(piece.at * 1000)}:all=1[d${i}]`,
  );
  const mixInputs = ['[0:a]', ...pieces.map((_, i) => `[d${i}]`)].join('');
  chains.push(
    `${mixInputs}amix=inputs=${pieces.length + 1}:duration=first:normalize=0[a]`,
  );

  args.push('-filter_complex', chains.join(';'), '-map', '[a]', '-ar', '48000', '-ac', '1', outWav);
  await run(FFMPEG, args);

  // Cada subtitulo se corta cuando empieza el siguiente: si no, la voz acelerada
  // alarga el bloque y se apilan dos textos a la vez y no hay quien los lea.
  const lines = pieces.map((piece, i) => {
    const lineStart = Math.max(0, piece.blockStart - start);
    const natural = Math.min(duration, lineStart + piece.duration);
    const nextStart =
      i + 1 < pieces.length ? Math.max(0, pieces[i + 1].blockStart - start) : duration;
    return {
      start: lineStart,
      end: Math.max(lineStart + 0.4, Math.min(natural, nextStart, duration)),
      text: piece.text,
    };
  });

  await sleep(0);
  return { wav: outWav, lines, originalVolume, pieces: pieces.length, translatedTo: targetLang };
}
