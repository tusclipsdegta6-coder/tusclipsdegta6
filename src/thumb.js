// Miniatura 16:9 (1280x720) para la parrilla y la busqueda del canal.
//
// Por que existe: el poster que genera el render es vertical (9:16) o 4:3, y en
// la parrilla del canal YouTube lo recorta a 16:9, asi que se veia mal. Esta
// miniatura se compone a proposito: fondo desenfocado del propio clip, el
// fotograma nitido a la izquierda y el titular grande a la derecha.
//
// En el feed de Shorts no se ve ninguna miniatura (se reproduce solo), asi que
// esto cuenta sobre todo para la pagina del canal y para la busqueda.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { ROOT } from './util.js';

const FONT_REL = 'assets/fonts/anton.ttf';
const GOLD = '0xF5D8AF';
const PANEL = '0x0B0B0F';

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { cwd: ROOT });
    let err = '';
    child.stderr.on('data', (d) => {
      err += d.toString();
    });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg salio con ${code}: ${err.slice(-400)}`)),
    );
  });
}

/** Parte el titular en lineas cortas para que quepa en el panel. */
function wrap(text, maxChars) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    if (!line) line = w;
    else if (`${line} ${w}`.length <= maxChars) line += ` ${w}`;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Genera la miniatura y devuelve la ruta.
 * @param {{videoFile:string, title:string, streamer?:string, outJpg:string, atSeconds?:number}} opts
 */
export async function makeThumb16x9({ videoFile, title, streamer = '', outJpg, atSeconds = 1 }) {
  const absVideo = path.isAbsolute(videoFile) ? videoFile : path.join(ROOT, videoFile);
  const absOut = path.isAbsolute(outJpg) ? outJpg : path.join(ROOT, outJpg);
  await fs.mkdir(path.dirname(absOut), { recursive: true });

  const all = wrap(title, 15);
  const lines = all.slice(0, 4);
  if (all.length > 4) lines[3] = `${lines[3].replace(/[\s,;:.]+$/, '')}…`;
  const size = lines.length === 4 ? 38 : lines.length === 3 ? 42 : 50;
  const kicker = `${String(streamer || '').toUpperCase()} · GTA 6`.replace(/^ · /, '');
  // drawtext pinta tal cual el contenido del archivo: los dos puntos y las
  // comillas de un titulo rompen el filtro si van en linea.
  const txtKicker = `work/_tmp_kicker_${process.pid}.txt`;
  const txtTitle = `work/_tmp_title_${process.pid}.txt`;
  await fs.writeFile(path.join(ROOT, txtKicker), kicker, 'utf8');
  await fs.writeFile(path.join(ROOT, txtTitle), lines.join('\n'), 'utf8');

  const filter = [
    '[0:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,gblur=sigma=22,eq=brightness=-0.2:saturation=0.85[bg]',
    // Recorte central: quita el titular que el render ya lleva quemado arriba y
    // los subtitulos de abajo, y deja solo la jugada.
    // Recorte 2:1 centrado: quita el titular quemado de arriba y los subtitulos
    // de abajo tanto en 4:3 como en 9:16, y deja solo la jugada.
    '[0:v]crop=iw:iw/2:0:(ih-iw/2)/2,scale=800:-2[fg]',
    `[bg][fg]overlay=40:(H-h)/2,` +
      `drawbox=x=860:y=0:w=420:h=720:color=${PANEL}@0.92:t=fill,` +
      `drawbox=x=860:y=0:w=8:h=720:color=${GOLD}@0.95:t=fill,` +
      `drawtext=fontfile='${FONT_REL}':textfile='${txtKicker}':fontcolor=${GOLD}:fontsize=28:x=890:y=104,` +
      `drawtext=fontfile='${FONT_REL}':textfile='${txtTitle}':fontcolor=white:fontsize=${size}:line_spacing=12:borderw=3:bordercolor=black@0.85:x=890:y=164,` +
      `drawtext=fontfile='${FONT_REL}':text='TUS CLIPS DE GTA':fontcolor=${GOLD}@0.7:fontsize=22:x=890:y=664[out]`,
  ].join(';');

  try {
    await run([
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      String(Math.max(0, atSeconds)),
      '-i',
      absVideo,
      '-filter_complex',
      filter,
      '-map',
      '[out]',
      '-frames:v',
      '1',
      '-q:v',
      '3',
      absOut,
    ]);
  } finally {
    await fs.rm(path.join(ROOT, txtKicker), { force: true });
    await fs.rm(path.join(ROOT, txtTitle), { force: true });
  }
  return outJpg;
}
