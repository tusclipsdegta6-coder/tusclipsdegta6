import fs from 'node:fs/promises';
import http from 'node:http';
import { spawn } from 'node:child_process';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos';
const THUMB_URL = 'https://www.googleapis.com/upload/youtube/v3/thumbnails/set';

/**
 * Permisos que se piden al autorizar:
 * - youtube.upload: subir los clips.
 * - youtube.readonly: leer los datos publicos del canal (necesario tambien para
 *   que la API de Analytics acepte las consultas).
 * - yt-analytics.readonly: vistas, retencion, likes y de donde vienen.
 * Si alguno no esta dado de alta en Google Cloud, Google devuelve invalid_scope.
 */
export const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
  // youtube (no solo upload): hace falta para borrar un video o cambiarle la
  // privacidad desde la API. Con youtube.upload solo se puede subir.
  'https://www.googleapis.com/auth/youtube',
];
const SCOPE = SCOPES.join(' ');

/** Nombre de la variable del .env donde vive el token de cada cuenta. */
export function accountKey(name) {
  const clean = String(name ?? '').trim();
  if (!clean || /^(principal|default|defecto)$/i.test(clean)) return 'YOUTUBE_REFRESH_TOKEN';
  const slug = clean
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `YOUTUBE_REFRESH_TOKEN_${slug || 'CUENTA'}`;
}

export function accountNameFromKey(key) {
  return key === 'YOUTUBE_REFRESH_TOKEN'
    ? 'principal'
    : key.slice('YOUTUBE_REFRESH_TOKEN_'.length).toLowerCase();
}

/** Nombre que el .env marca como cuenta en uso. */
export function activeAccount() {
  return String(process.env.YOUTUBE_ACCOUNT || 'principal').trim() || 'principal';
}

/** Todas las cuentas autorizadas que hay guardadas en el .env. */
export function knownAccounts() {
  const active = accountKey(activeAccount());
  return Object.keys(process.env)
    .filter((key) => key === 'YOUTUBE_REFRESH_TOKEN' || key.startsWith('YOUTUBE_REFRESH_TOKEN_'))
    .filter((key) => process.env[key])
    .map((key) => ({
      key,
      name: accountNameFromKey(key),
      token: process.env[key],
      active: key === active,
    }));
}

export function youtubeConfigured() {
  return Boolean(
    process.env.YOUTUBE_CLIENT_ID &&
      process.env.YOUTUBE_CLIENT_SECRET &&
      process.env.YOUTUBE_REFRESH_TOKEN,
  );
}

export function missingYoutubeConfig() {
  const missing = [];
  if (!process.env.YOUTUBE_CLIENT_ID) missing.push('YOUTUBE_CLIENT_ID');
  if (!process.env.YOUTUBE_CLIENT_SECRET) missing.push('YOUTUBE_CLIENT_SECRET');
  if (!process.env.YOUTUBE_REFRESH_TOKEN) missing.push('YOUTUBE_REFRESH_TOKEN (se consigue con: clips auth youtube)');
  return missing;
}

/** Abre el navegador en Windows/macOS/Linux sin bloquear. */
function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Flujo OAuth de escritorio: levanta un servidor local, manda al usuario a
 * Google y se queda esperando el codigo de la URL de vuelta.
 */
export async function runYoutubeAuth({ port = 4843, timeoutMs = 5 * 60 * 1000, email = null } = {}) {
  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error(
      'Faltan YOUTUBE_CLIENT_ID y YOUTUBE_CLIENT_SECRET en el .env. Crealos en console.cloud.google.com',
    );
  }

  const redirectUri = `http://localhost:${port}`;
  const url = new URL(AUTH_URL);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', SCOPE);
  url.searchParams.set('access_type', 'offline');
  // select_account: Google pregunta SIEMPRE con que cuenta entrar, para poder
  // cambiar de canal sin cerrar sesion en el navegador.
  url.searchParams.set('prompt', 'select_account consent');
  // login_hint: deja esa cuenta ya senalada en el selector (si esta abierta en
  // el navegador entra directo a ella; si no, pide su contrasena).
  if (email) url.searchParams.set('login_hint', String(email).trim());

  const authUrl = url.toString();

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const current = new URL(req.url, redirectUri);
      const error = current.searchParams.get('error');
      const errorDesc = current.searchParams.get('error_description');
      const codeParam = current.searchParams.get('code');

      // Si alguien abre http://localhost:4843 a mano (sin code ni error), le
      // mandamos a Google desde aqui: asi no hay que copiar una URL larguisima
      // que muchos navegadores cortan por los "&".
      if (!codeParam && !error) {
        const safe = authUrl.replace(/&/g, '&amp;');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(
          '<!doctype html><meta charset="utf-8"><title>Autorizar YouTube</title>' +
            `<meta http-equiv="refresh" content="0;url=${safe}">` +
            '<p style="font-family:sans-serif;font-size:18px">Yendo a Google… ' +
            `si no salta solo, <a href="${safe}">pulsa aqui</a>.</p>`,
        );
        return;
      }

      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        error
          ? `<h2>Cancelado: ${error}</h2><p>Puedes cerrar esta pestaña.</p>`
          : '<h2>Listo ✅</h2><p>Ya puedes cerrar esta pestaña y volver a la ventana de comandos.</p>',
      );

      if (error) {
        clearTimeout(timer);
        server.close();
        reject(new Error(`Google devolvio un error: ${error}${errorDesc ? ` (${errorDesc})` : ''}`));
      } else if (codeParam) {
        clearTimeout(timer);
        server.close();
        resolve(codeParam);
      }
    });

    const timer = setTimeout(() => {
      server.close();
      reject(new Error('Se acabo el tiempo esperando la autorizacion (5 minutos)'));
    }, timeoutMs);

    server.listen(port, '127.0.0.1', () => {
      console.log('');
      console.log(`  Abre esta direccion corta: http://localhost:${port}`);
      console.log('  Google te pregunta con QUE CUENTA entrar:');
      console.log('  elige la del canal (o "Usar otra cuenta") y luego dale a PERMITIR.');
      console.log('  Si el navegador entra solo con otra cuenta, abre esa direccion');
      console.log('  en una ventana de incognito o en otro navegador.');
      console.log('');
      if (openBrowser(`http://localhost:${port}`)) {
        console.log('  (te lo he abierto en el navegador)');
      }
      console.log('  Esperando...');
    });
  });

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(`No pude cambiar el codigo por un token: ${JSON.stringify(data)}`);
  if (!data.refresh_token) {
    throw new Error('Google no devolvio refresh_token. Revisa que la app sea de tipo "Desktop" y vuelve a intentarlo.');
  }

  return { refreshToken: data.refresh_token, accessToken: data.access_token };
}

export async function getAccessToken(refreshToken = process.env.YOUTUBE_REFRESH_TOKEN) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.YOUTUBE_CLIENT_ID,
      client_secret: process.env.YOUTUBE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(
      `YouTube rechazo el token (${data.error || res.status}): ${data.error_description || ''}. ` +
        'Vuelve a autorizar con: clips auth youtube',
    );
  }
  return data.access_token;
}

/**
 * Sube un MP4 (<= 3 min). Ojo: desde el 25/11 el formato es 4:3, y YouTube solo
 * trata como Short los verticales o cuadrados, asi que estos salen como video
 * normal del canal.
 * Usa subida reanudable: primero pide la URL y luego manda los bytes.
 */
export async function uploadShort({
  file,
  title,
  description = '',
  tags = [],
  privacyStatus = 'public',
  categoryId = '20',
  madeForKids = false,
}) {
  if (!youtubeConfigured()) {
    throw new Error(`Falta configuracion de YouTube: ${missingYoutubeConfig().join(', ')}`);
  }

  const stat = await fs.stat(file);
  const token = await getAccessToken();

  const body = {
    snippet: {
      title: String(title || 'Clip').slice(0, 100),
      description: String(description || '').slice(0, 5000),
      tags: tags.slice(0, 30),
      categoryId: String(categoryId || '20'),
    },
    status: {
      privacyStatus,
      selfDeclaredMadeForKids: Boolean(madeForKids),
    },
  };

  const init = await fetch(`${UPLOAD_URL}?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=UTF-8',
      'x-upload-content-type': 'video/mp4',
      'x-upload-content-length': String(stat.size),
    },
    body: JSON.stringify(body),
  });

  if (!init.ok) {
    const raw = await init.text();
    let reason = null;
    try {
      reason = JSON.parse(raw)?.error?.errors?.[0]?.reason || null;
    } catch {
      reason = null;
    }
    const err = new Error(`YouTube no acepto la subida (${init.status}): ${raw.slice(0, 300)}`);
    err.reason = reason;
    throw err;
  }

  const location = init.headers.get('location');
  if (!location) throw new Error('YouTube no devolvio la URL de subida');

  const bytes = await fs.readFile(file);
  const upload = await fetch(location, {
    method: 'PUT',
    headers: {
      'content-length': String(bytes.length),
      'content-type': 'video/mp4',
    },
    body: bytes,
  });

  const data = await upload.json().catch(() => ({}));
  if (!upload.ok) {
    throw new Error(`Fallo al subir los bytes (${upload.status}): ${JSON.stringify(data).slice(0, 300)}`);
  }

  return {
    id: data.id,
    url: data.id ? `https://youtube.com/shorts/${data.id}` : null,
    privacyStatus,
  };
}

/**
 * Pone la miniatura de un video ya subido. JPEG de menos de 2 MB.
 * El scope youtube.upload sirve tanto para esto como para subir el video.
 */
export async function setThumbnail({ videoId, file }) {
  if (!videoId) throw new Error('Falta el id del video para poner la miniatura');
  const bytes = await fs.readFile(file);
  if (bytes.length > 2 * 1024 * 1024) {
    throw new Error(`La miniatura pesa ${(bytes.length / 1024 / 1024).toFixed(2)} MB (maximo 2 MB)`);
  }
  const token = await getAccessToken();
  const res = await fetch(
    `${THUMB_URL}?videoId=${encodeURIComponent(videoId)}&uploadType=media`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'image/jpeg',
        'content-length': String(bytes.length),
      },
      body: bytes,
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(
      `YouTube no acepto la miniatura (${res.status}): ${JSON.stringify(data).slice(0, 300)}`,
    );
    err.reason = data?.error?.errors?.[0]?.reason || null;
    throw err;
  }
  return { ok: true, videoId };
}
