import path from 'node:path';
import { ROOT, color, header, info, warn, writeJson } from './util.js';
import { getAccessToken } from './youtube.js';

const DATA_URL = 'https://www.googleapis.com/youtube/v3';
const ANALYTICS_URL = 'https://youtubeanalytics.googleapis.com/v2';

/**
 * Llamada autenticada a las APIs de YouTube. Traduce los errores tipicos a
 * algo que se entienda sin saber nada de Google Cloud.
 */
async function call(base, route, params, refreshToken = undefined) {
  const token = await getAccessToken(refreshToken || undefined);
  const url = new URL(`${base}${route}`);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(key, String(value));
  }

  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const raw = JSON.stringify(data).slice(0, 400);
    const reason = data?.error?.errors?.[0]?.reason || data?.error?.status || '';
    if (reason === 'accessNotConfigured' || /has not been used|is disabled/.test(raw)) {
      throw new Error(
        'Falta habilitar la API en Google Cloud: console.cloud.google.com → Biblioteca → ' +
          '"YouTube Analytics API" → Habilitar. Despues repite el comando.',
      );
    }
    if (reason === 'insufficientPermissions' || /insufficient.*scope/i.test(raw)) {
      throw new Error(
        'El token guardado no tiene permiso de lectura. Vuelve a autorizar: npm run clips -- auth youtube',
      );
    }
    throw new Error(`YouTube respondio ${res.status}: ${raw}`);
  }

  return data;
}

const today = () => new Date();
const isoDay = (date) => date.toISOString().slice(0, 10);
const daysAgo = (days) => {
  const d = today();
  d.setDate(d.getDate() - days);
  return d;
};

/** Canal del token (el canal propio). */
export async function myChannel() {
  const data = await call(DATA_URL, '/channels', {
    part: 'snippet,statistics,contentDetails',
    mine: 'true',
  });
  const item = data.items?.[0];
  if (!item) throw new Error('Este token no tiene ningun canal de YouTube asociado');
  return item;
}

/** Canal de una cuenta concreta: sirve para enseñar cual es cual en `accounts`. */
export async function channelOf(refreshToken) {
  const data = await call(DATA_URL, '/channels', { part: 'snippet,statistics', mine: 'true' }, refreshToken);
  return data.items?.[0] || null;
}

/** Lista de ids de los videos subidos (la lista "uploads" del canal). */
export async function uploadIds(playlistId, max = 500) {
  const ids = [];
  let pageToken;
  do {
    const data = await call(DATA_URL, '/playlistItems', {
      part: 'contentDetails',
      playlistId,
      maxResults: 50,
      pageToken,
    });
    for (const item of data.items || []) {
      const id = item.contentDetails?.videoId;
      if (id) ids.push(id);
    }
    pageToken = data.nextPageToken;
  } while (pageToken && ids.length < max);
  return ids.slice(0, max);
}

/** Ficha publica de cada video: titulo, fecha, duracion, estado. */
export async function videoDetails(ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const data = await call(DATA_URL, '/videos', {
      part: 'snippet,statistics,contentDetails,status',
      id: chunk.join(','),
      maxResults: 50,
    });
    for (const item of data.items || []) out.set(item.id, item);
  }
  return out;
}

// Se prueban de mas a menos metricas: algunas cuentas no aceptan todas.
const METRIC_SETS = [
  [
    'views',
    'engagedViews',
    'estimatedMinutesWatched',
    'averageViewDuration',
    'averageViewPercentage',
    'likes',
    'comments',
    'shares',
    'subscribersGained',
  ],
  ['views', 'estimatedMinutesWatched', 'averageViewDuration', 'likes', 'comments', 'shares'],
  ['views', 'likes', 'comments'],
];

async function analyticsQuery(params, metricSets = METRIC_SETS) {
  let lastError;
  for (const metrics of metricSets) {
    try {
      const data = await call(ANALYTICS_URL, '/reports', { ...params, metrics: metrics.join(',') });
      return { metrics, data };
    } catch (err) {
      lastError = err;
      // Falta de permisos o API apagada: reintentar con menos metricas no sirve.
      if (/autorizar|Biblioteca|permiso/i.test(err.message)) throw err;
    }
  }
  throw lastError;
}

/** Totales del canal en la ventana pedida. */
export async function channelTotals({ days = 28 } = {}) {
  const { data } = await analyticsQuery({
    ids: 'channel==MINE',
    startDate: isoDay(daysAgo(days)),
    endDate: isoDay(today()),
    metrics: 'views,estimatedMinutesWatched,subscribersGained',
  });
  const headers = data.columnHeaders?.map((c) => c.name) || [];
  const row = data.rows?.[0] || [];
  const out = {};
  headers.forEach((name, i) => {
    out[name] = row[i];
  });
  return { ...out, range: { startDate: isoDay(daysAgo(days)), endDate: isoDay(today()) } };
}

/** De donde salen las visitas (Shorts feed, busqueda, sugeridos...). */
export async function trafficSources({ days = 28 } = {}) {
  const { data } = await analyticsQuery({
    ids: 'channel==MINE',
    startDate: isoDay(daysAgo(days)),
    endDate: isoDay(today()),
    dimensions: 'insightTrafficSourceType',
    sort: '-views',
    maxResults: 15,
  }, [['views']]);
  return (data.rows || []).map(([source, ...rest]) => ({ source, row: rest }));
}

/** Metricas por video (una fila por id con datos). */
export async function videoAnalytics({ ids, days = 28 }) {
  const rows = new Map();
  const startDate = isoDay(daysAgo(days));
  const endDate = isoDay(today());

  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const { metrics, data } = await analyticsQuery({
      ids: 'channel==MINE',
      startDate,
      endDate,
      dimensions: 'video',
      // Ojo: el parametro es `filters` (plural). Con `filter` o sin el, la API
      // responde 400 "The query is not supported".
      filters: `video==${chunk.join(',')}`,
      sort: '-views',
      maxResults: 200,
    });
    const names = data.columnHeaders?.map((c) => c.name) || metrics;
    for (const row of data.rows || []) {
      const values = {};
      names.forEach((name, index) => {
        values[name] = row[index];
      });
      rows.set(row[0], values);
    }
  }

  return { rows, startDate, endDate };
}

const truncate = (text, max) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

const pad = (value, width, align = 'left') => {
  const text = String(value ?? '—');
  return align === 'right' ? text.padStart(width) : text.padEnd(width);
};

/**
 * Pide todo, lo junta y lo enseña en tabla. Guarda el JSON para poder hacer
 * informes despues sin volver a llamar a YouTube.
 */
export async function printStudioReport({ days = 28, ids = null, save = 'work/studio-stats.json' } = {}) {
  const channel = await myChannel();
  const uploads = channel.contentDetails?.relatedPlaylists?.uploads;

  let videoIds = ids ? String(ids).split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (!videoIds.length) {
    if (!uploads) throw new Error('No encontre la lista de subidos del canal');
    videoIds = await uploadIds(uploads);
  }

  info(`Canal: ${channel.snippet?.title} (${channel.snippet?.customUrl || channel.id})`);
  info(`${videoIds.length} videos a mirar · ultimos ${days} dias`);

  const details = await videoDetails(videoIds);
  const { rows, startDate, endDate } = await videoAnalytics({ ids: videoIds, days });
  const totals = await channelTotals({ days });
  const traffic = await trafficSources({ days });

  const videos = videoIds.map((id) => {
    const meta = details.get(id);
    const stats = rows.get(id) || {};
    return {
      id,
      url: `https://youtube.com/shorts/${id}`,
      title: meta?.snippet?.title || '(no disponible)',
      publishedAt: meta?.snippet?.publishedAt || null,
      duration: meta?.contentDetails?.duration || null,
      privacy: meta?.status?.privacyStatus || null,
      available: Boolean(meta),
      views: stats.views ?? null,
      engagedViews: stats.engagedViews ?? null,
      minutesWatched: stats.estimatedMinutesWatched ?? null,
      averageViewDuration: stats.averageViewDuration ?? null,
      averageViewPercentage: stats.averageViewPercentage ?? null,
      likes: stats.likes ?? Number(meta?.statistics?.likeCount ?? 0),
      comments: stats.comments ?? Number(meta?.statistics?.commentCount ?? 0),
      shares: stats.shares ?? null,
      subscribersGained: stats.subscribersGained ?? null,
      publicViews: Number(meta?.statistics?.viewCount ?? 0),
    };
  });

  videos.sort((a, b) => (b.views ?? b.publicViews) - (a.views ?? a.publicViews));

  header(`Ultimos ${days} dias`);
  console.log(
    `  vistas ${color.bold(totals.views ?? 0)} · minutos vistos ${Math.round(
      totals.estimatedMinutesWatched ?? 0,
    )} · suscriptores +${totals.subscribersGained ?? 0}  ${color.dim(
      `(${startDate} → ${endDate})`,
    )}`,
  );
  if (traffic.length) {
    const parts = traffic
      .slice(0, 5)
      .map(({ source, row }) => `${source} ${row[0] ?? 0}`);
    console.log(`  de donde vienen: ${parts.join(' · ')}`);
  }

  header('Por video');
  console.log(
    color.dim(
      `  ${pad('titulo', 44)} ${pad('vistas', 7, 'right')} ${pad('ret%', 6, 'right')} ${pad(
        'dur',
        5,
        'right',
      )} ${pad('likes', 5, 'right')} ${pad('com', 4, 'right')} ${pad('subs', 4, 'right')}`,
    ),
  );
  for (const v of videos) {
    const flag = v.available ? ' ' : color.yellow('✗');
    console.log(
      `  ${flag}${pad(truncate(v.title, 43), 44)} ${pad(v.views ?? v.publicViews, 7, 'right')} ${pad(
        v.averageViewPercentage == null ? '—' : `${Math.round(v.averageViewPercentage)}%`,
        6,
        'right',
      )} ${pad(v.averageViewDuration == null ? '—' : `${Math.round(v.averageViewDuration)}s`, 5, 'right')} ${pad(
        v.likes,
        5,
        'right',
      )} ${pad(v.comments, 4, 'right')} ${pad(v.subscribersGained ?? '—', 4, 'right')}`,
    );
  }

  const missing = videos.filter((v) => !v.available);
  if (missing.length) {
    warn(`${missing.length} de esos videos ya no existen en el canal (borrados o retirados)`);
  }
  if (videos.some((v) => v.views == null)) {
    info('Las cifras de retencion tardan 2-3 dias en aparecer: los subidos hoy saldran con guion.');
  }

  const report = {
    generatedAt: new Date().toISOString(),
    channel: {
      id: channel.id,
      title: channel.snippet?.title,
      handle: channel.snippet?.customUrl || null,
      subscribers: channel.statistics?.subscriberCount
        ? Number(channel.statistics.subscriberCount)
        : null,
      videoCount: channel.statistics?.videoCount ? Number(channel.statistics.videoCount) : null,
      views: channel.statistics?.viewCount ? Number(channel.statistics.viewCount) : null,
    },
    range: { days, startDate, endDate },
    totals,
    traffic: traffic.map(({ source, row }) => ({ source, views: row[0] ?? 0 })),
    videos,
  };

  if (save) {
    const file = path.isAbsolute(save) ? save : path.join(ROOT, save);
    await writeJson(file, report);
    info(`Guardado en ${path.relative(ROOT, file)}`);
  }

  return report;
}
