import fs from 'node:fs/promises';
import path from 'node:path';
import { downloadAudio, downloadSection, downloadVideo, latestVod, vodMeta } from './ingest.js';
import * as media from './media.js';
import { transcribeFile } from './asr/index.js';
import { buildCandidates, buildDescription, fallbackTitle, selectClips } from './analyze.js';
import { llmConfigured, rankWithLlm } from './llm.js';
import { renderVariants } from './variants.js';
import {
  OUT_DIR,
  ROOT,
  WORK_DIR,
  color,
  ensureDir,
  fileExists,
  fmtTime,
  header,
  info,
  ok,
  readJson,
  slugify,
  warn,
  writeJson,
} from './util.js';

/** Gancho corto que cabe en pantalla cuando no hay LLM que lo escriba. */
function makeHook(title) {
  const words = String(title || '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);
  let hook = '';
  for (const word of words) {
    if (`${hook} ${word}`.trim().length > 34) break;
    hook = `${hook} ${word}`.trim();
  }
  return (hook || words[0] || 'MIRA ESTO').toUpperCase();
}

async function resolveSource(cfg, { vodUrl, localFile }) {
  if (localFile) {
    const probed = await media.probe(localFile);
    return {
      kind: 'local',
      file: localFile,
      id: slugify(path.basename(localFile).replace(/\.[^.]+$/, ''), 40),
      title: path.basename(localFile),
      duration: probed.duration,
      hasAudio: probed.hasAudio,
    };
  }
  const meta = vodUrl ? vodMeta(vodUrl) : await latestVod(cfg);
  return {
    kind: 'remote',
    url: meta.url,
    id: meta.id,
    title: meta.title,
    duration: meta.duration,
    hasAudio: true,
  };
}

async function ensureWav(ref, workDir, force) {
  const wavFile = path.join(workDir, 'audio.wav');
  if (!force && (await fileExists(wavFile))) return wavFile;

  if (ref.kind === 'local') {
    info(`Extrayendo audio de ${path.basename(ref.file)}`);
    await media.extractAudio(ref.file, wavFile);
  } else {
    const audio = await downloadAudio(ref.url, workDir);
    await media.extractAudio(audio, wavFile);
  }
  return wavFile;
}

async function loadTranscript(wavFile, workDir, cfg, force) {
  const file = path.join(workDir, 'transcript.json');
  if (!force) {
    const cached = await readJson(file);
    if (cached?.words?.length) {
      info(`Reutilizando transcripcion (${cached.words.length} palabras)`);
      return cached;
    }
  }
  const transcript = await transcribeFile(wavFile, {
    language: cfg.language,
    cacheDir: path.join(workDir, 'asr'),
  });
  await writeJson(file, transcript);
  ok(`Transcripcion lista: ${transcript.words.length} palabras · ${fmtTime(transcript.duration)}`);
  return transcript;
}

async function loadHighlights({ cfg, transcript, loudness, workDir, count, useLlm, force }) {
  const file = path.join(workDir, 'highlights.json');
  if (!force) {
    const cached = await readJson(file);
    if (Array.isArray(cached) && cached.length) {
      info(`Reutilizando ${cached.length} highlights ya elegidos`);
      return cached.slice(0, count);
    }
  }

  const candidates = buildCandidates({ transcript, loudness, cfg });
  if (!candidates.length) throw new Error('No se encontraron momentos candidatos');
  info(`${candidates.length} momentos candidatos`);

  let ranked = candidates;
  if (useLlm && llmConfigured()) {
    try {
      ranked = await rankWithLlm(candidates, {
        cfg,
        count: Math.min(24, count * 3),
        language: cfg.language,
      });
      ok('El LLM ha puntuado y titulado los momentos');
    } catch (err) {
      warn(`El LLM fallo (${err.message.split('\n')[0]}). Sigo con la heuristica`);
    }
  } else if (useLlm) {
    warn('Sin LLM (LLM_API_KEY + LLM_MODEL). Puntuando solo con audio y palabras de hype');
  }

  const picks = selectClips(ranked, { count, minGap: (cfg.clipSeconds || 45) * 0.8 });
  const highlights = picks.map((clip) => {
    const title = clip.title || fallbackTitle(clip);
    return {
      start: clip.start,
      end: clip.end,
      score: clip.score,
      title,
      hook: clip.hook || makeHook(title),
      reason: clip.reason || null,
      features: clip.features || null,
    };
  });

  await writeJson(file, highlights);
  return highlights;
}

export async function runForStreamer({
  streamer,
  vodUrl = null,
  localFile = null,
  clipCount = null,
  force = false,
  useLlm = true,
  keepSegments = false,
  language = null,
  dubLanguage = null,
}) {
  const cfg = language ? { ...streamer, language } : streamer;
  header(`${cfg.name} · ${cfg.platform} · formato ${cfg.layout}`);

  const ref = await resolveSource(cfg, { vodUrl, localFile });
  const workDir = await ensureDir(path.join(WORK_DIR, slugify(cfg.name), ref.id));
  const outDir = await ensureDir(path.join(OUT_DIR, slugify(cfg.name), ref.id));

  info(`Fuente: ${ref.kind === 'local' ? ref.title : ref.url}`);
  if (ref.duration) info(`Duracion: ${fmtTime(ref.duration)}`);

  const wavFile = await ensureWav(ref, workDir, force);
  const transcript = await loadTranscript(wavFile, workDir, cfg, force);

  const loudFile = path.join(workDir, 'loudness.json');
  let loudness = force ? null : await readJson(loudFile);
  if (!loudness?.values?.length) {
    loudness = await media.loudnessCurve(wavFile);
    if (loudness) await writeJson(loudFile, loudness);
    else warn('No pude medir el volumen; uso solo texto y hype');
  }

  const count = Number(clipCount) || Number(cfg.clipsPerVod) || 3;
  const highlights = await loadHighlights({
    cfg,
    transcript,
    loudness,
    workDir,
    count,
    useLlm,
    force,
  });

  // Twitch y Kick sirven HLS: no se puede saltar a un minuto sin bajar todo lo
  // anterior. Ahi bajamos el video una vez; en YouTube si usamos secciones.
  const mode = String(cfg.downloadMode || 'auto').toLowerCase();
  const platform = String(cfg.platform || '').toLowerCase();
  const useSections =
    ref.kind === 'remote' &&
    (mode === 'section' || (mode === 'auto' && platform === 'youtube'));

  let fullVideo = null;
  if (ref.kind === 'remote' && !useSections) {
    const cached = (await fs.readdir(workDir)).find(
      (f) => f.startsWith('video.') && !f.endsWith('.part'),
    );
    if (cached && !force) {
      fullVideo = path.join(workDir, cached);
      info(`Reutilizando video descargado (${cached})`);
    } else {
      fullVideo = await downloadVideo(ref.url, workDir, Number(cfg.maxHeight) || 720);
    }
    const probed = await media.probe(fullVideo);
    ref.hasAudio = probed.hasAudio;
    if (!ref.duration) ref.duration = probed.duration;
  }

  const posts = [];
  const segments = [];

  for (let i = 0; i < highlights.length; i += 1) {
    const clip = highlights[i];
    const n = String(i + 1).padStart(2, '0');
    const duration = Math.max(3, clip.end - clip.start);

    process.stdout.write(
      `\r${color.dim(`[${i + 1}/${highlights.length}]`)} ${clip.title.slice(0, 48)}…          `,
    );

    const variants = await renderVariants({
      cfg,
      transcript,
      title: clip.title,
      clipStart: clip.start,
      duration,
      workDir,
      outDir,
      index: i + 1,
      hasAudio: ref.hasAudio,
      force,
      prepareSource: async () => {
        if (ref.kind === 'local' || fullVideo) {
          return { sourceFile: fullVideo || ref.file, seek: clip.start };
        }
        const dlStart = Math.max(0, Math.floor(clip.start - 2));
        const segFile = path.join(workDir, `seg_${n}.mp4`);
        await downloadSection(ref.url, clip.start - 2, clip.end + 2, segFile, cfg.maxHeight);
        segments.push(segFile);
        return { sourceFile: segFile, seek: clip.start - dlStart };
      },
    });

    for (const variant of variants) {
      posts.push({
        n: variant.n,
        language: variant.language,
        file: path.relative(ROOT, variant.file).replace(/\\/g, '/'),
        poster: path.relative(ROOT, variant.poster).replace(/\\/g, '/'),
        title: variant.title,
        hook: clip.hook,
        description: buildDescription({
          title: variant.title,
          streamer: cfg,
          hashtags: cfg.hashtags,
          start: clip.start,
        }),
        hashtags: cfg.hashtags,
        start: Number(clip.start.toFixed(2)),
        // La duracion real puede ser menor: variants recorta el silencio final.
        end: Number((clip.start + (variant.duration ?? duration)).toFixed(2)),
        duration: Number((variant.duration ?? duration).toFixed(2)),
        score: clip.score,
        reason: clip.reason,
        dubbedTo: variant.dubbed ? variant.language : null,
      });
    }
  }
  process.stdout.write('\r' + ' '.repeat(80) + '\r');

  const postsFile = path.join(outDir, 'posts.json');
  await writeJson(postsFile, posts);
  await writeJson(path.join(workDir, 'state.json'), {
    streamer: cfg.name,
    source: ref.kind === 'local' ? ref.file : ref.url,
    clips: posts.length,
    finishedAt: new Date().toISOString(),
  });

  await writeReport({ cfg, ref, transcript, outDir, posts });

  if (!keepSegments) {
    const tempFiles = [...segments, ...(fullVideo ? [fullVideo] : []), wavFile];
    for (const file of tempFiles) {
      try {
        await fs.unlink(file);
      } catch {
        /* si esta en uso, lo dejamos */
      }
    }
  }

  const clipVersions = new Set(posts.map((post) => String(post.n).split('_')[0])).size;
  ok(`${clipVersions} clips (${posts.length} versiones) en ${path.relative(ROOT, outDir)}`);
  for (const post of posts) {
    const score = post.score != null ? post.score.toFixed(2) : '—';
    console.log(
      `  ${color.dim(post.n)} ${post.title}  ${color.dim(`(${post.duration.toFixed(0)}s · score ${score})`)}`,
    );
    console.log(`     ${color.dim(post.file)}`);
  }
  console.log(`  ${color.dim(`Metadatos: ${path.relative(ROOT, postsFile).replace(/\\/g, '/')}`)}`);

  return { outDir, posts, transcript };
}

async function writeReport({ cfg, ref, transcript, outDir, posts }) {
  const lines = [
    `# ${cfg.name} — ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
    '',
    `- Fuente: ${ref.kind === 'local' ? ref.title : ref.url}`,
    `- Duracion analizada: ${fmtTime(transcript.duration)}`,
    `- Palabras transcritas: ${transcript.words.length}`,
    `- Idioma: ${cfg.language} · formato: ${cfg.layout} · clips: ${posts.length}`,
    '',
    '| # | Titulo | Inicio | Duracion | Score |',
    '| - | ------ | ------ | -------- | ----- |',
    ...posts.map(
      (p) => `| ${p.n} | ${p.title.replace(/\|/g, '/')} | ${fmtTime(p.start)} | ${p.duration.toFixed(0)}s | ${Number(p.score).toFixed(2)} |`,
    ),
    '',
    '## Ganchos',
    ...posts.map((p) => `- ${p.n}: ${p.hook}`),
    '',
  ];
  const fs = await import('node:fs/promises');
  await fs.writeFile(path.join(outDir, 'report.md'), lines.join('\n'), 'utf8');
}
