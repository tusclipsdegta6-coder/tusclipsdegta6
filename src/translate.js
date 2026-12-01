import { sleep, warn } from './util.js';

const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

function splitText(text, max = 1400) {
  const parts = [];
  let current = '';
  for (const sentence of String(text).split(/(?<=[.!?…])\s+/)) {
    if ((current + ' ' + sentence).trim().length <= max) {
      current = (current + ' ' + sentence).trim();
    } else {
      if (current) parts.push(current);
      current = sentence;
    }
  }
  if (current) parts.push(current);
  return parts.filter(Boolean);
}

async function translateChunk(text, target, source) {
  const url =
    `${ENDPOINT}?client=gtx&dt=t&sl=${encodeURIComponent(source)}` +
    `&tl=${encodeURIComponent(target)}&q=${encodeURIComponent(text)}`;

  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`Traduccion HTTP ${res.status}`);
  const data = await res.json();
  const pieces = Array.isArray(data?.[0]) ? data[0] : [];
  return pieces.map((piece) => piece?.[0] || '').join('').trim();
}

/**
 * Traduce texto con el endpoint publico de Google (sin clave).
 * Trocea el texto para no pasarse del limite de la URL y reintenta una vez.
 */
export async function translateText(text, target, source = 'auto') {
  const clean = String(text || '').trim();
  if (!clean) return '';

  const out = [];
  for (const chunk of splitText(clean)) {
    let translated = null;
    for (let attempt = 0; attempt < 2 && !translated; attempt += 1) {
      try {
        translated = await translateChunk(chunk, target, source);
      } catch (err) {
        if (attempt === 1) throw err;
        await sleep(500);
      }
    }
    if (!translated) continue;
    out.push(translated);
    await sleep(120);
  }

  const result = out.join(' ').replace(/\s+/g, ' ').trim();
  if (!result) warn('La traduccion vino vacia');
  return result;
}
