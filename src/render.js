import fs from 'node:fs/promises';
import path from 'node:path';
import { FFMPEG, hasFilter } from './media.js';
import { ROOT, ensureDir, fileExists, run } from './util.js';
import { writeAss, writeCardAss, writeDrawtext, writeTitleCard } from './subtitles.js';
import { FRAME } from './frame.js';

const FONT_CANDIDATES = [
  'C:/Windows/Fonts/arialbd.ttf',
  'C:/Windows/Fonts/arial.ttf',
  'C:/Windows/Fonts/segoeuib.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
];

async function prepareFont(dir) {
  for (const candidate of FONT_CANDIDATES) {
    if (await fileExists(candidate)) {
      await fs.copyFile(candidate, path.join(dir, 'font.ttf'));
      return true;
    }
  }
  return false;
}

/** Copia las tipografias del proyecto al directorio de trabajo para libass. */
async function prepareCaptionFonts(dir) {
  const src = path.join(ROOT, 'assets', 'fonts');
  const files = await fs.readdir(src).catch(() => []);
  if (!files.length) return null;

  const out = path.join(dir, 'fonts');
  await ensureDir(out);
  for (const name of files) {
    await fs.copyFile(path.join(src, name), path.join(out, name)).catch(() => {});
  }
  return 'fonts';
}

function baseGraph(layout, src = '[0:v]') {
  const { width: W, height: H, bandY: BAND_Y, bandHeight: BAND_H } = FRAME;
  if (layout === 'crop') {
    return [`${src}scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}[base]`];
  }
  // Cartel: fondo negro, titular arriba y la jugada en una franja horizontal.
  // Sin segunda camara: el hueco de abajo queda negro y ahi van los subtitulos.
  if (layout === 'black') {
    const sinSubtitulos = 'crop=iw:trunc(ih*0.80/2)*2:0:0';
    return [
      `${src}${sinSubtitulos},scale=${W}:${BAND_H}:force_original_aspect_ratio=decrease,setsar=1,pad=${W}:${H}:(ow-iw)/2:${BAND_Y}:color=black[base]`,
    ];
  }
  // Muchos clips ya traen subtitulos quemados en la parte de abajo del original
  // (los del juego o los del propio streamer). Se recortaba solo 90 px y aun
  // asomaba media linea. Medido sobre clips reales, la linea mas alta empieza a
  // un 17 % del borde inferior, asi que se quita el 20 % de abajo: fuera la linea
  // entera y nunca sale duplicada junto a la nuestra.
  const sinSubtitulos = 'crop=iw:trunc(ih*0.80/2)*2:0:0';
  return [
    `${src}split=2[bg][fg]`,
    `[bg]${sinSubtitulos},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=26,eq=brightness=-0.16:saturation=0.92[bgb]`,
    `[fg]${sinSubtitulos},scale=${W}:-2[fgs]`,
    `[bgb][fgs]overlay=(W-w)/2:${BAND_Y}[base]`,
  ];
}

/**
 * Corta, reencuadra a 4:3 (1440x1080), quema subtitulos y normaliza el audio.
 * Un solo pase de ffmpeg: rapido y sin archivos intermedios gigantes.
 */
export async function renderClip({
  source,
  seek,
  clipStart = seek,
  duration,
  dir,
  words,
  hook,
  layout = 'blur',
  captions = true,
  captionStyle = 'karaoke',
  cardTitle = null,
  cardStreamer = null,
  cardHighlights = [],
  subLines = [],
  dubWav = null,
  dubVolume = 0.18,
  hasAudio = true,
  outFile,
  // Zona a tapar por contenido explicito, en coordenadas 0..1 del video
  // original. Se borra solo ese rectangulo; el resto del clip se ve nitido.
  privacyBlur = null,
}) {
  await ensureDir(dir);
  const graph = [];
  let srcLabel = '[0:v]';
  if (privacyBlur) {
    const { x = 0.2, y = 0.2, w = 0.5, h = 0.6, sigma = 22 } = privacyBlur;
    const cw = `floor(iw*${w}/2)*2`;
    const ch = `floor(ih*${h}/2)*2`;
    const cx = `floor(iw*${x}/2)*2`;
    const cy = `floor(ih*${y}/2)*2`;
    graph.push('[0:v]split=2[pvA][pvB]');
    graph.push(`[pvB]crop=${cw}:${ch}:${cx}:${cy},boxblur=${sigma}:2[pvBz]`);
    graph.push(`[pvA][pvBz]overlay=W*${x}:H*${y}[srcpv]`);
    srcLabel = '[srcpv]';
  }
  graph.push(...baseGraph(layout, srcLabel));

  // CLIPS_CAPTION_MODE permite forzar 'ass' o 'drawtext' si el ffmpeg del sistema
  // trae uno de los dos filtros capado.
  const forced = String(process.env.CLIPS_CAPTION_MODE || '').toLowerCase();
  let captionFilter = null;

  const wantsCard = captionStyle === 'card' && cardTitle;
  if (captions && wantsCard) {
    await writeTitleCard(dir, {
      title: cardTitle,
      streamer: cardStreamer,
      duration,
      highlights: cardHighlights,
      lines: subLines,
    });
    captionFilter = 'ass';
  } else if (captions && words?.length) {
    if (forced === 'ass' || (!forced && (await hasFilter('ass')))) {
      await writeAss(dir, { words, start: clipStart, end: clipStart + duration, hook, duration });
      captionFilter = 'ass';
    } else if (forced === 'drawtext' || (!forced && (await hasFilter('drawtext')))) {
      if (await prepareFont(dir)) {
        const events = await writeDrawtext(dir, {
          words,
          start: clipStart,
          end: clipStart + duration,
          hook,
          duration,
        });
        const chain = events.map((event, i) => {
          const last = i === events.length - 1;
          const label = last ? '[v]' : `[v${i}]`;
          const input = i === 0 ? '[base]' : `[v${i - 1}]`;
          const size = event.kind === 'hook' ? 46 : 58;
          // Arriba y abajo, en las franjas desenfocadas (el video nitido va de
          // FRAME.bandY a bandY + bandHeight).
          const y = event.kind === 'hook' ? '26' : 'h-100';
          return `${input}drawtext=fontfile=font.ttf:textfile=${event.file}:fontcolor=white:fontsize=${size}:borderw=7:bordercolor=black:x=(w-text_w)/2:y=${y}:enable='between(t\\,${event.start.toFixed(2)}\\,${event.end.toFixed(2)})'${label}`;
        });
        graph.push(...chain);
        captionFilter = chain.length ? 'chained' : null;
      }
    }
  }

  if (captionFilter === 'ass') {
    const fontsDir = await prepareCaptionFonts(dir);
    graph.push(`[base]ass=captions.ass${fontsDir ? `:fontsdir=${fontsDir}` : ''}[v]`);
  } else if (!captionFilter) {
    graph.push('[base]null[v]');
  }

  if (dubWav && hasAudio) {
    // Voz doblada por encima, sonido del juego de fondo.
    graph.push(`[0:a]volume=${Number(dubVolume).toFixed(2)}[orig]`);
    graph.push('[1:a]volume=1.0[dub]');
    graph.push(
      '[orig][dub]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]',
    );
  } else if (dubWav) {
    graph.push('[1:a]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]');
  } else if (hasAudio) {
    graph.push('[0:a]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]');
  }

  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-ss',
    String(Math.max(0, seek)),
    '-t',
    String(Math.max(0.5, duration)),
    '-i',
    source,
  ];
  if (dubWav) args.push('-i', dubWav);
  args.push(
    '-filter_complex',
    graph.join(';'),
    '-map',
    '[v]',
  );
  if (hasAudio || dubWav) args.push('-map', '[a]');

  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '19',
    '-pix_fmt',
    'yuv420p',
    '-r',
    '30',
    '-movflags',
    '+faststart',
  );
  if (hasAudio || dubWav) args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
  args.push(outFile);

  await run(FFMPEG, args, { cwd: dir });
  return outFile;
}
