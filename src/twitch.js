import { sleep } from './util.js';

const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
const HELIX = 'https://api.twitch.tv/helix';

let cached = { token: null, expiresAt: 0, userIds: new Map() };

export function twitchConfigured() {
  return Boolean(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET);
}

export function missingTwitchConfig() {
  return !twitchConfigured();
}

async function getToken() {
  if (cached.token && Date.now() < cached.expiresAt - 60_000) return cached.token;

  const params = new URLSearchParams({
    client_id: process.env.TWITCH_CLIENT_ID,
    client_secret: process.env.TWITCH_CLIENT_SECRET,
    grant_type: 'client_credentials',
  });

  const res = await fetch(`${TOKEN_URL}?${params.toString()}`, { method: 'POST' });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Twitch token HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = await res.json();
  if (!data.access_token) throw new Error('Twitch no devolvio access_token');

  cached.token = data.access_token;
  cached.expiresAt = Date.now() + (Number(data.expires_in) || 3600) * 1000;
  return cached.token;
}

export async function helix(path, params = {}) {
  const token = await getToken();
  const url = new URL(`${HELIX}/${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
  }

  const res = await fetch(url, {
    headers: {
      'Client-Id': process.env.TWITCH_CLIENT_ID,
      Authorization: `Bearer ${token}`,
    },
  });

  if (res.status === 401) {
    cached.token = null;
    await sleep(300);
    return helix(path, params);
  }
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Twitch ${path} HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

export async function resolveUserId(login) {
  const key = String(login).toLowerCase();
  if (cached.userIds.has(key)) return cached.userIds.get(key);

  const data = await helix('users', { login: key });
  const user = data?.data?.[0];
  if (!user) throw new Error(`Twitch no encuentra el canal "${login}"`);
  cached.userIds.set(key, user.id);
  return user.id;
}

/**
 * Directos con mas espectadores ahora mismo en un idioma (Helix /streams ya
 * viene ordenado por viewers). Sirve para descubrir quien esta emitiendo.
 */
export async function topLiveStreams({ language = 'es', first = 60 } = {}) {
  const data = await helix('streams', { language, first: Math.min(100, first) });
  return (data?.data || []).map((stream) => ({
    channel: stream.user_login,
    name: stream.user_name,
    title: stream.title || '',
    game: stream.game_name || null,
    viewers: Number(stream.viewer_count) || 0,
    language: stream.language || null,
    startedAt: stream.started_at || null,
  }));
}

/**
 * Estado del directo de un canal: si esta emitiendo, que juega y desde cuando.
 * Es lo que permite al worker de directo saber cuando hay algo que escuchar.
 */
export async function fetchStream(streamer) {
  if (!twitchConfigured()) {
    throw new Error(
      'Faltan TWITCH_CLIENT_ID y TWITCH_CLIENT_SECRET en el .env (se crean gratis en dev.twitch.tv)',
    );
  }

  const login = String(streamer.channel || '').replace(/^@/, '').toLowerCase();
  const data = await helix('streams', { user_login: login });
  const stream = data?.data?.[0];
  if (!stream) return { live: false, login };

  return {
    live: true,
    login,
    title: stream.title || '',
    game: stream.game_name || null,
    viewers: Number(stream.viewer_count) || 0,
    startedAt: stream.started_at || null,
    url: `https://www.twitch.tv/${login}`,
  };
}

/**
 * Clips creados por la comunidad para un canal en las ultimas horas.
 * Es la via mas barata de encontrar momentos: alguien ya los eligio.
 */
export async function fetchClips(streamer, { sinceHours = 24, max = 20, order = 'recent' } = {}) {
  if (!twitchConfigured()) {
    throw new Error(
      'Faltan TWITCH_CLIENT_ID y TWITCH_CLIENT_SECRET en el .env (se crean gratis en dev.twitch.tv)',
    );
  }

  const broadcasterId = await resolveUserId(streamer.channel);
  const startedAt = new Date(Date.now() - Number(sinceHours) * 3600_000).toISOString();

  const data = await helix('clips', {
    broadcaster_id: broadcasterId,
    first: Math.min(100, Math.max(1, Number(max) * 3)),
    started_at: startedAt,
  });

  const clips = (data?.data || []).map((clip) => ({
    id: clip.id,
    slug: String(clip.url || '').split('/').filter(Boolean).pop(),
    url: clip.url || `https://clips.twitch.tv/${clip.id}`,
    title: clip.title || 'Clip',
    creator: clip.creator_name || null,
    views: Number(clip.view_count) || 0,
    duration: Number(clip.duration) || 0,
    createdAt: clip.created_at || null,
    gameId: clip.game_id || null,
    thumbnail: clip.thumbnail_url || null,
  }));

  // Lo mas reciente primero: con GTA 6 recien salido interesa el momento de
  // hoy, no el clip que mas visitas acumulo hace dos dias.
  if (order === 'views') return clips.sort((a, b) => b.views - a.views);
  return clips.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}
