import fs from 'node:fs/promises';
import path from 'node:path';
import { FRAME } from './frame.js';

const deaccent = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const clean = (text) => String(text || '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();

function assTime(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const cs = Math.round((total - Math.floor(total)) * 100);
  const cc = cs === 100 ? 99 : cs;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cc).padStart(2, '0')}`;
}

/** Agrupa palabras en lineas cortas, como los subtitulos de TikTok. */
export function captionLines(words, { maxWords = 3, maxChars = 20, maxGap = 0.65 } = {}) {
  const lines = [];
  let current = [];
  const flush = () => {
    if (current.length) lines.push(current);
    current = [];
  };

  for (const word of words) {
    const text = clean(word.text);
    if (!text) continue;
    const prev = current[current.length - 1];
    const tooLong =
      current.length >= maxWords ||
      (current.length > 0 &&
        current.map((w) => clean(w.text)).join(' ').length + text.length + 1 > maxChars) ||
      (prev && word.start - prev.end > maxGap);
    if (tooLong) flush();
    current.push({ ...word, text });
  }
  flush();
  return lines;
}

/**
 * Genera subtitulos ASS con relleno karaoke palabra a palabra y el gancho arriba.
 */
export async function writeAss(dir, { words, start, end, hook, duration }) {
  const rel = words
    .filter((w) => w.end > start && w.start < end)
    .map((w) => ({
      text: clean(w.text).toUpperCase(),
      start: Math.max(0, w.start - start),
      end: Math.min(duration, Math.max(w.start, w.end) - start),
    }))
    .filter((w) => w.text && w.end > 0);

  const lines = captionLines(rel);
  const events = [];

  if (hook) {
    events.push(
      `Dialogue: 0,${assTime(0.15)},${assTime(Math.min(3.4, duration))},Hook,,0,0,0,,{\\fad(120,220)}${clean(hook).toUpperCase()}`,
    );
  }

  for (const line of lines) {
    const lineStart = line[0].start;
    const lineEnd = Math.min(duration, line[line.length - 1].end + 0.12);
    const karaoke = line
      .map((word, i) => {
        const next = line[i + 1];
        const until = next ? next.start : word.end;
        const cs = Math.max(6, Math.round((until - word.start) * 100));
        const safe = word.text.replace(/\\/g, '\\\\');
        return `{\\kf${cs}}${safe} `;
      })
      .join('');
    events.push(
      `Dialogue: 0,${assTime(lineStart)},${assTime(lineEnd)},Cap,,0,0,0,,{\\fad(60,60)}${karaoke.trim()}`,
    );
  }

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${FRAME.width}
PlayResY: ${FRAME.height}
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.601

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Arial,58,&H0000FFFF&,&H00FFFFFF&,&H00000000&,&H80000000&,1,0,0,0,100,100,0,0,1,6,2,2,60,60,52,1
Style: Hook,Arial,46,&H0000FFFF&,&H00FFFFFF&,&H00000000&,&H80000000&,1,0,0,0,100,100,0,0,1,5,0,8,80,80,26,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const file = path.join(dir, 'captions.ass');
  await fs.writeFile(file, header + events.join('\n') + '\n', 'utf8');
  return file;
}

/**
 * Plan B cuando el ffmpeg no trae libass: carteles de texto con drawtext.
 * Devuelve la lista de eventos que luego se encadenan en el filtro.
 */
export async function writeDrawtext(dir, { words, start, end, hook, duration }) {
  const rel = words
    .filter((w) => w.end > start && w.start < end)
    .map((w) => ({
      text: clean(w.text).toUpperCase(),
      start: Math.max(0, w.start - start),
      end: Math.min(duration, Math.max(w.start, w.end) - start),
    }))
    .filter((w) => w.text && w.end > 0);

  const lines = captionLines(rel, { maxWords: 5, maxChars: 28 });
  const events = [];
  let index = 0;

  for (const line of lines) {
    const text = line.map((w) => w.text).join(' ').replace(/[%:]/g, '');
    const file = `cap_${String(index).padStart(4, '0')}.txt`;
    await fs.writeFile(path.join(dir, file), text, 'utf8');
    events.push({ file, start: line[0].start, end: line[line.length - 1].end, kind: 'cap' });
    index += 1;
  }

  if (hook) {
    const file = 'cap_hook.txt';
    await fs.writeFile(path.join(dir, file), clean(hook).toUpperCase().replace(/[%:]/g, ''), 'utf8');
    events.push({ file, start: 0.15, end: Math.min(3.4, duration), kind: 'hook' });
  }

  return events;
}

const escapeRegExp = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Parte el titular en lineas cortas, al estilo de las tarjetas de Shorts. */
function wrapCardText(text, maxChars = 22, maxLines = 3, { uppercase = true } = {}) {
  const raw = clean(text);
  const words = (uppercase ? raw.toUpperCase() : raw).split(' ').filter(Boolean);
  if (!words.length) return [];

  const total = words.join(' ').length;
  const lineCount = Math.min(maxLines, Math.max(1, Math.ceil(total / maxChars)));
  const target = Math.ceil(total / lineCount);

  const lines = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
      continue;
    }
    const tooLong = `${current} ${word}`.length > maxChars;
    const balanced = current.length >= target && lines.length < lineCount - 1;
    if (tooLong || balanced) {
      lines.push(current);
      current = word;
    } else {
      current = `${current} ${word}`;
    }
  }

  if (current) {
    // Si ya hay lineas, la ultima absorbe el resto en vez de perder palabras.
    if (!lines.length || lines.length === lineCount - 1) lines.push(current);
    else lines[lines.length - 1] = `${lines[lines.length - 1]} ${current}`;
  }

  // Red de seguridad: solo recorta si una linea se sale muchisimo.
  const hardMax = Math.round(maxChars * 1.7);
  return lines
    .slice(0, maxLines)
    .map((line) => (line.length > hardMax ? `${line.slice(0, hardMax - 1).trimEnd()}…` : line));
}

/** Pinta en rojo las palabras clave dentro de una linea. */
function colorizeLine(line, highlights) {
  if (!highlights.length) return line;
  const pattern = new RegExp(`(${highlights.map(escapeRegExp).join('|')})`, 'gi');
  // La tarjeta va en blanco con contorno negro: tras la palabra en rojo hay que
  // volver al blanco, no al negro (quedaba invisible sobre el fondo).
  return line.replace(pattern, '{\\c&H2E1DE1&}$1{\\c&HFFFFFF&}');
}

/**
 * Tarjeta de titular: caja blanca redondeada, texto negro y palabras clave en rojo.
 * Es el estilo de los clips hablados, donde el gancho importa mas que transcribir.
 */
export async function writeCardAss(dir, { title, streamer, duration, highlights = [], lines: subLines = [] }) {
  const lines = wrapCardText(title, 22, 3);
  if (!lines.length) return null;

  const boxW = 1200;
  const boxX = (FRAME.width - boxW) / 2;
  const radius = 30;

  // El tamano de letra se ajusta a la linea mas larga para no tener que recortar texto.
  const longest = lines.reduce((max, line) => Math.max(max, line.length), 0);
  // Anton es condensada y gruesa, estilo logo de GTA; cabe mas grande sin salirse.
  const fontSize = Math.max(40, Math.min(64, Math.floor(1240 / (longest * 0.52))));
  const lineH = Math.round(fontSize * 1.3);
  const padY = Math.round(fontSize * 0.62);
  const boxH = Math.max(150, lines.length * lineH + padY * 2);
  // Arriba, en la franja desenfocada (el video nitido empieza en FRAME.bandY).
  const centerY = Math.round(FRAME.bandY / 2);

  const keys = [streamer, ...highlights].filter(Boolean).map((w) => clean(w).toUpperCase());
  const text = lines.map((line) => colorizeLine(line, keys)).join('\\N');
  // La tarjeta se ve solo al principio: el resto del clip queda limpio.
  const cardSeconds = Math.min(4.5, Math.max(0.8, Number(duration) || 1));
  const end = assTime(cardSeconds);

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${FRAME.width}
PlayResY: ${FRAME.height}
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.601

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: CardText,Anton,60,&H00FFFFFF&,&H00FFFFFF&,&H00000000&,&H00000000&,0,0,0,0,100,100,0,0,1,8,3,5,40,40,0,1
Style: Card,Anton,48,&H00FFFFFF&,&H00FFFFFF&,&H00000000&,&H00000000&,1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: Dub,Anton,58,&H00FFFFFF&,&H00FFFFFF&,&H00000000&,&H80000000&,0,0,0,0,100,100,0,0,1,6,2,2,60,60,44,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  // Sin recuadro: solo el texto en blanco con contorno negro (estilo GTA).
  const events = [
    `Dialogue: 1,${assTime(0.1)},${end},CardText,,0,0,0,,{\\an5\\pos(${FRAME.width / 2},${centerY})\\fs${fontSize}\\fad(120,120)}${text}`,
  ];

  // Subtitulos del doblaje: una linea por bloque, en minusculas normales.
  for (const line of subLines) {
    const body = clean(line.text);
    if (!body) continue;
    const from = Math.max(0, Number(line.start) || 0);
    const to = Math.min(Number(duration) || 0, Math.max(from + 0.6, Number(line.end) || 0));
    events.push(`Dialogue: 2,${assTime(from)},${assTime(to)},Dub,,0,0,0,,{\\fad(80,80)}${body}`);
  }

  const file = path.join(dir, 'captions.ass');
  await fs.writeFile(file, header + events.join('\n') + '\n', 'utf8');
  return file;
}

/**
 * Titular del clip, al estilo editorial de los Shorts que funcionan: una linea
 * pequena en dorado con el nombre del streamer y el juego, y debajo el titular
 * grande en blanco, alineado a la izquierda, sin recuadro y sin contorno gordo.
 * Todo vive en la franja desenfocada de arriba; el video nitido no se toca.
 */
export async function writeTitleCard(
  dir,
  { title, streamer, duration, highlights = [], lines: subLines = [] },
) {
  // Anton no trae emojis: en el clip salen como un cuadro vacio, asi que se
  // quitan del titular. El titulo del post (y de YouTube) no se toca.
  const raw = clean(title)
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return null;

  const body = raw.charAt(0).toUpperCase() + raw.slice(1);
  const rows = wrapCardText(body, 26, 3, { uppercase: false });
  if (!rows.length) return null;

  const longest = rows.reduce((max, row) => Math.max(max, row.length), 0);
  // Anton sale muy estrecha al dibujarla: medido sobre el MP4 real, cada caracter
  // ocupa unas 0,26 veces el tamano de letra. Con eso el titular llena el ancho.
  const porAncho = Math.floor(1300 / (longest * 0.26));
  // Y por alto: el titular no puede invadir la franja de video, que empieza en
  // FRAME.bandY (170). Quedan ~94 px utiles bajo la linea pequena, contando
  // mayusculas y las colas de p, g, y.
  const porAlto = Math.floor((FRAME.bandY - 76) / ((rows.length - 1) * 0.68 + 0.8));
  const fontSize = Math.max(34, Math.min(94, porAncho, porAlto));

  const game = String(highlights[0] || 'GTA 6').toUpperCase();
  const kicker = [String(streamer || '').toUpperCase(), game].filter(Boolean).join(' · ');

  // El titular se ve al principio; el resto del clip queda limpio.
  const seconds = Math.min(4.5, Math.max(0.8, Number(duration) || 1));
  const end = assTime(seconds);

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${FRAME.width}
PlayResY: ${FRAME.height}
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.601

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: CardKicker,Anton,32,&H00AFD8F5&,&H00AFD8F5&,&H50000000&,&H90000000&,0,0,0,0,100,100,3,0,1,3,0,7,60,60,0,1
Style: CardText,Anton,94,&H00FFFFFF&,&H00FFFFFF&,&H50000000&,&H90000000&,0,0,0,0,100,100,0,0,1,4,0,7,60,60,0,1
Style: Dub,Anton,58,&H00FFFFFF&,&H00FFFFFF&,&H00000000&,&H80000000&,0,0,0,0,100,100,0,0,1,6,2,2,60,60,44,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const events = [];
  if (kicker) {
    events.push(
      `Dialogue: 1,${assTime(0.1)},${end},CardKicker,,0,0,0,,{\\an7\\pos(60,22)\\fsp5\\fad(140,160)}${kicker}`,
    );
  }
  // Cada linea se coloca a mano: asi el interlineado queda apretado como en la
  // referencia, en vez del espaciado ancho que mete libass por defecto.
  const lineH = Math.round(fontSize * 0.68);
  rows.forEach((row, i) => {
    events.push(
      `Dialogue: 2,${assTime(0.1)},${end},CardText,,0,0,0,,{\\an7\\pos(60,${70 + i * lineH})\\fs${fontSize}\\fad(140,160)}${row}`,
    );
  });

  // Subtitulos: una linea por bloque, abajo, en la franja desenfocada.
  for (const line of subLines) {
    const body = clean(line.text);
    if (!body) continue;
    const from = Math.max(0, Number(line.start) || 0);
    const to = Math.min(Number(duration) || 0, Math.max(from + 0.6, Number(line.end) || 0));
    events.push(`Dialogue: 3,${assTime(from)},${assTime(to)},Dub,,0,0,0,,{\\fad(80,80)}${body}`);
  }

  const file = path.join(dir, 'captions.ass');
  await fs.writeFile(file, header + events.join('\n') + '\n', 'utf8');
  return file;
}

export const normalizeText = deaccent;
