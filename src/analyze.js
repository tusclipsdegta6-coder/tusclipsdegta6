import { loudnessAt } from './media.js';

const deaccent = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const parseTime = (v) => Number(v) || 0;

/**
 * Genera ventanas candidatas a clip y las puntua con señales baratas:
 * picos de volumen, densidad de habla y palabras de hype.
 */
export function buildCandidates({ transcript, loudness, cfg }) {
  const words = (transcript.words || [])
    .filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end))
    .sort((a, b) => a.start - b.start);
  const duration = Number(transcript.duration) || (words.at(-1)?.end ?? 0);
  if (!words.length || duration < 5) {
    throw new Error('La transcripcion no tiene palabras utilizables');
  }

  const target = Number(cfg.clipSeconds) || 45;
  const minLen = Number(cfg.minClipSeconds) || 20;
  const maxLen = Math.max(minLen + 5, Number(cfg.maxClipSeconds) || 60);
  const step = Math.max(6, target / 2);
  const hypeWords = (cfg.hypeWords || []).map(deaccent).filter(Boolean);
  const medianDensity = words.length / Math.max(1, duration);
  const candidates = [];

  for (let t = 0; t + minLen <= duration + 0.5; t += step) {
    const windowEnd = Math.min(duration, t + target);
    const inside = words.filter((w) => w.end > t && w.start < windowEnd);
    if (inside.length < 6) continue;

    let start = Math.max(0, inside[0].start - 0.35);
    let end = Math.min(duration, inside[inside.length - 1].end + 0.45);
    if (end - start < minLen) end = Math.min(duration, start + target);
    if (end - start > maxLen) end = start + maxLen;
    if (end - start < minLen * 0.6) continue;

    const text = inside
      .filter((w) => w.start >= start && w.end <= end + 0.1)
      .map((w) => w.text)
      .join(' ');
    const plain = deaccent(text);

    const samples = [];
    for (let s = start; s < end; s += 0.5) {
      const value = loudnessAt(loudness, s);
      if (value != null) samples.push(value);
    }
    const loud = samples.length
      ? samples.reduce((a, b) => a + b, 0) / samples.length
      : 0.45;

    const hypeHits = hypeWords.reduce((acc, word) => {
      let index = plain.indexOf(word);
      let hits = 0;
      while (index !== -1 && hits < 6) {
        hits += 1;
        index = plain.indexOf(word, index + word.length);
      }
      return acc + hits;
    }, 0);
    const minutes = Math.max(0.25, (end - start) / 60);
    const hypeRate = hypeHits / minutes;

    const density = inside.length / Math.max(1, end - start);
    const densityScore = Math.min(1, density / Math.max(0.2, medianDensity * 1.15));

    const score =
      loud * 0.55 +
      Math.min(1, hypeRate / 5) * 0.3 +
      densityScore * 0.15;

    candidates.push({
      start: Number(start.toFixed(2)),
      end: Number(end.toFixed(2)),
      text,
      score: Number(score.toFixed(4)),
      features: {
        loud: Number(loud.toFixed(3)),
        hypeRate: Number(hypeRate.toFixed(2)),
        density: Number(density.toFixed(2)),
      },
    });
  }

  // Quita casi-duplicados dejando la mejor version de cada zona.
  const deduped = [];
  for (const candidate of candidates.sort((a, b) => b.score - a.score)) {
    const clash = deduped.some(
      (kept) =>
        Math.min(kept.end, candidate.end) - Math.max(kept.start, candidate.start) >
        Math.min(12, (candidate.end - candidate.start) * 0.5),
    );
    if (!clash) deduped.push(candidate);
  }

  return deduped;
}

/**
 * Elige los clips finales: evita solapes y mezcla la puntuacion del LLM
 * (si hay) con la heuristica.
 */
export function selectClips(candidates, { count, minGap }) {
  const ordered = [...candidates].sort((a, b) => b.score - a.score);
  const picked = [];
  const gap = Math.max(10, Number(minGap) || 0);

  for (const candidate of ordered) {
    if (picked.length >= count) break;
    const overlaps = picked.some(
      (chosen) =>
        Math.min(chosen.end, candidate.end) - Math.max(chosen.start, candidate.start) > gap,
    );
    if (!overlaps) picked.push(candidate);
  }

  return picked.sort((a, b) => a.start - b.start);
}

/** Titulo de emergencia cuando no hay LLM: primeras palabras del propio clip. */
export function fallbackTitle(clip) {
  const words = String(clip.text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 7)
    .join(' ');
  const title = words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Momento GTA 6';
  return title.replace(/[.…]+$/, '');
}

const GENERIC_TITLES = [
  'clip',
  'clips',
  'gta',
  'gta 6',
  'gta6',
  'gta vi',
  'momento',
  'momento gta 6',
  'directo',
  'en directo',
  'short',
  'shorts',
  'tiktok',
  'partida',
  'juego',
  'xd',
  'xdd',
  'xddd',
  'jaja',
  'jajaja',
  'gg',
];

/**
 * ¿El titulo que trae el clip no dice nada? La comunidad nombra muchos clips
 * con "asdasd", "jj", "GTA 6" o el nombre del streamer a secas: eso no se
 * puede publicar tal cual.
 */
export function weakTitle(title, cfg = {}) {
  const raw = String(title || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return true;

  const plain = deaccent(raw)
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const compact = plain.replace(/ /g, '');
  if (compact.length < 4) return true;
  if (!/[aeiou]/.test(compact)) return true;
  if (/^(.)\1+$/.test(compact)) return true;
  // Tecleo tipo "asdasd" o "jajajaja": el mismo trozo repetido.
  if (/^(.{1,4})\1+$/.test(compact)) return true;
  // Masetas de teclado ("fmkwerñglwmg`´ñse"): casi sin vocales.
  const vowels = (compact.match(/[aeiou]/g) || []).length;
  if (compact.length >= 8 && vowels / compact.length < 0.25) return true;
  if (GENERIC_TITLES.includes(plain)) return true;
  // Titulo del directo copiado tal cual: "(DROPS) GTA 6 … | Suscríbete …".
  if (/suscr[ií]bete|sorteo|\bdrops\b|twitch prime/i.test(raw)) return true;
  // El nombre del streamer a secas ("thegref", "rubius") no dice de que va el clip.
  const streamerName = deaccent(String(cfg?.name || '').toLowerCase())
    .replace(/[^a-z0-9 ]+/g, '')
    .replace(/\s+/g, '');
  // Solo cuando el nombre va SOLO ("thegref", "rubiusxd"): un titular largo que
  // empieza por el nombre ("Axozer enseña el mapa…") si dice de que va el clip.
  if (
    streamerName &&
    (compact === streamerName ||
      streamerName.startsWith(compact) ||
      (compact.startsWith(streamerName) && compact.length - streamerName.length < 6))
  ) {
    return true;
  }

  const words = plain.split(' ').filter(Boolean);
  const informative = words.filter((w) => !GENERIC_TITLES.includes(w) && !/^\d+$/.test(w));
  if (!informative.length) return true;

  return false;
}

/** Frase del propio clip que mejor resume lo que pasa (sin LLM). */
export function titleFromTranscript(transcript, cfg = {}, { maxLen = 60 } = {}) {
  const text = String(transcript?.text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;

  const hype = (cfg.hypeWords || []).map(deaccent).filter(Boolean);
  const clean = (sentence) =>
    sentence
      .replace(/^(vale|bueno|pues|o sea|eh|em|mmm|a ver|oye|chicos|tio|tía)[,;: ]+/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

  const scored = text
    .split(/(?<=[.!?…])\s+/)
    .map(clean)
    .filter((s) => s.length >= 8)
    .map((body, index) => {
      const plain = deaccent(body);
      const hits = hype.reduce((acc, word) => acc + (plain.includes(word) ? 1 : 0), 0);
      const energy = /[!?¡¿]/.test(body) ? 1 : 0;
      const fit = body.length >= 12 && body.length <= maxLen ? 1 : body.length <= maxLen * 1.4 ? 0.4 : 0;
      return { body, index, length: body.length, score: hits * 3 + energy + fit };
    })
    .sort((a, b) => b.score - a.score || a.length - b.length || a.index - b.index);

  return scored[0]?.body || null;
}

/**
 * Titulo publicable: si el del clip no dice nada, usa la frase mas potente que
 * se dice dentro del clip y le pone delante el nombre del streamer.
 */
export function sharpenTitle(title, { transcript, cfg } = {}) {
  const raw = String(title || '').trim();
  if (!weakTitle(raw, cfg)) return raw.slice(0, 100);

  const name = String(cfg?.name || '').trim();
  const phrase = titleFromTranscript(transcript, cfg);
  if (phrase) {
    const body = phrase.replace(/^[¡¿\s]+/, '').replace(/[.…]+$/, '');
    const short = (body.length > 60 ? body.slice(0, 60).replace(/\s+\S*$/, '') : body)
      .replace(/[\s,;:]+$/u, '')
      .replace(/[,\s]+(?:o sea|es que|y|que|de|con|para|por|a|en)$/iu, '')
      .trim();
    const withName =
      name && !deaccent(short).includes(deaccent(name)) ? `${name}: ${short}` : short;
    return withName.slice(0, 100);
  }

  return name ? `${name} en GTA 6` : 'Momento GTA 6';
}

export function buildDescription({ title, streamer, hashtags, start }) {
  const time = `${Math.floor(start / 60)}:${String(Math.floor(start % 60)).padStart(2, '0')}`;
  return [
    title,
    '',
    `${streamer.name} · GTA 6 · minuto ${time} del directo`,
    '',
    (hashtags || []).join(' '),
  ].join('\n');
}
