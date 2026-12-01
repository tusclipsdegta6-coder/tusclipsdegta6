import fs from 'node:fs/promises';
import { CONFIG_PATH, readJson, writeJson } from './util.js';

export const FALLBACK_DEFAULTS = {
  language: 'es',
  clipSeconds: 45,
  minClipSeconds: 20,
  maxClipSeconds: 60,
  clipsPerVod: 3,
  layout: 'blur',
  captions: true,
  captionStyle: 'card',
  cardHighlights: ['GTA 6', 'GTA VI', 'GTA6'],
  // voice: false = solo subtitulos traducidos, con el audio original del clip.
  dub: { enabled: false, language: 'es', originalVolume: 0.18, subtitles: true, voice: false },
  // pool = cuantos clips se descargan y escuchan para elegir entre ellos;
  // minViral = liston (0-10) que tiene que pasar un clip para montarse.
  clips: { sinceHours: 24, maxPerRun: 3, minViews: 0, pool: 6, minViral: 4.5 },
  // Franjas en hora de Madrid: solo se sube dentro de ellas. 4 tandas al dia,
  // una por franja, con un hueco minimo de 1 h entre subidas.
  publish: {
    windows: ['14:30-15:30', '18:00-19:00', '21:30-22:30', '23:30-00:30'],
    perDay: 4,
    minGapMinutes: 60,
  },
  maxHeight: 720,
  downloadMode: 'auto',
  hashtags: ['#gta6', '#clips', '#gaming'],
  hypeWords: ['no way', 'wtf', 'insane', 'clutch', 'gg', 'jajaja', 'hostia', 'brutal'],
};

export async function loadRoster(file = CONFIG_PATH) {
  const raw = await readJson(file);
  if (!raw) {
    throw new Error(`No encuentro la configuracion en ${file}`);
  }
  return {
    defaults: { ...FALLBACK_DEFAULTS, ...(raw.defaults || {}) },
    streamers: Array.isArray(raw.streamers) ? raw.streamers : [],
  };
}

export async function saveRoster(roster, file = CONFIG_PATH) {
  await writeJson(file, roster);
}

/** Devuelve el perfil del streamer con los defaults ya aplicados. */
export function resolveStreamer(roster, name) {
  const wanted = String(name).toLowerCase();
  const raw = roster.streamers.find(
    (s) => s.name.toLowerCase() === wanted || String(s.channel).toLowerCase() === wanted,
  );
  if (!raw) {
    const names = roster.streamers.map((s) => s.name).join(', ');
    throw new Error(`Streamer "${name}" no esta en la configuracion. Disponibles: ${names}`);
  }
  return {
    ...roster.defaults,
    ...raw,
    hashtags: raw.hashtags || roster.defaults.hashtags,
    hypeWords: raw.hypeWords || roster.defaults.hypeWords,
  };
}

export function genericStreamer(roster, overrides = {}) {
  return { ...roster.defaults, name: 'Clip', platform: 'local', ...overrides };
}

export async function addStreamer({ name, platform, channel, language }, file = CONFIG_PATH) {
  const roster = await loadRoster(file);
  const exists = roster.streamers.some(
    (s) => s.name.toLowerCase() === String(name).toLowerCase(),
  );
  if (exists) throw new Error(`Ya existe un streamer llamado "${name}"`);
  if (!channel) throw new Error('Falta --channel (el usuario o canal del streamer)');
  roster.streamers.push({
    name,
    platform: platform || 'twitch',
    channel,
    ...(language ? { language } : {}),
  });
  await saveRoster(roster, file);
  return roster.streamers[roster.streamers.length - 1];
}

export async function ensureConfig() {
  try {
    await fs.access(CONFIG_PATH);
  } catch {
    throw new Error('Falta config/streamers.json');
  }
}
