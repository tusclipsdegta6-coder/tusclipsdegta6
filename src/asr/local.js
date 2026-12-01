import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, info, warn } from '../util.js';

/**
 * Lee un wav PCM 16 bits y devuelve Float32 normalizado (lo que espera Whisper).
 */
export async function readWavFloat32(file) {
  const buf = await fs.readFile(file);
  let offset = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'fmt ') {
      fmt = {
        channels: buf.readUInt16LE(offset + 10),
        sampleRate: buf.readUInt32LE(offset + 12),
        bits: buf.readUInt16LE(offset + 22),
      };
    } else if (id === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(size, buf.length - dataOffset);
      break;
    }
    offset += 8 + size + (size % 2);
  }

  if (!fmt || dataOffset < 0) throw new Error(`WAV invalido: ${file}`);
  if (fmt.bits !== 16) throw new Error(`Solo se soporta PCM 16 bits (recibido ${fmt.bits})`);

  const samples = new Int16Array(buf.buffer, buf.byteOffset + dataOffset, Math.floor(dataSize / 2));
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) out[i] = samples[i] / 32768;
  return { audio: out, sampleRate: fmt.sampleRate, channels: fmt.channels };
}

const LANG_NAMES = {
  es: 'spanish',
  en: 'english',
  pt: 'portuguese',
  fr: 'french',
  de: 'german',
  it: 'italian',
  ca: 'catalan',
};

const normalize = (text) =>
  String(text || '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Convierte la salida de Whisper (palabras o trozos) a un formato comun:
 * { words:[{text,start,end}], segments:[{text,start,end}] }
 */
function normalizeResult(result, offset) {
  const chunks = Array.isArray(result?.chunks) ? result.chunks : [];
  const words = [];

  for (const chunk of chunks) {
    const text = normalize(chunk.text);
    if (!text) continue;
    let [start, end] = chunk.timestamp || [];
    if (start == null) continue;
    if (end == null) end = start + 0.4;
    words.push({
      text,
      start: Number(start) + offset,
      end: Number(end) + offset,
      guessed: false,
    });
  }

  // Si Whisper devolvio frases enteras (sin timestamps por palabra),
  // repartimos la duracion proporcionalmente a la longitud de cada palabra.
  const looksLikeSentences =
    words.length > 0 && words.every((w) => w.text.split(' ').length > 2);
  const expanded = looksLikeSentences
    ? words.flatMap((w) => {
        const parts = w.text.split(' ').filter(Boolean);
        const totalChars = parts.reduce((a, p) => a + p.length, 0) || 1;
        const duration = Math.max(0.2, w.end - w.start);
        let cursor = w.start;
        return parts.map((part) => {
          const share = (part.length / totalChars) * duration;
          const start = cursor;
          cursor += share;
          return { text: part, start, end: cursor, guessed: true };
        });
      })
    : words;

  // Frases: agrupamos palabras hasta 12 o hasta un silencio apreciable.
  const segments = [];
  let current = [];
  const flush = () => {
    if (!current.length) return;
    segments.push({
      text: current.map((w) => w.text).join(' '),
      start: current[0].start,
      end: current[current.length - 1].end,
    });
    current = [];
  };
  for (const word of expanded) {
    const prev = current[current.length - 1];
    if (prev && (word.start - prev.end > 0.7 || current.length >= 12)) flush();
    current.push(word);
  }
  flush();

  return {
    words: expanded,
    segments,
    text: normalize(result?.text) || segments.map((s) => s.text).join(' '),
  };
}

export async function transcribeChunk(wavFile, { language } = {}) {
  const { pipeline, env } = await import('@huggingface/transformers');
  env.cacheDir = path.join(ROOT, '.cache', 'models');
  env.allowLocalModels = true;

  const modelId = process.env.ASR_MODEL || 'Xenova/whisper-small';
  const lang = LANG_NAMES[String(language || '').toLowerCase()] || undefined;

  if (!transcribeChunk._pipe) {
    info(`Cargando modelo de transcripcion ${modelId} (la primera vez se descarga)`);
    transcribeChunk._pipe = await pipeline('automatic-speech-recognition', modelId, {
      dtype: 'q8',
    });
  }
  const pipe = transcribeChunk._pipe;

  const { audio } = await readWavFloat32(wavFile);
  const options = {
    chunk_length_s: 28,
    stride_length_s: 5,
    task: 'transcribe',
    ...(lang ? { language: lang } : {}),
  };

  let result;
  try {
    result = await pipe(audio, { ...options, return_timestamps: 'word' });
  } catch (err) {
    warn(`Timestamps por palabra no disponibles (${err.message.slice(0, 80)}), uso frases`);
    result = await pipe(audio, { ...options, return_timestamps: true });
  }
  return normalizeResult(result, 0);
}
