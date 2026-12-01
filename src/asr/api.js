import fs from 'node:fs/promises';
import path from 'node:path';
import { fetchJson, info } from '../util.js';

/**
 * Transcripcion via API OpenAI-compatible (/audio/transcriptions).
 * Parte el wav en trozos de 10 minutos para respetar el limite de subida.
 */
export async function transcribeChunk(wavFile, { language } = {}) {
  const baseUrl = (process.env.LLM_BASE_URL || 'https://freebuff.com/api/v1/paid').replace(/\/$/, '');
  const key = process.env.LLM_API_KEY;
  if (!key) throw new Error('ASR_BACKEND=api necesita LLM_API_KEY en el .env');

  const model = process.env.ASR_API_MODEL || 'whisper-1';
  const form = new FormData();
  const buffer = await fs.readFile(wavFile);
  form.append('file', new Blob([buffer], { type: 'audio/wav' }), path.basename(wavFile));
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'word');
  if (language) form.append('language', language);

  info(`Transcribiendo ${path.basename(wavFile)} con ${model}`);
  const data = await fetchJson(
    `${baseUrl}/audio/transcriptions`,
    { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form },
    600_000,
  );

  const words = (data.words || []).map((w) => ({
    text: String(w.word || '').trim(),
    start: Number(w.start) || 0,
    end: Number(w.end) || 0,
    guessed: false,
  })).filter((w) => w.text);

  const segments = (data.segments || []).map((s) => ({
    text: String(s.text || '').trim(),
    start: Number(s.start) || 0,
    end: Number(s.end) || 0,
  }));

  return {
    words,
    segments: segments.length ? segments : groupWords(words),
    text: String(data.text || '').trim(),
  };
}

function groupWords(words) {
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
  for (const word of words) {
    const prev = current[current.length - 1];
    if (prev && (word.start - prev.end > 0.7 || current.length >= 12)) flush();
    current.push(word);
  }
  flush();
  return segments;
}
