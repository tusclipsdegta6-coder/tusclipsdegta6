/**
 * Reloj diario de la agencia.
 *
 * Una pieza al dia, y solo si el dueño lo ha autorizado antes (`reloj --arm`).
 * Elige entre dos cosas:
 *  - lo mejor del dia anterior que este aprobado y sin subir, y
 *  - un clip viral de ahora mismo (recien cosechado y con nota alta).
 * Si no hay nada que merezca la pena, no sube nada: mejor cero que relleno.
 * Solo sube dentro de las franjas de `config/streamers.json`.
 *
 * Despues de subir, verifica el video en YouTube (privacidad, rechazo, bloqueo
 * de paises y si la pagina lo reproduce) y deja el resultado en
 * `work/reloj/historial.json`. Todo lo del reloj vive en `work/reloj/`, aparte
 * del resto de la cola.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { WORK_DIR, color, ensureDir, info, ok, readJson, warn, writeJson } from './util.js';
import { insideWindows, listApproved, listByStatus, publishOne, uploadTimes } from './publish.js';
import { verifyVideo } from './verify.js';
import { youtubeConfigured, missingYoutubeConfig } from './youtube.js';

const STATE_FILE = path.join(WORK_DIR, 'reloj.json');
const RELOJ_DIR = path.join(WORK_DIR, 'reloj');
const HISTORY_FILE = path.join(RELOJ_DIR, 'historial.json');
const LOG_FILE = path.join(RELOJ_DIR, 'reloj.log');

// Un clip recien cosechado con nota alta es "viral ahora": eso manda sobre lo de ayer.
const DEFAULTS = {
  authorized: false,
  authorizedAt: null,
  perDay: 1,
  hotHours: 6,
  // Liston de subida: nada por debajo de 8,5 entra en el reloj.
  minUploadScore: 8.5,
  hotMinScore: 8.5,
  maxAgeHours: 30,
  harvest: true,
  harvestDay: null,
  // Estando armado, el reloj puede aprobar por si mismo un clip muy fuerte del
  // dia anterior. Si se arma con --no-auto, exige aprobacion a mano.
  autoApprove: true,
  autoMinScore: 8.5,
  autoMinVph: 100,
  heartbeatAt: null,
  lastUploadAt: null,
  lastPick: null,
  lastResult: null,
};

async function loadState() {
  return { ...DEFAULTS, ...((await readJson(STATE_FILE)) || {}) };
}

async function windows() {
  const { loadRoster } = await import('./config.js');
  try {
    const roster = await loadRoster();
    return roster.defaults?.publish?.windows || [];
  } catch {
    return [];
  }
}

function minutesMadrid(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

function clockMadrid(date = new Date()) {
  const total = minutesMadrid(date);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function ageHoursOf(post) {
  const at = Date.parse(post?.processedAt || '');
  if (Number.isNaN(at)) return Number.POSITIVE_INFINITY;
  return Math.max(0, (Date.now() - at) / 3_600_000);
}

/** Las visitas/hora van escritas dentro del motivo viral ("368 visitas/hora"). */
function viewsPerHourOf(post) {
  const match = /(\d+)\s*visitas\/hora/.exec(String(post?.viralReason || ''));
  return match ? Number(match[1]) : 0;
}

/** Estado del reloj tal cual lo enseña la mesa. */
export async function relojStatus() {
  const state = await loadState();
  const list = await windows();
  const times = await uploadTimes();
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const last24 = times.filter((t) => Date.parse(t) > dayAgo);
  const history = (await readJson(HISTORY_FILE)) || [];
  const heartbeat = Date.parse(state.heartbeatAt || '');
  const perDay = Number(state.perDay) || 1;

  return {
    authorized: Boolean(state.authorized),
    authorizedAt: state.authorizedAt || null,
    perDay,
    minScore: Number(state.minUploadScore) || 8.5,
    windows: list,
    open: insideWindows(list),
    clock: clockMadrid(),
    todayCount: last24.length,
    uploadedToday: last24.length >= perDay,
    lastUploadAt: state.lastUploadAt || (last24.length ? last24.sort().at(-1) : null),
    lastPick: state.lastPick || null,
    lastResult: state.lastResult || null,
    lastVerify: history.at(-1) || null,
    autoApprove: state.autoApprove !== false,
    harvestDay: state.harvestDay || null,
    heartbeatAt: state.heartbeatAt || null,
    loopAlive: !Number.isNaN(heartbeat) && Date.now() - heartbeat < 25 * 60 * 1000,
    log: LOG_FILE,
  };
}

export async function armarReloj({ perDay = 1, autoApprove = null } = {}) {
  const state = await loadState();
  const next = {
    ...state,
    authorized: true,
    authorizedAt: new Date().toISOString(),
    perDay: Math.max(1, Number(perDay) || 1),
  };
  if (autoApprove !== null) next.autoApprove = Boolean(autoApprove);
  await ensureDir(WORK_DIR);
  await writeJson(STATE_FILE, next);
  return relojStatus();
}

export async function pararReloj() {
  const state = await loadState();
  await writeJson(STATE_FILE, { ...state, authorized: false, authorizedAt: null });
  return relojStatus();
}

/**
 * Elige la pieza: primero un viral de ahora mismo (nota alta y muy reciente),
 * luego lo mejor del dia anterior. Nada mas viejo que `maxAgeHours`.
 */
export async function pickClip(state = null) {
  const cfg = state || (await loadState());
  const hotHours = Number(cfg.hotHours) || 6;
  const hotMinScore = Number(cfg.hotMinScore) || 8.5;
  // Criterio de subida del dueño: 8,5 o mas, tanto para lo aprobado como para
  // lo que el reloj se apruebe solo. Por debajo, no se sube nada.
  const minUploadScore = Number(cfg.minUploadScore) || 8.5;
  const maxAge = Number(cfg.maxAgeHours) || 30;

  const entries = await listApproved();
  const candidates = [];
  const today = new Date().toISOString().slice(0, 10);

  for (const entry of entries) {
    const post = entry.post;
    if (post?.published?.youtube?.id) continue;
    // Un clip que ha fallado hoy no se reintenta en cada pasada.
    if (cfg.skip && cfg.skip[post.file] === today) continue;
    const duration = Number(post.duration) || 0;
    if (duration > 0 && duration < 15) continue;

    const age = ageHoursOf(post);
    if (age > maxAge) continue;

    const score = Number(post.viralScore ?? post.score ?? 0);
    if (score < minUploadScore) continue;
    const vph = viewsPerHourOf(post);
    const hot = age <= hotHours && score >= hotMinScore;

    candidates.push({ entry, title: post.title, age, score, vph, hot });
  }

  candidates.sort(
    (a, b) => Number(b.hot) - Number(a.hot) || b.score - a.score || b.vph - a.vph || a.age - b.age,
  );
  if (candidates.length) return candidates[0];

  // Nada aprobado: si el dueño lo autorizo al armar, se aprueba solo un clip
  // muy fuerte del dia anterior (nota alta y muchas visitas/hora).
  if (cfg.autoApprove === false) return null;
  const minScore = Number(cfg.autoMinScore) || 8.5;
  const minVph = Number(cfg.autoMinVph) || 100;
  const pending = await listByStatus('pending');

  for (const entry of pending) {
    const post = entry.post;
    if (post?.published?.youtube?.id) continue;
    if (cfg.skip && cfg.skip[post.file] === today) continue;
    const duration = Number(post.duration) || 0;
    if (duration > 0 && (duration < 20 || duration > 60)) continue;

    const age = ageHoursOf(post);
    if (age > maxAge) continue;

    const score = Number(post.viralScore ?? post.score ?? 0);
    const vph = viewsPerHourOf(post);
    if (score < minScore || vph < minVph) continue;

    candidates.push({ entry, title: post.title, age, score, vph, hot: age <= hotHours, auto: true });
  }

  candidates.sort((a, b) => Number(b.hot) - Number(a.hot) || b.score - a.score || b.vph - a.vph);
  return candidates[0] || null;
}

async function recordVerification(record) {
  const history = (await readJson(HISTORY_FILE)) || [];
  history.push(record);
  await writeJson(HISTORY_FILE, history.slice(-500));
}

async function say(message) {
  const line = `[${new Date().toISOString().slice(0, 19).replace('T', ' ')}] ${message}`;
  console.log(line);
  await ensureDir(RELOJ_DIR);
  await fs.appendFile(LOG_FILE, `${line}\n`).catch(() => {});
}

/**
 * Una pasada del reloj. Devuelve qué ha hecho: subido, o el motivo por el que
 * no ha subido nada.
 */
export async function relojPass({ dryRun = false, harvest = null } = {}) {
  const state = await loadState();
  const touch = { ...state, heartbeatAt: new Date().toISOString() };

  const list = await windows();
  const now = clockMadrid();

  if (!state.authorized) {
    await writeJson(STATE_FILE, touch);
    return { skipped: 'sin autorizacion' };
  }

  if (!insideWindows(list)) {
    await writeJson(STATE_FILE, touch);
    return { skipped: 'fuera de franja', clock: now, windows: list };
  }

  const perDay = Number(state.perDay) || 1;
  const times = await uploadTimes();
  const last24 = times.filter((t) => Date.parse(t) > Date.now() - 24 * 60 * 60 * 1000);
  if (last24.length >= perDay) {
    await writeJson(STATE_FILE, touch);
    return { skipped: 'ya hay pieza hoy', todayCount: last24.length, perDay };
  }

  if (!dryRun && !youtubeConfigured()) {
    await writeJson(STATE_FILE, touch);
    warn(`Falta configurar YouTube: ${missingYoutubeConfig().join(', ')}`);
    await say('no puedo subir: falta autorizar YouTube');
    return { skipped: 'youtube sin autorizar' };
  }

  let pick = await pickClip(state);

  // Si no hay nada aprobado del dia anterior ni viral ahora, una cosecha al dia.
  const today = new Date().toISOString().slice(0, 10);
  const canHarvest = harvest === null ? state.harvest !== false : Boolean(harvest);
  if (!pick && canHarvest && state.harvestDay !== today) {
    await say('no hay pieza del dia anterior ni viral ahora: hago una cosecha antes de decidir');
    touch.harvestDay = today;
    await writeJson(STATE_FILE, touch);
    try {
      const { loadRoster } = await import('./config.js');
      const { runWorker } = await import('./harvest.js');
      await runWorker({ roster: await loadRoster(), once: true });
    } catch (err) {
      await say(`la cosecha fallo: ${err.message.split('\n')[0]}`);
    }
    pick = await pickClip(state);
  }

  if (!pick) {
    await writeJson(STATE_FILE, touch);
    await say('nada que subir: ni clip del dia anterior ni viral de ahora pasan el liston');
    return { skipped: 'sin candidato' };
  }

  const label = pick.hot ? 'viral ahora' : 'del dia anterior';
  const summary = `${label}${pick.auto ? ' (aprobado por el reloj)' : ''} · ${pick.score}/10 · ${Math.round(pick.age)} h · ${pick.vph}/h`;

  if (dryRun) {
    await say(`[simulacion] subiria «${pick.title}» (${summary})`);
    return { dryRun: true, title: pick.title, summary };
  }

  // Si el elegido estaba pendiente, el reloj lo aprueba antes de subirlo.
  if (pick.auto) {
    const approved = { ...pick.entry.post, status: 'approved', approvedBy: 'reloj' };
    pick.entry.post = approved;
    pick.entry.posts[pick.entry.index] = approved;
    await writeJson(pick.entry.postsFile, pick.entry.posts);
  }

  await say(`subo «${pick.title}» (${summary})`);
  let result;
  try {
    result = await publishOne(pick.entry, { privacy: 'public', dryRun: false });
  } catch (err) {
    const file = pick.entry.post.file;
    await writeJson(STATE_FILE, { ...touch, skip: { ...(state.skip || {}), [file]: today } });
    await say(`no pude subir «${pick.title}»: ${err.message.split('\n')[0]} (lo salto hasta mañana)`);
    return { skipped: `error: ${err.message.split('\n')[0]}` };
  }

  if (result.silent) {
    await say(`«${pick.title}» tiene el audio mudo: no se sube`);
    await writeJson(STATE_FILE, touch);
    return { skipped: 'audio mudo' };
  }
  if (!result.published) {
    await writeJson(STATE_FILE, touch);
    return { skipped: 'no se subio' };
  }

  const id = result.result.id;
  let verify = null;
  try {
    verify = await verifyVideo(id);
  } catch (err) {
    verify = { verdict: 'sin comprobar', detail: err.message.split('\n')[0] };
  }

  const at = new Date().toISOString();
  await recordVerification({
    id,
    title: pick.title,
    url: result.result.url,
    summary,
    verdict: verify.verdict,
    detail: verify.detail,
    at,
  });

  await writeJson(STATE_FILE, {
    ...touch,
    lastUploadAt: at,
    lastPick: { id, title: pick.title, url: result.result.url, score: pick.score, hot: pick.hot, at },
    lastResult: verify.verdict,
  });

  ok(`Reloj: «${pick.title}» → ${result.result.url} · verificacion: ${verify.verdict}`);
  await say(`verificacion de ${id}: ${verify.verdict} (${verify.detail})`);

  if (verify.verdict !== 'ok') {
    warn(
      `El video no se ve bien (${verify.verdict}). ${verify.detail} ` +
        'La API no puede borrarlo ni ocultarlo: hay que hacerlo en Studio.',
    );
  }

  return { published: true, id, url: result.result.url, verify };
}

/** Bucle del reloj: una pasada cada `everyMinutes` minutos, sin parar. */
export async function runReloj({ everyMinutes = 10 } = {}) {
  const wait = Math.max(1, Number(everyMinutes) || 10) * 60 * 1000;
  info(`Reloj diario en marcha: mira cada ${Math.round(wait / 60000)} min. Se para con Ctrl+C o con Parar en la mesa.`);
  for (;;) {
    try {
      const result = await relojPass();
      if (result.published) info(color.dim('pieza del dia subida; sigo mirando por si acaso'));
    } catch (err) {
      warn(`Reloj: ${err.message.split('\n')[0]}`);
      await say(`error: ${err.message.split('\n')[0]}`);
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}
