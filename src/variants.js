import path from 'node:path';
import { buildDub, transcriptLines, translateLines } from './dub.js';
import { posterFrame } from './media.js';
import { renderClip } from './render.js';
import { captionLines } from './subtitles.js';
import { translateText } from './translate.js';
import { fileExists, slugify, warn } from './util.js';

/**
 * Idiomas de salida. "original" se resuelve al idioma del audio del clip,
 * asi la misma config sirve para streamers en ingles y en espanol.
 */
export function targetLanguages(cfg, sourceLang) {
  const base = String(sourceLang || cfg.language || 'es').toLowerCase();
  const raw = Array.isArray(cfg.languages) && cfg.languages.length ? cfg.languages : ['original'];

  const resolved = raw.map((lang) => {
    const value = String(lang).toLowerCase();
    return value === 'original' ? base : value;
  });

  return [...new Set(resolved)];
}

/** ¿Hace falta transcribir para poder doblar a alguno de los idiomas pedidos? */
export function needsTranscript(cfg, sourceLang) {
  const base = String(sourceLang || cfg.language || 'es').split('-')[0];
  return targetLanguages(cfg, sourceLang).some((lang) => lang.split('-')[0] !== base);
}

/**
 * Corta un bloque de subtitulo en trozos de pocas palabras repartiendo el
 * tiempo segun lo que ocupa cada trozo. Un parrafo de 12 palabras no se lee.
 */
function splitBlocks(lines, maxWords = 4) {
  const out = [];
  for (const line of lines || []) {
    const words = String(line.text || '')
      .split(/\s+/)
      .filter(Boolean);
    if (!words.length) continue;

    const groups = [];
    for (let i = 0; i < words.length; i += maxWords) {
      groups.push(words.slice(i, i + maxWords).join(' '));
    }

    const from = Math.max(0, Number(line.start) || 0);
    const to = Math.max(from + 0.4, Number(line.end) || 0);
    const totalChars = groups.reduce((acc, group) => acc + group.length, 0) || 1;
    let cursor = from;
    for (const group of groups) {
      const share = group.length / totalChars;
      const start = cursor;
      cursor = Math.min(to, cursor + (to - from) * share);
      out.push({ text: group, start, end: Math.max(start + 0.35, cursor) });
    }
  }
  return out;
}

/** Subtitulos cortos y con tiempos reales, por palabras cuando los hay. */
export function buildSubLines({ transcript, clipStart, clipDuration, dubLines, translatedLines }) {
  if (dubLines) return splitBlocks(dubLines);
  if (translatedLines) return splitBlocks(translatedLines);

  const words = (transcript?.words || [])
    .filter((w) => w.end > clipStart && w.start < clipStart + clipDuration)
    .map((w) => ({
      text: w.text,
      start: Math.max(0, w.start - clipStart),
      end: Math.max(0, Math.min(clipStart + clipDuration, w.end) - clipStart),
    }));

  const fromWords = captionLines(words, { maxWords: 3, maxChars: 18 }).map((line) => ({
    text: line.map((w) => w.text).join(' '),
    start: line[0].start,
    end: line[line.length - 1].end,
  }));
  if (fromWords.length) return fromWords;

  return splitBlocks(
    transcriptLines({ segments: transcript?.segments, start: clipStart, end: clipStart + clipDuration }),
  );
}

/**
 * Genera una version del clip por idioma: la original con su audio y titulo,
 * y una doblada (voz + tarjeta + subtitulos traducidos) por cada idioma extra.
 */
export async function renderVariants({
  cfg,
  transcript,
  title,
  sourceFile,
  seek,
  clipStart,
  duration,
  workDir,
  outDir,
  index,
  hasAudio = true,
  force = false,
  prepareSource = null,
}) {
  // El idioma del streamer que fija la config manda sobre lo que adivine la
  // transcripcion: si Whisper marca "es" en un clip de xQc, el clip se colaba
  // como "version original" y acababa en la cola con titulo y audio en ingles.
  const sourceLang = cfg.language || transcript?.language || 'es';
  const languages = targetLanguages(cfg, sourceLang);
  const dubCfg = cfg.dub || {};
  const results = [];

  // La fuente cara (descargar una seccion) solo se prepara si hay que renderizar.
  let prepared = null;
  const getSource = async () => {
    if (prepareSource) {
      prepared ??= await prepareSource();
      return prepared;
    }
    return { sourceFile, seek };
  };

  // Recorta el silencio del final: si la ultima frase acaba en el segundo 33 de
  // un clip de 47, no tiene sentido dejar 14 segundos en los que no pasa nada.
  const spokenEnd = (transcript?.segments || [])
    .filter((s) => String(s.text || '').trim() && s.start < clipStart + duration && s.end > clipStart)
    .reduce((max, s) => Math.max(max, Math.min(clipStart + duration, s.end) - clipStart), 0);
  const clipDuration = spokenEnd > 0 ? Math.min(duration, spokenEnd + 0.6) : duration;

  for (const lang of languages) {
    const isOriginal = lang.split('-')[0] === String(sourceLang).split('-')[0];
    const n = `${String(index).padStart(2, '0')}_${lang}`;
    let cardTitle = title;
    let dub = null;
    let translatedLines = null;

    if (!isOriginal) {
      if (!transcript?.segments?.length) {
        warn(`Sin transcripcion no puedo doblar a ${lang}; salto esa version`);
        continue;
      }

      // Nunca se publica un titulo en el idioma original: si la traduccion falla
      // se descarta el clip, no se deja en ingles.
      let translated = '';
      try {
        translated = await translateText(title, lang, sourceLang);
      } catch (err) {
        warn(`Titulo no traducible a ${lang}: ${err.message.split('\n')[0]}`);
      }
      if (!translated || translated.trim().toLowerCase() === String(title).trim().toLowerCase()) {
        warn(`Sin traduccion a ${lang} de "${title}"; no saco ese clip`);
        continue;
      }
      cardTitle = translated;

      // Por defecto NO se sintetiza voz: el clip conserva su audio original
      // (se entiende perfectamente) y solo se traducen los subtitulos.
      if (dubCfg.voice === true) {
        try {
          dub = await buildDub({
            segments: transcript.segments,
            start: clipStart,
            end: clipStart + clipDuration,
            targetLang: lang,
            sourceLang,
            workDir: path.join(workDir, 'dub', lang),
            originalVolume: dubCfg.originalVolume ?? 0.18,
          });
        } catch (err) {
          warn(`Doblaje a ${lang} fallido (${err.message.split('\n')[0]}); version original`);
          dub = null;
        }
      } else {
        try {
          translatedLines = await translateLines({
            segments: transcript.segments,
            start: clipStart,
            end: clipStart + clipDuration,
            targetLang: lang,
            sourceLang,
          });
        } catch (err) {
          warn(`Subtitulos a ${lang} fallidos (${err.message.split('\n')[0]})`);
        }
      }
    }

    const base = `${n}_${slugify(cardTitle, 40)}`;
    const outFile = path.join(outDir, `${base}.mp4`);
    const poster = path.join(outDir, `${base}.jpg`);

    // La version original tambien lleva subtitulos: si no, el clip sale mudo de texto.
    const subLines = buildSubLines({
      transcript,
      clipStart,
      clipDuration,
      dubLines: dub ? (dubCfg.subtitles !== false ? dub.lines : null) : null,
      translatedLines,
    });

    if (force || !(await fileExists(outFile))) {
      const preparedSource = await getSource();
      await renderClip({
        source: preparedSource.sourceFile,
        seek: preparedSource.seek,
        clipStart,
        duration: clipDuration,
        dir: workDir,
        words: transcript?.words || [],
        hook: null,
        layout: cfg.layout,
        captions: cfg.captions !== false,
        captionStyle: cfg.captionStyle || 'card',
        cardTitle,
        cardStreamer: cfg.name,
        cardHighlights: cfg.cardHighlights || [],
        subLines,
        dubWav: dub?.wav || null,
        dubVolume: dubCfg.originalVolume ?? 0.18,
        hasAudio,
        outFile,
      });
      await posterFrame(outFile, Math.min(1, clipDuration / 3), poster);
    }

    results.push({
      n,
      language: lang,
      isOriginal,
      title: cardTitle,
      file: outFile,
      poster,
      duration: clipDuration,
      dubbed: Boolean(dub || translatedLines),
    });
  }

  return results;
}
