import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OUT_DIR, ROOT, color, info, ok, readJson, warn, writeJson } from './util.js';
import { averageVolume } from './media.js';
import { missingYoutubeConfig, uploadShort, youtubeConfigured } from './youtube.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI_FILE = path.join(HERE, 'review.html');

// Por debajo de esto el clip va mudo y no se sube.
const SILENT_DB = -60;

const MIME = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.json': 'application/json',
};

const STATUSES = new Set(['pending', 'approved', 'rejected']);

const safeName = (value) => typeof value === 'string' && !/[\\/]/.test(value) && value !== '..';

function mediaUrl(absolutePath) {
  const relative = path.relative(OUT_DIR, absolutePath);
  if (relative.startsWith('..')) return null;
  return `/media/${relative.split(path.sep).map(encodeURIComponent).join('/')}`;
}

/** Busca todos los posts.json dentro de output/, sea cual sea su profundidad. */
async function findPostsFiles(dir, depth = 0) {
  if (depth > 4) return [];
  let entries = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const found = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await findPostsFiles(full, depth + 1)));
    } else if (entry.name === 'posts.json') {
      found.push(full);
    }
  }
  return found;
}

async function listClips() {
  const clips = [];

  for (const postsFile of await findPostsFiles(OUT_DIR)) {
    const relDir = path.relative(OUT_DIR, path.dirname(postsFile));
    if (!relDir || relDir.startsWith('..')) continue;

    const segments = relDir.split(path.sep);
    const streamer = segments[0];
    const vod = segments.slice(1).join(' / ') || 'clips';
    const idBase = segments.map(encodeURIComponent).join('/');

    const posts = await readJson(postsFile);
    if (!Array.isArray(posts)) continue;

    for (const post of posts) {
      const absolute = path.join(ROOT, post.file || '');
      const exists = await fs
        .access(absolute)
        .then(() => true)
        .catch(() => false);
      let version = '';
      if (exists) {
        try {
          const st = await fs.stat(absolute);
          version = `?v=${st.mtimeMs}`;
        } catch {}
      }

      clips.push({
        id: `${idBase}/${post.n}`,
        streamer,
        vod,
        n: post.n,
        title: post.title || '',
        hook: post.hook || '',
        description: post.description || '',
        hashtags: Array.isArray(post.hashtags) ? post.hashtags : [],
        start: post.start ?? 0,
        duration: post.duration ?? 0,
        score: post.score ?? 0,
        reason: post.reason || null,
        viralScore: post.viralScore ?? null,
        viralTags: Array.isArray(post.viralTags) ? post.viralTags : [],
        viralReason: post.viralReason || null,
        views: post.views ?? null,
        status: STATUSES.has(post.status) ? post.status : 'pending',
        video: exists ? `${mediaUrl(absolute)}${version}` : null,
        poster: post.poster ? mediaUrl(path.join(ROOT, post.poster)) : null,
        published: post.published?.youtube?.url || null,
      });
    }
  }

  return clips.sort((a, b) =>
    `${a.streamer}${a.vod}${a.n}`.localeCompare(`${b.streamer}${b.vod}${b.n}`),
  );
}

async function readBody(req, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('Payload demasiado grande');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Saca el posts.json y el post concreto de un id tipo "rubius/clips/<slug>/01_es". */
async function resolvePost(id) {
  if (typeof id !== 'string') throw new Error('Falta id');
  const parts = id.split('/');
  const n = parts.pop();
  const segments = parts.map((part) => decodeURIComponent(part));
  if (!n || !segments.length) throw new Error('Id invalido');
  if (segments.some((part) => !part || part === '..' || /[\\/]/.test(part))) {
    throw new Error('Id invalido');
  }

  const file = path.join(OUT_DIR, ...segments, 'posts.json');
  if (!file.startsWith(OUT_DIR + path.sep)) throw new Error('Id invalido');

  const posts = await readJson(file);
  if (!Array.isArray(posts)) throw new Error('No existe posts.json para ese clip');

  const post = posts.find((item) => String(item.n) === String(n));
  if (!post) throw new Error('Clip no encontrado en posts.json');

  return { post, posts, file };
}

/** Aplica los cambios que llegan del formulario (título, descripción, hashtags). */
function applyEdits(post, payload) {
  if (typeof payload.title === 'string') post.title = payload.title.trim().slice(0, 120);
  if (typeof payload.description === 'string') {
    post.description = payload.description.trim().slice(0, 2000);
  }
  if (Array.isArray(payload.hashtags)) {
    post.hashtags = payload.hashtags
      .map((tag) => String(tag).trim())
      .filter(Boolean)
      .slice(0, 12)
      .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`));
  }
}

async function updateClip(payload) {
  const { post, posts, file } = await resolvePost(payload.id);

  applyEdits(post, payload);
  if (STATUSES.has(payload.status)) post.status = payload.status;
  post.updatedAt = new Date().toISOString();

  await writeJson(file, posts);
  return post;
}

/** Aprueba el clip y lo sube a YouTube tal cual se ve en el formulario. */
async function uploadClip(payload) {
  const { post, posts, file } = await resolvePost(payload.id);

  applyEdits(post, payload);

  if (post.published?.youtube?.url) {
    post.status = 'approved';
    post.updatedAt = new Date().toISOString();
    await writeJson(file, posts);
    return { status: 'approved', url: post.published.youtube.url, already: true };
  }

  if (!post.file) throw new Error('El clip no tiene archivo de vídeo');
  const absolute = path.join(ROOT, post.file);
  const exists = await fs.access(absolute).then(() => true).catch(() => false);
  if (!exists) throw new Error('No encuentro el archivo del clip');

  if (!youtubeConfigured()) {
    throw new Error(`Falta configurar YouTube: ${missingYoutubeConfig().join(', ')}`);
  }

  const volume = await averageVolume(absolute);
  if (volume !== null && volume <= SILENT_DB) {
    throw new Error(`Audio mudo (${volume} dB): no se sube`);
  }

  const result = await uploadShort({
    file: absolute,
    title: post.title || 'Clip',
    description: post.description || '',
    tags: (post.hashtags || []).map((tag) => String(tag).replace(/^#+/, '')),
    privacyStatus: 'public',
  });

  post.status = 'approved';
  post.published = {
    ...(post.published || {}),
    youtube: { id: result.id, url: result.url, privacy: 'public', at: new Date().toISOString() },
  };
  post.updatedAt = new Date().toISOString();
  await writeJson(file, posts);

  return { status: 'approved', url: result.url };
}

function contentType(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

async function serveMedia(req, res, relative) {
  const absolute = path.resolve(OUT_DIR, decodeURIComponent(relative));
  if (!absolute.startsWith(OUT_DIR + path.sep)) {
    res.writeHead(403).end('Prohibido');
    return;
  }

  let stat;
  try {
    stat = await fs.stat(absolute);
  } catch {
    res.writeHead(404).end('No encontrado');
    return;
  }

  const type = contentType(absolute);
  const range = req.headers.range;

  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    const start = match && match[1] ? Number(match[1]) : 0;
    const end = match && match[2] ? Number(match[2]) : stat.size - 1;
    if (start >= stat.size || end >= stat.size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end();
      return;
    }
    res.writeHead(206, {
      'Content-Type': type,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Cache-Control': 'no-store',
    });
    createReadStream(absolute, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  });
  createReadStream(absolute).pipe(res);
}

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export async function startReviewServer(options = {}) {
  const port = typeof options === 'number' ? options : Number(options.port) || 3737;
  const host = typeof options === 'number' ? '127.0.0.1' : options.host || '127.0.0.1';

  // La interfaz se lee en cada peticion: puedes retocarla y basta con recargar.
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const ui = await fs.readFile(UI_FILE, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(ui);
        return;
      }

      if (pathname === '/api/clips' && req.method === 'GET') {
        json(res, 200, { clips: await listClips() });
        return;
      }

      // El robot: se arranca desde el panel para no depender de una terminal.
      if (pathname === '/api/bot' && req.method === 'GET') {
        const { botStatus } = await import('./bot.js');
        json(res, 200, await botStatus());
        return;
      }

      if (pathname === '/api/bot/start' && req.method === 'POST') {
        const { startBot } = await import('./bot.js');
        const payload = JSON.parse((await readBody(req)) || '{}');
        const minutes = Math.max(5, Math.min(240, Number(payload.intervalMinutes) || 30));
        const status = await startBot({ intervalMinutes: minutes });
        ok(status.already ? 'El robot ya estaba en marcha' : `Robot en marcha (PID ${status.pid})`);
        json(res, 200, status);
        return;
      }

      if (pathname === '/api/bot/stop' && req.method === 'POST') {
        const { stopBot } = await import('./bot.js');
        const status = await stopBot();
        ok(status.stopped ? 'Robot parado' : 'El robot ya estaba parado');
        json(res, 200, status);
        return;
      }

      // El reloj diario: se arma o se para desde la mesa.
      if (pathname === '/api/reloj' && req.method === 'GET') {
        const { relojStatus } = await import('./reloj.js');
        json(res, 200, await relojStatus());
        return;
      }

      if (pathname === '/api/reloj/arm' && req.method === 'POST') {
        const { armarReloj } = await import('./reloj.js');
        const payload = JSON.parse((await readBody(req)) || '{}');
        const status = await armarReloj({ perDay: Number(payload.perDay) || 1 });
        ok('Reloj diario armado');
        json(res, 200, status);
        return;
      }

      if (pathname === '/api/reloj/off' && req.method === 'POST') {
        const { pararReloj } = await import('./reloj.js');
        const status = await pararReloj();
        ok('Reloj diario desarmado');
        json(res, 200, status);
        return;
      }

      if (pathname === '/api/clips/upload' && req.method === 'POST') {
        const payload = JSON.parse(await readBody(req));
        const result = await uploadClip(payload);
        ok(`Subido a YouTube: ${result.url}`);
        json(res, 200, result);
        return;
      }

      if (pathname === '/api/clips' && req.method === 'POST') {
        const payload = JSON.parse(await readBody(req));
        const post = await updateClip(payload);
        json(res, 200, { ok: true, status: post.status ?? 'pending' });
        return;
      }

      if (pathname.startsWith('/media/') && req.method === 'GET') {
        await serveMedia(req, res, pathname.slice('/media/'.length));
        return;
      }

      json(res, 404, { error: 'Ruta no encontrada' });
    } catch (err) {
      json(res, 400, { error: err.message });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });

  const actualPort = server.address().port;
  return { server, port: actualPort, host };
}

/** Direcciones de este ordenador dentro de la red local (WiFi o cable). */
export function lanAddresses() {
  // Los adaptadores virtuales (WSL, Hyper-V, Docker...) no los ve el movil:
  // van al final para que la primera direccion sea la del WiFi o el cable.
  const virtual = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|Loopback|Docker|Tailscale|ZeroTier/i;
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces() || {})) {
    for (const item of list || []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      found.push({ name, address: item.address, virtual: virtual.test(name) });
    }
  }
  return found.sort((a, b) => Number(a.virtual) - Number(b.virtual) || a.name.localeCompare(b.name));
}

/**
 * Comprueba si en ese puerto ya hay una mesa de revision respondiendo.
 * Devuelve el numero de clips, o null si el puerto esta libre o lo ocupa otra cosa.
 */
async function existingPanel(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/clips`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data?.clips) ? data.clips.length : null;
  } catch {
    return null;
  }
}

export async function runReview(options = {}) {
  const port = typeof options === 'number' ? options : options.port;
  const host = typeof options === 'number' ? '127.0.0.1' : options.host || '0.0.0.0';
  const local = host === '127.0.0.1' || host === 'localhost';
  const base = Number(port) || 3737;

  // Si ya hay una mesa abierta (por ejemplo en otra terminal o una sesion
  // olvidada), reutilizarla en vez de morir con EADDRINUSE.
  for (let candidate = base; candidate < base + 10; candidate += 1) {
    const running = await existingPanel(candidate);
    if (running !== null) {
      const url = `http://127.0.0.1:${candidate}`;
      ok(`La mesa de revision ya estaba abierta en ${url}`);
      info(`${running} clips en ${path.relative(ROOT, OUT_DIR) || 'output'} (reutilizando esa sesion)`);
      info(`Para reiniciarla: cierra el proceso que la tiene abierta o usa --port ${base + 1}`);
      console.log('');
      console.log(`  Abre ${url} en el navegador.`);
      return { url, port: candidate, reused: true };
    }

    try {
      const { port: actual } = await startReviewServer({ port: candidate, host });
      const url = `http://127.0.0.1:${actual}`;
      const clips = await listClips();
      ok(`Mesa de revision en ${url}`);
      info(`${clips.length} clips en ${path.relative(ROOT, OUT_DIR) || 'output'}`);
      info(`PID ${process.pid}`);
      if (!clips.length) warn('Aun no hay clips: genera alguno con "npm run clips -- run <streamer>"');

      if (local) {
        info('Solo este ordenador (host 127.0.0.1).');
      } else {
        const lan = lanAddresses();
        if (lan.length) {
          console.log('');
          console.log('  En el movil o en otro PC de tu red, abre:');
          for (const item of lan) {
            console.log(`    http://${item.address}:${actual}  ${color.dim(`(${item.name})`)}`);
          }
        } else {
          warn('No veo una red local activa: conecta el PC al WiFi o al cable para usar el movil.');
        }
        info('Cualquiera en tu red puede abrirla y cambiar estados. Para cerrarla, Ctrl+C.');
      }

      console.log('');
      console.log(`  Abre ${url} en el navegador. Ctrl+C para parar.`);
      return { url, port: actual, host, reused: false };
    } catch (err) {
      if (err?.code === 'EADDRINUSE') continue;
      throw err;
    }
  }

  throw new Error(
    `No hay ningun puerto libre entre ${base} y ${base + 9}. Cierra los procesos que los ocupen o usa --port.`,
  );
}
