/**
 * Verificacion de un video ya subido: se mira por dos sitios distintos porque
 * ninguno solo cuenta toda la verdad.
 *
 * 1. La API (videos.list) dice la privacidad, si YouTube lo ha rechazado y en
 *    cuantos paises esta bloqueado. Ojo: la API NO expone las reclamaciones de
 *    Content ID como tales; lo unico que se ve es el bloqueo de paises.
 * 2. La pagina publica (watch?v=<id>) dice si de verdad se puede reproducir:
 *    `playabilityStatus` y cuantos formatos trae. Un video con reclamacion de
 *    Content ID sale publico en la API pero aqui da UNPLAYABLE y 0 formatos.
 *
 * `youtubei/v1/player` con cliente WEB no sirve para videos recien subidos
 * (devuelve UNPLAYABLE aunque esten perfectos); por eso se lee la pagina.
 */
import { getAccessToken } from './youtube.js';

const PAGE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

/** Acepta un id suelto, una URL de /shorts o de /watch. */
export function videoIdFrom(input) {
  const text = String(input || '').trim();
  if (/^[\w-]{11}$/.test(text)) return text;
  const patterns = [/\/shorts\/([\w-]{11})/, /[?&]v=([\w-]{11})/, /youtu\.be\/([\w-]{11})/];
  for (const re of patterns) {
    const match = re.exec(text);
    if (match) return match[1];
  }
  return null;
}

/** Saca un objeto JSON de un `<script>` por marcador, contando llaves. */
function jsonAfter(html, marker) {
  const at = html.indexOf(marker);
  if (at < 0) return null;
  const start = html.indexOf('{', at + marker.length);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Lo que dice la API oficial: privacidad, rechazo y paises bloqueados. */
async function apiData(id) {
  const token = await getAccessToken();
  const url =
    'https://www.googleapis.com/youtube/v3/videos?part=status,contentDetails,snippet' +
    `&id=${encodeURIComponent(id)}`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`la API respondio ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  }
  const item = data.items?.[0];
  if (!item) return { missing: true };
  const restriction = item.contentDetails?.regionRestriction || {};
  return {
    title: item.snippet?.title || null,
    privacyStatus: item.status?.privacyStatus || null,
    uploadStatus: item.status?.uploadStatus || null,
    rejectionReason: item.status?.rejectionReason || null,
    madeForKids: item.status?.madeForKids ?? null,
    blocked: restriction.blocked || [],
    allowed: restriction.allowed || [],
    duration: item.contentDetails?.duration || null,
  };
}

/** Lo que ve el espectador: si la pagina reproduce y con cuantos formatos. */
async function pageData(id) {
  const res = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}&hl=es&gl=ES`, {
    headers: { 'user-agent': PAGE_UA, 'accept-language': 'es-ES,es;q=0.9' },
  });
  const html = await res.text();
  const player = jsonAfter(html, 'ytInitialPlayerResponse');
  if (!player) {
    return { httpStatus: res.status, status: null, reason: 'no pude leer la pagina del video' };
  }
  const status = player.playabilityStatus || {};
  const formats = [
    ...(player.streamingData?.formats || []),
    ...(player.streamingData?.adaptiveFormats || []),
  ].length;
  const countries = player.microformat?.playerMicroformatRenderer?.availableCountries || [];
  return {
    httpStatus: res.status,
    status: status.status || null,
    reason: status.reason || null,
    formats,
    availableCountries: countries.length,
    title: player.videoDetails?.title || null,
    viewCount: player.videoDetails?.viewCount ?? null,
    lengthSeconds: player.videoDetails?.lengthSeconds ?? null,
  };
}

/**
 * Comprueba un video y devuelve un veredicto en castellano:
 * ok · privado | oculto · rechazado · bloqueado (reclamacion) · procesando ·
 * sin comprobar.
 */
export async function verifyVideo(input) {
  const id = videoIdFrom(input);
  if (!id) throw new Error(`No reconozco el video: ${input}`);

  const api = await apiData(id).catch((err) => ({ error: err.message }));
  const page = await pageData(id).catch((err) => ({ error: err.message }));

  const blocked = Array.isArray(api?.blocked) ? api.blocked.length : null;
  const allowed = Array.isArray(api?.allowed) ? api.allowed.length : null;
  const formats = typeof page?.formats === 'number' ? page.formats : null;

  let verdict = 'sin comprobar';
  let detail = '';

  if (api?.error && page?.error) {
    verdict = 'sin comprobar';
    detail = `API: ${api.error} · pagina: ${page.error}`;
  } else if (api?.missing) {
    verdict = 'no existe';
    detail = 'la API no devuelve ese video (borrado o id equivocado)';
  } else if (api?.privacyStatus === 'private') {
    verdict = 'privado';
    detail = 'esta subido pero en privado: no lo ve nadie';
  } else if (api?.privacyStatus === 'unlisted') {
    verdict = 'oculto';
    detail = 'esta como no listado: solo entra con el enlace';
  } else if (api?.rejectionReason) {
    verdict = 'rechazado';
    detail = `YouTube lo ha rechazado (${api.rejectionReason})`;
  } else if (page?.status === 'OK' && formats > 0) {
    verdict = 'ok';
    const region =
      blocked && blocked > 0
        ? `, ${blocked} paises bloqueados`
        : allowed && allowed > 0
          ? `, ${allowed} paises permitidos`
          : ', sin restriccion de paises';
    detail = `se reproduce bien (${formats} formatos${region})`;
  } else if (blocked !== null && blocked >= 200) {
    verdict = 'bloqueado';
    detail =
      `bloqueado en ${blocked} paises y sin formatos: es una reclamacion de Content ID. ` +
      'La API no la enseña como reclamacion, pero el bloqueo mundial la delata.';
  } else if (page?.status && page.status !== 'OK') {
    verdict = 'no disponible';
    detail = `${page.status}${page.reason ? ` · ${page.reason}` : ''}`;
  } else if (api?.uploadStatus && api.uploadStatus !== 'processed') {
    verdict = 'procesando';
    detail = `YouTube aun lo esta procesando (${api.uploadStatus})`;
  } else {
    verdict = 'procesando';
    detail = 'todavia no hay formatos ni bloqueo: vuelve a mirarlo en unos minutos';
  }

  return {
    id,
    url: `https://youtube.com/shorts/${id}`,
    verdict,
    detail,
    at: new Date().toISOString(),
    api: api?.error ? { error: api.error } : api,
    page: page?.error ? { error: page.error } : page,
  };
}
