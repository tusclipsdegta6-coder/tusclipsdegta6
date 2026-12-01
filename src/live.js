import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { transcribeFile } from './asr/index.js';
import { resolveYtdlp } from './ingest.js';
import { FFMPEG, probe } from './media.js';
import { fetchStream, twitchConfigured } from './twitch.js';
import { renderVariants } from './variants.js';
import {
  OUT_DIR,
  ROOT,
  WORK_DIR,
  ensureDir,
  fileExists,
  fmtTime,
  header,
  info,
  ok,
  readJson,
  run,
  sleep,
  slugify,
  warn,
  writeJson,
} from './util.js';

const SEGMENT_RE = /^s_(\d+)\.mp4$/;

const median = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const deaccent = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

function sessionStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

/**
 * Puntuacion de un segmento frente a lo normal en esta sesion.
 * chat: mensajes del chat en el segmento frente a la mediana reciente.
 * volumen: subida del p90 de loudness (LUFS) frente a la mediana reciente.
 */
export function scoreSegment({ loud, chatCount, history, chatEnabled, minScore = 1.5 }) {
  const prev = history.slice(-20);
  const chatBase = median(prev.map((item) => item.chat));
  const loudBase = median(prev.map((item) => item.loud));

  const chatRatio = Math.min(4, Math.max(0.5, (chatCount + 1) / (chatBase + 1)));
  const loudDelta = loud && loudBase ? loud.p90 - loudBase : 0;
  const loudRatio = Math.max(0.4, 1 + loudDelta / 4); // +4 dB de pico = 2.0

  const score = chatEnabled ? 0.7 * chatRatio + 0.3 * loudRatio : loudRatio;
  // El chat solo dispara si hay gente hablando de verdad; el volumen tiene su umbral.
  const chatHot = chatEnabled && chatCount >= 5 && chatRatio >= minScore;
  const loudHot = loudRatio >= (chatEnabled ? Math.max(1.6, minScore) : minScore);

  // Se nombra la senal que mas se ha salido de lo normal.
  const trigger =
    chatHot && (!loudHot || chatRatio >= loudRatio)
      ? 'chat'
      : loudHot
        ? 'volumen'
        : null;

  return {
    score: Number(score.toFixed(2)),
    // Con dos segmentos ya hay referencia de lo que es "normal" en esta sesion.
    hot: prev.length >= 2 && (chatHot || loudHot),
    trigger,
    chatCount,
    chatRatio: Number(chatRatio.toFixed(2)),
    loudDelta: Number(loudDelta.toFixed(1)),
  };
}

/** Media y p90 de loudness del segmento (ebur128, sin cargar el audio en RAM). */
async function loudnessStats(file) {
  const values = [];
  let pending = '';
  const re = /t:\s*([\d.]+).*?M:\s*(-?[\d.]+|-inf)/;

  const consume = (text) => {
    pending += text;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? '';
    if (pending.length > 4000) pending = '';
    for (const line of lines) {
      if (!line.includes('M:')) continue;
      const match = line.match(re);
      if (!match) continue;
      values.push(match[2] === '-inf' ? -70 : Number(match[2]));
    }
  };

  try {
    await run(
      FFMPEG,
      [
        '-hide_banner',
        '-nostats',
        '-loglevel',
        'verbose',
        '-i',
        file,
        '-af',
        'ebur128=framelog=verbose',
        '-f',
        'null',
        '-',
      ],
      { onStderr: consume },
    );
  } catch {
    return null;
  }
  if (values.length < 5) return null;

  const sorted = [...values].sort((a, b) => a - b);
  return {
    mean: values.reduce((a, b) => a + b, 0) / values.length,
    p90: sorted[Math.floor(sorted.length * 0.9)],
    peak: sorted[sorted.length - 1],
  };
}

/** Cuenta mensajes del chat de Twitch (IRC anonimo) por segundo. */
export class ChatMeter {
  constructor(channel, enabled = true) {
    this.channel = String(channel || '').replace(/^@/, '').toLowerCase();
    this.wanted = Boolean(enabled);
    this.enabled = this.wanted && typeof WebSocket !== 'undefined';
    this.reason = this.wanted
      ? this.enabled
        ? null
        : 'este Node no trae WebSocket'
      : 'senal de chat apagada';
    this.buckets = new Map();
    this.ws = null;
  }

  start() {
    if (!this.enabled) return false;
    try {
      const ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
      this.ws = ws;
      ws.addEventListener('open', () => {
        ws.send('PASS SCHMOOPIIE');
        ws.send(`NICK justinfan${Math.floor(Math.random() * 90_000) + 10_000}`);
        ws.send(`JOIN #${this.channel}`);
      });
      ws.addEventListener('message', (event) => this.onData(String(event.data)));
      ws.addEventListener('error', () => {
        this.reason = 'no pude conectar al chat';
      });
      return true;
    } catch (err) {
      this.enabled = false;
      this.reason = err.message;
      return false;
    }
  }

  onData(text) {
    if (text.startsWith('PING')) {
      try {
        this.ws?.send('PONG :tmi.twitch.tv');
      } catch {
        /* el socket ya no esta */
      }
      return;
    }

    const second = Math.floor(Date.now() / 1000);
    let count = this.buckets.get(second) || 0;
    for (const line of text.split(/\r?\n/)) {
      if (line.includes(' PRIVMSG ')) count += 1;
    }
    if (!count) return;

    this.buckets.set(second, count);
    const cutoff = second - 1800;
    for (const key of this.buckets.keys()) {
      if (key < cutoff) this.buckets.delete(key);
    }
  }

  countBetween(fromMs, toMs) {
    const from = Math.floor(fromMs / 1000);
    const to = Math.floor(toMs / 1000);
    let total = 0;
    for (let second = from; second <= to; second += 1) total += this.buckets.get(second) || 0;
    return total;
  }

  stop() {
    try {
      this.ws?.close();
    } catch {
      /* ya cerrado */
    }
    this.ws = null;
  }
}

/** URL(s) HLS del directo (una sola si la calidad ya trae audio). */
async function streamUrls(cfg, maxHeight = 720) {
  const bin = await resolveYtdlp();
  const channel = String(cfg.channel || '').replace(/^@/, '');
  const { stdout } = await run(bin, [
    '--no-warnings',
    '--no-playlist',
    '--skip-download',
    '-f',
    `best[height<=${maxHeight}]/best`,
    '-g',
    `https://www.twitch.tv/${channel}`,
  ]);

  const urls = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^https?:\/\//.test(line));

  if (!urls.length) throw new Error(`yt-dlp no devolvio ninguna URL de directo para ${channel}`);
  return urls.slice(0, 2);
}

/**
 * Graba el directo en segmentos cortos sin recodificar (-c copy).
 * Cada segmento queda finalizado al empezar el siguiente, por eso el analisis
 * va con dos segmentos de retraso.
 */
function startRecorder(urls, dir, segmentSeconds, startNumber = 0) {
  const args = ['-hide_banner', '-loglevel', 'warning', '-nostdin'];
  for (const url of urls) args.push('-i', url);
  if (urls.length > 1) args.push('-map', '0:v:0', '-map', '1:a:0');
  args.push(
    '-c',
    'copy',
    '-f',
    'segment',
    '-segment_time',
    String(segmentSeconds),
    '-segment_start_number',
    String(startNumber),
    '-reset_timestamps',
    '1',
    '-segment_format',
    'mp4',
    path.join(dir, 's_%05d.mp4'),
  );

  const child = spawn(FFMPEG, args, { windowsHide: true });
  const tail = [];
  child.stderr.on('data', (buf) => {
    tail.push(buf.toString());
    if (tail.length > 40) tail.shift();
  });

  const done = new Promise((resolve) => {
    child.on('error', (err) => resolve({ code: -1, error: err.message }));
    child.on('close', (code) =>
      resolve({
        code,
        error:
          code === 0
            ? null
            : tail
                .join('')
                .trim()
                .split(/\r?\n/)
                .slice(-3)
                .join(' '),
      }),
    );
  });

  return { child, done };
}

async function listSegments(dir) {
  const files = await fs.readdir(dir).catch(() => []);
  return files
    .filter((file) => SEGMENT_RE.test(file))
    .map((file) => ({ file: path.join(dir, file), index: Number(SEGMENT_RE.exec(file)[1]) }))
    .sort((a, b) => a.index - b.index);
}

/** Concatena los segmentos en un solo archivo para poder cortar el clip. */
async function concatSegments(files, outFile) {
  const listFile = `${outFile}.txt`;
  const body = files
    .map((file) => `file '${file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
    .join('\n');
  await fs.writeFile(listFile, `${body}\n`, 'utf8');

  try {
    await run(FFMPEG, [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFile,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      outFile,
    ]);
  } catch {
    // Si los segmentos no se pueden pegar en copia directa, se recodifica.
    warn('No pude pegar los segmentos sin recodificar; lo hago recodificando');
    await run(FFMPEG, [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFile,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      outFile,
    ]);
  }
  return outFile;
}

async function extractWindowWav(input, start, duration, outWav) {
  await run(FFMPEG, [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-ss',
    String(Math.max(0, start)),
    '-t',
    String(Math.max(0.5, duration)),
    '-i',
    input,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-c:a',
    'pcm_s16le',
    outWav,
  ]);
  return outWav;
}

/**
 * Limpia el titular del directo: fuera repeticiones consecutivas y corta en la
 * primera frase con sentido, para que no salga "¿Que pasa? ¿Que pasa? ¿Que...".
 */
function tidyTitle(raw, cfg) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return `${cfg.name} EN DIRECTO`;

  const phrases = text.split(/(?<=[?!.])\s+/).filter(Boolean);
  const seen = new Set();
  const unicas = [];
  for (const phrase of phrases) {
    const key = deaccent(phrase).replace(/[^a-z0-9 ]/g, '').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unicas.push(phrase.trim());
  }

  // Si la primera frase es muy corta ("¡Joder!"), se le suman las siguientes
  // hasta tener algo que cuente algo.
  const partes = [];
  for (const frase of unicas) {
    partes.push(frase);
    if (partes.join(' ').split(' ').filter(Boolean).length >= 4) break;
  }

  // Fuera trozos repetidos separados por comas: "no puede ser, no puede ser".
  const vistos = new Set();
  const trozos = [];
  for (const trozo of partes.join(' ').split(/,\s*/)) {
    const key = deaccent(trozo).replace(/[^a-z0-9 ]/g, '').trim();
    if (!key || vistos.has(key)) continue;
    vistos.add(key);
    trozos.push(trozo.trim());
  }

  const words = trozos.join(', ').split(' ').filter(Boolean);
  // Al cortar a 7 palabras no se puede quedar colgando un "con", "de" o "que".
  const colgantes = new Set([
    'con', 'de', 'del', 'que', 'y', 'e', 'o', 'a', 'al', 'en', 'para', 'por', 'el',
    'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'mi', 'tu', 'su', 'se', 'le', 'lo',
  ]);
  let cortadas = words.length <= 12 ? [...words] : words.slice(0, 7);
  if (words.length > 12) {
    while (cortadas.length > 3 && colgantes.has(deaccent(cortadas.at(-1)).replace(/[^a-z]/g, ''))) {
      cortadas = cortadas.slice(0, -1);
    }
  }
  const elegido = cortadas.join(' ');

  // Fuera las muletillas sueltas del principio: "y ¿y como lo pago?" empieza
  // mejor en "como lo pago?".
  let sinRelleno = elegido;
  for (let i = 0; i < 3; i += 1) {
    const next = sinRelleno.replace(/^\s*[¿¡"]*(?:o sea|es que|y|e|o|pues|pero|bueno|vale)\b[\s,¿¡"-]*/iu, '');
    if (next === sinRelleno || !next.trim()) break;
    sinRelleno = next;
  }

  const limpio = sinRelleno
    .replace(/^[^\p{L}\p{N}"'¿¡]+/u, '')
    .replace(/[.,;…]+$/u, '')
    .trim();
  if (!limpio) return `${cfg.name} EN DIRECTO`;
  return limpio.charAt(0).toUpperCase() + limpio.slice(1);
}

/** Titulo de emergencia: la frase con mas palabras de hype de lo que se dice. */
export function pickTitle(transcript, cfg) {
  const hype = (cfg.hypeWords || []).map(deaccent).filter(Boolean);
  const segments = (transcript?.segments || []).filter((segment) => String(segment.text || '').trim());

  const score = (segment) => {
    const plain = deaccent(segment.text);
    const hits = hype.reduce((acc, word) => acc + (plain.includes(word) ? 1 : 0), 0);
    return hits * 2 + Math.min(1, String(segment.text).split(/\s+/).length / 14);
  };

  // Una frase de dos palabras ("La vida") no dice nada: se prefiere una larga.
  const candidatas = segments.filter(
    (segment) => String(segment.text || '').trim().split(/\s+/).length >= 3,
  );
  const pool = candidatas.length ? candidatas : segments;
  const best = [...pool].sort((a, b) => score(b) - score(a))[0];
  const source = best?.text || (transcript?.words || []).map((word) => word.text).join(' ');
  return tidyTitle(source, cfg);
}

async function appendPosts(file, entries) {
  const existing = (await readJson(file, [])) || [];
  await writeJson(file, [...existing, ...entries]);
}

/**
 * Corta el momento del pico, lo transcribe y lo monta con el mismo formato que
 * el resto de la agencia (tarjeta arriba + subtitulos abajo, audio original).
 */
async function buildClip({
  cfg,
  sessionWork,
  sessionOut,
  postsFile,
  parts,
  peakMs,
  clipSeconds,
  index,
  sessionSeconds,
  source,
  score,
  trigger,
  sessionId,
}) {
  const workDir = await ensureDir(path.join(sessionWork, `clip_${String(index).padStart(2, '0')}`));
  const concatFile = path.join(workDir, 'clip.mp4');
  await concatSegments(
    parts.map((part) => part.file),
    concatFile,
  );

  const base = await probe(concatFile);
  const total = Number(base.duration) || parts.reduce((acc, part) => acc + part.duration, 0);
  const offset = Math.max(0, Math.min(total, (peakMs - parts[0].startMs) / 1000));

  const wanted = Math.min(Number(clipSeconds) || 45, Math.max(8, total));
  let start = Math.max(0, offset - wanted * 0.55);
  start = Math.min(start, Math.max(0, total - wanted));
  const duration = Math.min(wanted, Math.max(6, total - start));

  const wav = path.join(workDir, 'clip.wav');
  await extractWindowWav(concatFile, start, duration, wav);

  let transcript = null;
  try {
    transcript = await transcribeFile(wav, {
      language: cfg.language,
      cacheDir: path.join(workDir, 'asr'),
    });
  } catch (err) {
    warn(`Sin transcripcion para este clip (${err.message.split('\n')[0]}); va solo con titular`);
  }

  const title = transcript ? pickTitle(transcript, cfg) : `${cfg.name} EN DIRECTO`;

  const variants = await renderVariants({
    cfg,
    transcript,
    title,
    sourceFile: concatFile,
    seek: start,
    clipStart: 0,
    duration,
    workDir,
    outDir: sessionOut,
    index,
    hasAudio: base.hasAudio,
    force: true,
  });

  const moment = Math.max(0, Math.round(sessionSeconds + offset));
  const entries = variants.map((variant) => ({
    n: variant.n,
    language: variant.language,
    file: path.relative(ROOT, variant.file).replace(/\\/g, '/'),
    poster: path.relative(ROOT, variant.poster).replace(/\\/g, '/'),
    title: variant.title,
    hook: null,
    description: [
      variant.title,
      '',
      `${cfg.name} · GTA 6 · clip sacado en directo (minuto ${fmtTime(moment)})`,
      source ? `Directo: ${source}` : '',
      '',
      (cfg.hashtags || []).join(' '),
    ]
      .filter((line) => line !== undefined)
      .join('\n'),
    hashtags: cfg.hashtags,
    start: Number((sessionSeconds + start).toFixed(2)),
    end: Number((sessionSeconds + start + (variant.duration ?? duration)).toFixed(2)),
    duration: Number((variant.duration ?? duration).toFixed(2)),
    score,
    moment,
    trigger,
    status: 'pending',
    source,
    live: { session: sessionId, pico: Number((sessionSeconds + offset).toFixed(1)) },
    processedAt: new Date().toISOString(),
  }));

  await appendPosts(postsFile, entries);
  return entries;
}

/** Espera (o comprueba una vez) si el canal esta en directo. */
async function waitForLive(cfg, waitMinutes) {
  const deadline = Date.now() + Math.max(0, Number(waitMinutes) || 0) * 60_000;

  for (;;) {
    const state = await fetchStream(cfg).catch((err) => {
      warn(`Twitch no responde (${err.message.split('\n')[0]})`);
      return null;
    });
    if (state?.live) return state;
    if (Date.now() >= deadline) return null;
    info(`${cfg.name} no esta en directo; vuelvo a mirar en 2 minutos`);
    await sleep(120_000);
  }
}

/**
 * Robot de directo: comprueba si el canal emite, graba en segmentos, puntua
 * cada segmento con chat + volumen y corta un clip cuando hay pico.
 */
export async function watchLive({
  streamer,
  segmentSeconds = 20,
  clipSeconds = 45,
  threshold = null,
  chat = true,
  maxClips = 5,
  hours = 6,
  waitMinutes = 0,
  maxHeight = 720,
}) {
  const platform = String(streamer.platform || 'twitch').toLowerCase();
  if (platform !== 'twitch') {
    throw new Error('El modo directo escucha canales de Twitch. Tu canal es de ' + platform);
  }
  if (!twitchConfigured()) {
    throw new Error(
      'Necesito TWITCH_CLIENT_ID y TWITCH_CLIENT_SECRET en el .env para saber si estas en directo.',
    );
  }

  const minScore = Number(threshold) || 1.5;
  const segSeconds = Math.max(10, Math.min(60, Number(segmentSeconds) || 20));
  const state = await waitForLive(streamer, waitMinutes);
  if (!state) {
    info(`${streamer.name} no esta en directo. Nada que escuchar.`);
    return { clips: 0 };
  }

  const sessionId = sessionStamp();
  const sessionWork = await ensureDir(
    path.join(WORK_DIR, slugify(streamer.name), 'live', sessionId),
  );
  const segDir = await ensureDir(path.join(sessionWork, 'segments'));
  const sessionOut = await ensureDir(
    path.join(OUT_DIR, slugify(streamer.name), 'live', sessionId),
  );
  const postsFile = path.join(sessionOut, 'posts.json');

  header(`${streamer.name} · EN DIRECTO`);
  info(`${state.title || 'sin titulo'}${state.game ? ` · ${state.game}` : ''}`);
  info(
    `Sesion ${sessionId} · segmentos de ${segSeconds}s · clip ${clipSeconds}s · umbral ${minScore}`,
  );

  const meter = new ChatMeter(streamer.channel, chat);
  if (!meter.start()) warn(`Uso solo el volumen (${meter.reason})`);

  const urls = await streamUrls(streamer, maxHeight);
  const recorderStartedAt = Date.now();
  let nextIndex = 0;
  let recorder = startRecorder(urls, segDir, segSeconds, nextIndex);
  let recorderExit = null;
  recorder.done.then((result) => {
    recorderExit = result;
  });

  const startedAt = Date.now();
  const deadline = startedAt + Math.max(1, Number(hours) || 6) * 3_600_000;
  const history = [];
  const byIndex = new Map();
  const analyzed = new Set();
  let clipsMade = 0;
  let lastClipIndex = -99;
  let restarts = 0;
  let lastLiveCheck = Date.now();

  const stopRecorder = () => {
    try {
      recorder.child.kill();
    } catch {
      /* ya cerrado */
    }
  };
  process.once('SIGINT', stopRecorder);

  try {
    for (;;) {
      const now = Date.now();
      if (now > deadline) {
        warn(`Llevo ${fmtTime((now - startedAt) / 1000)} grabando: cierro la sesion`);
        break;
      }

      // El directo sigue vivo? (una comprobacion por minuto)
      if (now - lastLiveCheck > 60_000) {
        lastLiveCheck = now;
        const live = await fetchStream(streamer).catch(() => null);
        if (live && !live.live) {
          ok('El directo ha terminado; cierro la sesion');
          break;
        }
      }

      if (recorderExit) {
        const live = await fetchStream(streamer).catch(() => null);
        if (live && !live.live) {
          ok('El directo ha terminado; cierro la sesion');
          break;
        }
        stopRecorder();
        if (restarts >= 3) {
          warn(`La grabacion se corto ${restarts} veces (${recorderExit.error || 'sin detalle'}); paro`);
          break;
        }
        warn(`Se corto la grabacion (${recorderExit.error || 'sin detalle'}); la reinicio`);
        restarts += 1;
        nextIndex = (await listSegments(segDir)).at(-1)?.index + 1 || 0;
        const freshUrls = await streamUrls(streamer, maxHeight);
        recorder = startRecorder(freshUrls, segDir, segSeconds, nextIndex);
        recorderExit = null;
        recorder.done.then((result) => {
          recorderExit = result;
        });
        continue;
      }

      const segments = await listSegments(segDir);
      const newest = segments.at(-1)?.index ?? -1;
      // Los dos ultimos segmentos pueden estar a medio escribir: espero.
      const ready = segments.filter(
        (segment) => !analyzed.has(segment.index) && segment.index <= newest - 2,
      );

      for (const segment of ready) {
        const startMs = recorderStartedAt + segment.index * segSeconds * 1000;
        byIndex.set(segment.index, { file: segment.file, startMs });

        const loud = await loudnessStats(segment.file);
        const chatCount = meter.countBetween(startMs, startMs + segSeconds * 1000);
        const verdict = scoreSegment({
          loud,
          chatCount,
          history,
          chatEnabled: meter.enabled,
          minScore,
        });

        history.push({ chat: chatCount, loud: loud?.p90 ?? history.at(-1)?.loud ?? 0 });
        analyzed.add(segment.index);

        const elapsed = fmtTime((Date.now() - startedAt) / 1000);
        info(
          `[${elapsed}] seg ${segment.index} · chat ${chatCount} (x${verdict.chatRatio}) · ` +
            `vol ${loud ? loud.p90.toFixed(1) : '—'} LUFS (${verdict.loudDelta > 0 ? '+' : ''}${verdict.loudDelta}) ` +
            `· score ${verdict.score}${verdict.hot ? ' · PICO' : ''}`,
        );

        if (
          verdict.hot &&
          clipsMade < maxClips &&
          segment.index >= lastClipIndex + 3
        ) {
          const windowIdx = [segment.index - 2, segment.index - 1, segment.index, segment.index + 1]
            .filter((index) => byIndex.has(index));
          const parts = windowIdx.map((index) => ({
            ...byIndex.get(index),
            duration: segSeconds,
          }));
          const peakMs = startMs + (segSeconds * 1000) / 2;

          try {
            info(`Clip ${clipsMade + 1}: pico por ${verdict.trigger}, cortando…`);
            const entries = await buildClip({
              cfg: streamer,
              sessionWork,
              sessionOut,
              postsFile,
              parts,
              peakMs,
              clipSeconds: Number(clipSeconds) || 45,
              index: clipsMade + 1,
              sessionSeconds: (startMs - recorderStartedAt) / 1000,
              source: `https://www.twitch.tv/${streamer.channel}`,
              score: verdict.score,
              trigger: verdict.trigger,
              sessionId,
            });
            clipsMade += 1;
            lastClipIndex = segment.index;
            ok(
              `Clip ${clipsMade} listo: ${entries.length} version(es) · ${entries[0].duration}s · ${entries[0].title}`,
            );
          } catch (err) {
            warn(`No pude montar el clip: ${err.message.split('\n')[0]}`);
          }
        }

        // Libera disco: guardo los ultimos 8 segmentos por si otro clip los necesita.
        for (const old of segments) {
          if (old.index < segment.index - 8) await fs.unlink(old.file).catch(() => {});
        }
      }

      if (clipsMade >= maxClips) {
        ok(`He sacado ${clipsMade} clips; cierro la sesion (maximo por sesion)`);
        break;
      }

      await sleep(3000);
    }
  } finally {
    stopRecorder();
    meter.stop();
    process.removeListener('SIGINT', stopRecorder);
    if (await fileExists(postsFile)) {
      const posts = (await readJson(postsFile, [])) || [];
      ok(`${posts.length} clips en ${path.relative(OUT_DIR, sessionOut).replace(/\\/g, '/')}`);
      info('Revísalos en la mesa: npm run review');
    } else {
      warn('Esta sesion no ha dado ningun clip');
    }
  }

  return { clips: clipsMade, sessionOut };
}

/**
 * Ensayo sin directo: parte un video local en segmentos y aplica el mismo
 * analisis de chat/volumen. Sirve para ajustar sensibilidad con calma.
 */
export async function simulateLive({
  streamer,
  file,
  segmentSeconds = 20,
  clipSeconds = 45,
  threshold = 1.3,
  maxClips = 3,
}) {
  const probed = await probe(file);
  if (!probed.duration) throw new Error('No pude leer la duracion del archivo');

  const sessionId = `prueba-${sessionStamp()}`;
  const sessionWork = await ensureDir(
    path.join(WORK_DIR, slugify(streamer.name), 'live', sessionId),
  );
  const segDir = await ensureDir(path.join(sessionWork, 'segments'));
  const sessionOut = await ensureDir(
    path.join(OUT_DIR, slugify(streamer.name), 'live', sessionId),
  );
  const postsFile = path.join(sessionOut, 'posts.json');
  const segSeconds = Math.max(10, Math.min(60, Number(segmentSeconds) || 20));

  header(`${streamer.name} · ensayo de directo`);
  info(
    `${path.basename(file)} · ${fmtTime(probed.duration)} · segmentos de ${segSeconds}s · sin chat`,
  );

  await run(FFMPEG, [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-c',
    'copy',
    '-f',
    'segment',
    '-segment_time',
    String(segSeconds),
    '-reset_timestamps',
    '1',
    '-segment_format',
    'mp4',
    path.join(segDir, 's_%05d.mp4'),
  ]);

  const segments = await listSegments(segDir);
  if (!segments.length) throw new Error('No pude partir el video en segmentos');

  const history = [];
  const byIndex = new Map();
  let clipsMade = 0;
  let lastClipIndex = -99;
  const minScore = Number(threshold) || 1.3;

  for (const segment of segments) {
    const startMs = segment.index * segSeconds * 1000;
    byIndex.set(segment.index, { file: segment.file, startMs });

    const loud = await loudnessStats(segment.file);
    const verdict = scoreSegment({
      loud,
      chatCount: 0,
      history,
      chatEnabled: false,
      minScore,
    });
    history.push({ chat: 0, loud: loud?.p90 ?? history.at(-1)?.loud ?? 0 });

    info(
      `seg ${segment.index} · vol ${loud ? loud.p90.toFixed(1) : '—'} LUFS ` +
        `(${verdict.loudDelta > 0 ? '+' : ''}${verdict.loudDelta}) · score ${verdict.score}` +
        `${verdict.hot ? ' · PICO' : ''}`,
    );

    if (verdict.hot && clipsMade < maxClips && segment.index >= lastClipIndex + 3) {
      const windowIdx = [segment.index - 2, segment.index - 1, segment.index, segment.index + 1]
        .filter((index) => byIndex.has(index));
      const parts = windowIdx.map((index) => ({
        ...byIndex.get(index),
        duration: segSeconds,
      }));

      try {
        const entries = await buildClip({
          cfg: streamer,
          sessionWork,
          sessionOut,
          postsFile,
          parts,
          peakMs: startMs + (segSeconds * 1000) / 2,
          clipSeconds: Number(clipSeconds) || 45,
          index: clipsMade + 1,
          sessionSeconds: (startMs - parts[0].startMs) / 1000,
          source: file,
          score: verdict.score,
          trigger: 'volumen',
          sessionId,
        });
        clipsMade += 1;
        lastClipIndex = segment.index;
        ok(`Clip ${clipsMade}: ${entries[0].title} (${entries[0].duration}s)`);
      } catch (err) {
        warn(`No pude montar el clip: ${err.message.split('\n')[0]}`);
      }
    }
  }

  if (!clipsMade) {
    warn('Ningun segmento supero el umbral. Baja --threshold (por ejemplo 1.1) y repite');
  } else {
    ok(`${clipsMade} clips de prueba en ${path.relative(OUT_DIR, sessionOut).replace(/\\/g, '/')}`);
    info('Revísalos en la mesa: npm run review');
  }
  return { clips: clipsMade, sessionOut };
}
