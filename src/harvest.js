import fs from 'node:fs/promises';
import path from 'node:path';
import { sharpenTitle } from './analyze.js';
import { resolveStreamer } from './config.js';
import { transcribeFile } from './asr/index.js';
import { isScreamTranscript, screamTranscript } from './asr/scream.js';
import { ffmpegLocation, resolveYtdlp } from './ingest.js';
import { extractAudio, probe } from './media.js';
import { fetchClips, twitchConfigured } from './twitch.js';
import { scoreViral } from './viral.js';
import { needsTranscript, renderVariants } from './variants.js';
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
  slugify,
  warn,
  writeJson,
} from './util.js';

async function downloadClip(clip, dir) {
  const bin = await resolveYtdlp();
  const outFile = path.join(dir, 'clip.mp4');
  if (await fileExists(outFile)) return outFile;

  info(`Descargando clip ${clip.slug || clip.id}`);
  await run(bin, [
    '--no-warnings',
    '--no-playlist',
    '--ffmpeg-location',
    await ffmpegLocation(),
    '-f',
    'bv*[height<=1080]+ba/b',
    '--merge-output-format',
    'mp4',
    '-o',
    outFile,
    clip.url,
  ]);

  if (await fileExists(outFile)) return outFile;
  const files = await fs.readdir(dir);
  const found = files.find((f) => f.startsWith('clip.') && !f.endsWith('.part'));
  if (!found) throw new Error('yt-dlp no dejo el archivo del clip');
  return path.join(dir, found);
}

/**
 * Transcribe un clip, pero primero escucha solo el principio: si lo que hay
 * son gritos (Whisper devuelve la misma palabra en bucle), se corta ahi y el
 * clip queda marcado como `gritos` en vez de seguir minutos transcribiendo
 * ruido y sacar un titulo inventado.
 */
async function transcribeClip(video, dir, cfg) {
  const cacheFile = path.join(dir, 'transcript.json');
  const cached = await readJson(cacheFile);
  if (cached?.words?.length || cached?.screams) return cached;

  const probed = await probe(video);
  const duration = Number(probed.duration) || 0;
  const probeSeconds = Math.min(Number(cfg.asrProbeSeconds) || 8, duration || 8);
  const wav = path.join(dir, 'audio.wav');

  // La escucha corta sirve de transcripcion entera en clips de pocos segundos.
  const probeCoversWholeClip = duration > 0 && duration <= probeSeconds + 1.5;
  const probeWav = path.join(dir, 'probe.wav');
  if (!(await fileExists(probeWav))) {
    await extractAudio(video, probeWav, { seconds: probeSeconds });
  }
  const heard = await transcribeFile(probeWav, {
    language: cfg.language,
    cacheDir: path.join(dir, 'asr-probe'),
  });

  if (isScreamTranscript(heard)) {
    warn(`${path.basename(dir)}: solo gritos ("${heard.text.slice(0, 60)}"); no se transcribe mas`);
    const transcript = screamTranscript(heard, duration);
    await writeJson(cacheFile, transcript);
    return transcript;
  }

  if (probeCoversWholeClip) {
    const transcript = { ...heard, duration };
    await writeJson(cacheFile, transcript);
    return transcript;
  }

  if (!(await fileExists(wav))) await extractAudio(video, wav);

  const transcript = await transcribeFile(wav, {
    language: cfg.language,
    cacheDir: path.join(dir, 'asr'),
  });
  await writeJson(cacheFile, transcript);
  return transcript;
}

/**
 * Procesa clips sueltos de un streamer: descarga, reencuadra 4:3, quema la
 * tarjeta con el titulo del clip (ya escrito por la comunidad) y deja el clip
 * listo en output/ para revisarlo. Sin duplicados: recuerda los ids vistos.
 */
export async function harvestStreamer({
  streamer,
  localFile = null,
  localTitle = null,
  sinceHours = null,
  maxClips = null,
  force = false,
  dubLanguage = null,
  language = null,
  only = null,
}) {
  const base = language ? { ...streamer, language } : streamer;
  // --dub X equivale a "original + X" solo para esta pasada.
  const cfg = dubLanguage ? { ...base, languages: ['original', dubLanguage] } : base;
  const clipCfg = cfg.clips || {};
  const max = Number(maxClips) || Number(clipCfg.maxPerRun) || 3;
  const since = Number(sinceHours) || Number(clipCfg.sinceHours) || 24;
  const minViews = Number(clipCfg.minViews) || 0;
  // Liston de traccion real (23/11): un clip que lleva horas y no ha corrido no
  // es un clip bueno aunque la transcripcion tenga risas. Se mide en visitas
  // por hora, que es lo unico que no premia a los viejos por acumulacion.
  const minViewsPerHour = Number(clipCfg.minViewsPerHour) || 0;
  // --only id1,id2: montar exactamente los clips que ha elegido una persona
  // (o el propio agente) tras ver la lista de `shortlist`. Sin filtros ni
  // liston viral: la eleccion ya esta hecha.
  const onlyIds = only
    ? new Set(
        String(only)
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean),
      )
    : null;
  // Se descargan y transcriben mas clips de los que se van a montar: sin grupo
  // con el que comparar no hay forma de quedarse con los buenos.
  const poolSize = Math.max(max, Math.min(12, Number(clipCfg.pool) || max * 2));
  const minViral = Number(clipCfg.minViral) || 0;

  header(`${cfg.name} · clips · ultimas ${since} h`);

  const stateDir = path.join(WORK_DIR, slugify(cfg.name), 'clips');
  const stateFile = path.join(stateDir, 'state.json');
  const state = (await readJson(stateFile, { seen: [] })) || { seen: [] };
  const seen = new Set(Array.isArray(state.seen) ? state.seen : []);

  let candidates = [];

  if (localFile) {
    const probed = await probe(localFile);
    candidates = [
      {
        id: slugify(path.basename(localFile).replace(/\.[^.]+$/, ''), 40),
        url: null,
        localFile,
        title: localTitle || path.basename(localFile),
        duration: probed.duration,
        views: 0,
        creator: null,
        createdAt: null,
      },
    ];
  } else {
    if (!twitchConfigured()) {
      throw new Error(
        'Necesito TWITCH_CLIENT_ID y TWITCH_CLIENT_SECRET en el .env (gratis en dev.twitch.tv). ' +
          'Mientras tanto puedes probar con --file.',
      );
    }
    // Pedimos el maximo que da Twitch y ordenamos aqui por fecha: si solo
    // pidieramos unos pocos, elegiriamos entre los mas vistos (los viejos).
    // Se pide de sobra (25 clips, que son 75 de Twitch) para poder elegir por
    // visitas/hora y no quedarse solo con los tres ultimos que hayan subido.
    const clips = await fetchClips(cfg, {
      sinceHours: since,
      max: onlyIds ? 40 : Math.max(poolSize, 25),
    });
    const vph = (clip) => {
      const created = Date.parse(clip.createdAt || '');
      if (!created) return 0;
      return clip.views / Math.max(0.2, (Date.now() - created) / 3_600_000);
    };
    const passing = clips.filter((clip) => {
      if (onlyIds) return onlyIds.has(clip.id);
      if (clip.views < minViews || (!force && seen.has(clip.id))) return false;
      return !minViewsPerHour || vph(clip) >= minViewsPerHour;
    });
    if (minViewsPerHour && !onlyIds) {
      const unseen = clips.filter((clip) => !seen.has(clip.id) && clip.views >= minViews);
      if (unseen.length && !passing.length) {
        const best = unseen.reduce((a, b) => (vph(b) > vph(a) ? b : a));
        warn(
          `Ningun clip llega a ${minViewsPerHour} visitas/hora (el mejor sin ver: ${Math.round(vph(best))}/h · ${best.title})`,
        );
      }
    }
    candidates = (minViewsPerHour ? passing.sort((a, b) => vph(b) - vph(a)) : passing).slice(
      0,
      onlyIds ? onlyIds.size : poolSize,
    );

    if (!candidates.length) {
      ok(`Sin clips nuevos (${clips.length} vistos, ninguno pendiente)`);
      return { processed: 0, clips: [] };
    }
  }

  // Fase 1: descargar y transcribir el grupo entero y puntuar cada clip con la
  // receta viral (risas, sustos, absurdeces, caos de GTA, visitas por hora).
  const pool = [];
  for (const clip of candidates) {
    const workDir = await ensureDir(path.join(stateDir, clip.id));
    try {
      const video = clip.localFile || (await downloadClip(clip, workDir));
      const probed = await probe(video);
      const duration = Math.min(
        probed.duration || clip.duration || 30,
        Number(cfg.maxClipSeconds) || 60,
      );

      // Un clip de 11 s no da tiempo ni a que pase algo: fuera antes de gastar
      // transcripcion y render.
      const minSeconds = Number(cfg.minClipSeconds) || 0;
      if (minSeconds && duration < minSeconds) {
        warn(`${clip.id}: ${Math.round(duration)}s, por debajo de ${minSeconds}s; descartado`);
        if (!localFile) seen.add(clip.id);
        continue;
      }

      const sourceLang = cfg.language || 'es';
      let transcript = null;
      // Los subtitulos necesitan transcripcion aunque no haya que doblar nada:
      // sin esto un streamer espanol salia sin subtitulos.
      if (cfg.captions !== false || needsTranscript(cfg, sourceLang)) {
        transcript = await transcribeClip(video, workDir, cfg);
      }

      const viral = scoreViral({
        title: clip.title,
        transcript,
        duration,
        views: clip.views,
        createdAt: clip.createdAt,
      });
      info(`${viral.score.toFixed(1)}/10 · ${clip.title} · ${viral.reason}`);
      pool.push({ clip, workDir, video, probed, duration, transcript, viral });
      // Se marca visto aunque no se monte: ya se ha descargado y escuchado, no
      // tiene sentido repetirlo en la siguiente pasada.
      if (!localFile) seen.add(clip.id);
    } catch (err) {
      warn(`Clip ${clip.id}: ${err.message.split('\n')[0]}`);
    }
  }

  const candidatesScored = [...pool].sort((a, b) => b.viral.score - a.viral.score);
  const threshold = onlyIds ? 0 : minViral;
  const chosen = candidatesScored
    .filter((item) => !threshold || item.viral.score >= threshold)
    .slice(0, onlyIds ? onlyIds.size : max);

  for (const item of candidatesScored) {
    if (chosen.includes(item)) continue;
    warn(`Fuera (${item.viral.score}/10): ${item.clip.title} · ${item.viral.reason}`);
  }

  if (!chosen.length) {
    if (pool.length) warn(`Ningun clip llega al liston viral (${minViral}/10)`);
    if (!localFile) await writeJson(stateFile, { seen: [...seen], lastRun: new Date().toISOString() });
    return { processed: 0, clips: [] };
  }

  // Fase 2: montar solo los elegidos, de mas viral a menos.
  const posts = [];
  let clipsDone = 0;

  for (const { clip, workDir, video, probed, duration, transcript, viral } of chosen) {
    const outDir = await ensureDir(path.join(OUT_DIR, slugify(cfg.name), 'clips', clip.id));

    try {
      // Titulos como "asdasd" no dicen nada: se sustituyen por la frase del clip.
      const title = sharpenTitle(clip.title, { transcript, cfg });

      const variants = await renderVariants({
        cfg,
        transcript,
        title,
        sourceFile: video,
        seek: 0,
        clipStart: 0,
        duration,
        workDir,
        outDir,
        index: 1,
        hasAudio: probed.hasAudio,
        force,
      });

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
          `${cfg.name} · GTA 6${clip.creator ? ` · clip de ${clip.creator}` : ''}`,
          clip.url ? `Original: ${clip.url}` : '',
          '',
          (cfg.hashtags || []).join(' '),
        ]
          .filter((line) => line !== undefined)
          .join('\n'),
        hashtags: cfg.hashtags,
        start: 0,
        end: Number(duration.toFixed(2)),
        duration: Number(duration.toFixed(2)),
        score: viral.score,
        viralScore: viral.score,
        viralTags: viral.tags,
        viralReason: viral.reason,
        status: 'pending',
        source: clip.url,
        creator: clip.creator,
        views: clip.views,
        dubbedTo: variant.dubbed ? variant.language : null,
        processedAt: new Date().toISOString(),
      }));

      await writeJson(path.join(outDir, 'posts.json'), entries);
      posts.push(...entries);
      clipsDone += 1;

      ok(
        `${clip.title} → ${entries.length} versiones · ${fmtTime(duration)} · ${viral.score}/10`,
      );
    } catch (err) {
      warn(`Clip ${clip.id}: ${err.message.split('\n')[0]}`);
    }
  }

  if (!localFile) {
    await writeJson(stateFile, { seen: [...seen], lastRun: new Date().toISOString() });
  }

  return { processed: clipsDone, clips: posts };
}

/**
 * Lista de candidatos para elegirlos a mano (o que los elija el agente).
 * Descarga y escucha los clips, pero NO monta nada: deja el texto de cada uno
 * y una nota viral en work/<streamer>/shortlist.json para decidir con criterio.
 */
export async function shortlistStreamer({ streamer, sinceHours = null, pool = 8, ids = null }) {
  const onlyIds = ids
    ? new Set(
        String(ids)
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean),
      )
    : null;
  const clipCfg = streamer.clips || {};
  const since = Number(sinceHours) || Number(clipCfg.sinceHours) || 24;
  const size = Math.max(1, Math.min(20, Number(pool) || 8));
  const minSeconds = Number(streamer.minClipSeconds) || 15;

  header(`${streamer.name} · candidatos · ultimas ${since} h`);
  if (!twitchConfigured()) {
    throw new Error('Necesito TWITCH_CLIENT_ID y TWITCH_CLIENT_SECRET en el .env');
  }

  const clips = await fetchClips(streamer, { sinceHours: since, max: onlyIds ? 100 : size * 4 });
  const wanted = onlyIds ? clips.filter((clip) => onlyIds.has(clip.id)) : clips;
  if (!wanted.length) {
    ok('Twitch no tiene clips en esa ventana');
    return { candidates: [] };
  }

  const stateDir = await ensureDir(path.join(WORK_DIR, slugify(streamer.name), 'clips'));
  const candidates = [];

  for (const clip of wanted.slice(0, onlyIds ? onlyIds.size : size)) {
    const workDir = await ensureDir(path.join(stateDir, clip.id));
    try {
      const video = await downloadClip(clip, workDir);
      const probed = await probe(video);
      const duration = Number(probed.duration) || clip.duration || 0;
      if (duration < minSeconds) {
        warn(`${clip.id}: ${Math.round(duration)}s, por debajo de ${minSeconds}s; fuera`);
        continue;
      }

      const transcript = await transcribeClip(video, workDir, streamer);
      const viral = scoreViral({
        title: clip.title,
        transcript,
        duration,
        views: clip.views,
        createdAt: clip.createdAt,
      });

      candidates.push({
        id: clip.id,
        title: clip.title,
        url: clip.url,
        creator: clip.creator,
        createdAt: clip.createdAt,
        views: clip.views,
        duration: Number(duration.toFixed(1)),
        score: viral.score,
        tags: viral.tags,
        reason: viral.reason,
        text: transcript?.text || '',
      });
      info(`${viral.score.toFixed(1)}/10 · ${clip.title}`);
    } catch (err) {
      warn(`Clip ${clip.id}: ${err.message.split('\n')[0]}`);
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  const outFile = path.join(WORK_DIR, slugify(streamer.name), 'shortlist.json');
  await writeJson(outFile, {
    streamer: streamer.name,
    sinceHours: since,
    createdAt: new Date().toISOString(),
    candidates,
  });

  console.log('');
  candidates.forEach((clip, i) => {
    console.log(`${i + 1}. [${clip.score.toFixed(1)}/10] ${clip.title}`);
    console.log(`   ${clip.views} visitas · ${Math.round(clip.duration)}s · id ${clip.id}`);
    console.log(`   ${clip.reason}`);
    console.log(`   "${String(clip.text).replace(/\s+/g, ' ').slice(0, 400)}"`);
    console.log('');
  });

  ok(`Lista en ${path.relative(ROOT, outFile).replace(/\\/g, '/')} (nada montado todavia)`);
  return { candidates, file: outFile };
}

/** Bucle del robot: cosecha, espera, repite. Pensado para dejarlo corriendo. */
export async function runWorker({ roster, intervalMinutes = 30, once = false, publish = null, ...opts }) {
  const interval = Math.max(5, Number(intervalMinutes) || 30);
  let total = 0;

  for (;;) {
    for (const streamer of roster.streamers) {
      try {
        // resolveStreamer aplica los defaults (idioma, hashtags, minViews):
        // sin esto el robot se saltaba la configuracion y sacaba versiones en ingles.
        const result = await harvestStreamer({
          streamer: roster.streamers.length
            ? resolveStreamer(roster, streamer.name)
            : opts.streamer,
          ...opts,
        });
        total += result.processed;
      } catch (err) {
        warn(`${streamer.name}: ${err.message.split('\n')[0]}`);
      }
    }

    if (publish) {
      try {
        const { publishApproved } = await import('./publish.js');
        await publishApproved({
          limit: Number(publish.limit) || 3,
          privacy: publish.privacy || 'public',
          perDay: Number(publish.perDay) || 0,
          minGapMinutes: Number(publish.minGapMinutes) || 0,
          windows: publish.windows || [],
        });
      } catch (err) {
        warn(`Publicacion: ${err.message.split('\n')[0]}`);
      }
    }

    ok(`${total} clips nuevos en total`);
    if (once) return { total };

    info(`Siguiente pasada en ${interval} minutos (Ctrl+C para parar)`);
    await new Promise((resolve) => setTimeout(resolve, interval * 60_000));
  }
}
