#!/usr/bin/env node
import { Command } from 'commander';
import path from 'node:path';
import {
  ROOT,
  color,
  fail,
  header,
  info,
  loadEnv,
  log,
  ok,
  setEnvValue,
  warn,
} from './util.js';
import { addStreamer, genericStreamer, loadRoster, resolveStreamer } from './config.js';
import { runForStreamer } from './pipeline.js';
import * as media from './media.js';
import { ytdlpVersion } from './ingest.js';
import { twitchConfigured } from './twitch.js';
import { youtubeConfigured } from './youtube.js';

const program = new Command();

program
  .name('clips')
  .description('Agencia de clips 4:3 para streamers (GTA 6)')
  .version('0.1.0');

program
  .command('doctor')
  .description('Comprueba binarios, modelo y configuracion')
  .action(async () => {
    header('Diagnostico');
    const checks = [];

    const nodeMajor = Number(process.versions.node.split('.')[0]);
    checks.push([nodeMajor >= 20, `Node ${process.version}`]);

    try {
      checks.push([true, `FFmpeg ${await media.version()}`]);
    } catch (err) {
      checks.push([false, `FFmpeg no disponible: ${err.message}`]);
    }

    try {
      const filters = await media.availableFilters();
      checks.push([filters.has('ass'), 'Filtro ass (subtitulos ASS con karaoke)']);
      checks.push([filters.has('drawtext'), 'Filtro drawtext (subtitulos de respaldo)']);
      checks.push([filters.has('loudnorm'), 'Filtro loudnorm (audio a -14 LUFS)']);
    } catch {
      checks.push([false, 'No pude listar los filtros de FFmpeg']);
    }

    try {
      checks.push([true, `yt-dlp ${await ytdlpVersion()}`]);
    } catch (err) {
      checks.push([false, `yt-dlp no disponible: ${err.message}`]);
    }

    try {
      await import('@huggingface/transformers');
      checks.push([true, `Whisper local disponible (${process.env.ASR_MODEL || 'Xenova/whisper-small'})`]);
    } catch {
      checks.push([false, 'Whisper local no instalado (usa ASR_BACKEND=api)']);
    }

    const backend = (process.env.ASR_BACKEND || 'local').toLowerCase();
    checks.push([true, `ASR_BACKEND=${backend}`]);
    checks.push([
      true,
      process.env.LLM_API_KEY && process.env.LLM_MODEL
        ? `LLM listo (${process.env.LLM_MODEL})`
        : 'LLM sin configurar: solo heuristica (opcional)',
    ]);
    checks.push([
      twitchConfigured(),
      twitchConfigured()
        ? 'Twitch listo (modo clips activo)'
        : 'Twitch sin credenciales de app: el modo clips no puede pedir clips',
    ]);
    checks.push([
      youtubeConfigured(),
      youtubeConfigured()
        ? 'YouTube autorizado (puedo subir los clips aprobados)'
        : 'YouTube sin autorizar: ejecuta clips auth youtube cuando quieras publicar',
    ]);

    try {
      const roster = await loadRoster();
      checks.push([true, `${roster.streamers.length} streamers en config/streamers.json`]);
    } catch (err) {
      checks.push([false, err.message]);
    }

    for (const [good, label] of checks) {
      console.log(`${good ? color.green('✓') : color.yellow('!')} ${label}`);
    }
    if (checks.every(([good]) => good)) ok('Todo listo para generar clips');
  });

program
  .command('list')
  .description('Lista los streamers configurados')
  .action(async () => {
    const roster = await loadRoster();
    header('Streamers');
    for (const s of roster.streamers) {
      console.log(
        `  ${color.bold(s.name.padEnd(14))} ${String(s.platform).padEnd(8)} ${color.dim(`@${s.channel}`)}`,
      );
    }
    if (!roster.streamers.length) warn('No hay streamers. Añade uno con: clips add Nombre --channel usuario');
  });

program
  .command('harvest')
  .argument('[name]', 'Streamer de la configuracion')
  .option('--file <path>', 'Clip local para probar sin Twitch')
  .option('--title <text>', 'Titulo de la tarjeta cuando usas --file')
  .option('--name <name>', 'Nombre visible cuando usas --file')
  .option('--since <hours>', 'Mirar clips de las ultimas N horas')
  .option('--max <n>', 'Cuantos clips procesar en esta pasada')
  .option('-l, --language <lang>', 'Idioma del audio original')
  .option('--dub <lang>', 'Dobla los clips al idioma indicado')
  .option('--force', 'Reprocesa clips ya vistos')
  .option('--only <ids>', 'Monta solo estos ids (separados por comas), sin filtros')
  .description('Procesa clips que la comunidad ya creo en Twitch')
  .action(async (name, options) => {
    const roster = await loadRoster();
    const { harvestStreamer } = await import('./harvest.js');
    const streamer = options.file
      ? genericStreamer(roster, { name: options.name || 'Clip' })
      : name
        ? resolveStreamer(roster, name)
        : null;

    if (!streamer) {
      fail('Indica un streamer o usa --file <clip.mp4>');
      process.exitCode = 1;
      return;
    }

    try {
      const result = await harvestStreamer({
        streamer,
        localFile: options.file ? path.resolve(ROOT, options.file) : null,
        localTitle: options.title || null,
        sinceHours: options.since ? Number(options.since) : null,
        maxClips: options.max ? Number(options.max) : null,
        force: Boolean(options.force),
        dubLanguage: options.dub || null,
        language: options.language || null,
        only: options.only || null,
      });
      if (!result.processed) info('Nada nuevo que procesar');
    } catch (err) {
      fail(err.message);
      process.exitCode = 1;
    }
  });

program
  .command('shortlist')
  .argument('<name>', 'Streamer de la configuracion')
  .option('--since <hours>', 'Mirar clips de las ultimas N horas')
  .option('--pool <n>', 'Cuantos candidatos descargar y escuchar', '8')
  .option('--ids <ids>', 'Escuchar solo estos ids (separados por comas)')
  .description('Lista los candidatos con su texto para elegir a mano (no monta nada)')
  .action(async (name, options) => {
    const roster = await loadRoster();
    const { shortlistStreamer } = await import('./harvest.js');
    try {
      const result = await shortlistStreamer({
        streamer: resolveStreamer(roster, name),
        sinceHours: options.since ? Number(options.since) : null,
        pool: Number(options.pool) || 8,
        ids: options.ids || null,
      });
      if (!result.candidates.length) info('Sin candidatos que enseñar');
    } catch (err) {
      fail(err.message);
      process.exitCode = 1;
    }
  });

program
  .command('worker')
  .option('-i, --interval <min>', 'Minutos entre pasadas', '30')
  .option('--once', 'Solo una pasada y sale')
  .option('--since <hours>', 'Mirar clips de las ultimas N horas')
  .option('--max <n>', 'Cuantos clips por streamer y pasada')
  .option('--dub <lang>', 'Dobla los clips al idioma indicado')
  .option('-l, --language <lang>', 'Idioma del audio original')
  .option('--force', 'Reprocesa clips ya vistos')
  .option('--publish', 'Sube a YouTube los clips aprobados tras cada pasada')
  .option('--privacy <mode>', 'Privacidad al publicar (public | unlisted | private)', 'public')
  .option('--per-day <n>', 'Tope de subidas en 24 h cuando publica (0 = sin tope)', '10')
  .option('--gap <min>', 'Minutos minimos entre dos subidas (0 = sin hueco)', '144')
  .option('--windows <lista>', 'Franjas de subida en hora de Madrid, separadas por comas (14:30-15:30,21:30-22:30)')
  .description('Robot 24/7: cosecha clips nuevos cada X minutos (para el directo en vivo: clips live)')
  .action(async (options) => {
    const roster = await loadRoster();
    const { runWorker } = await import('./harvest.js');
    try {
      await runWorker({
        roster,
        publish: options.publish
          ? {
              privacy: options.privacy,
              limit: 1,
              perDay: Number(options.perDay) || 0,
              minGapMinutes: Number(options.gap) || 0,
              windows: options.windows
                ? String(options.windows).split(',').map((s) => s.trim()).filter(Boolean)
                : roster.defaults.publish?.windows || [],
            }
          : null,
        intervalMinutes: Number(options.interval) || 30,
        once: Boolean(options.once),
        sinceHours: options.since ? Number(options.since) : null,
        maxClips: options.max ? Number(options.max) : null,
        force: Boolean(options.force),
        dubLanguage: options.dub || null,
        language: options.language || null,
      });
    } catch (err) {
      fail(err.message);
      process.exitCode = 1;
    }
  });

program
  .command('live')
  .argument('[name]', 'Streamer de la configuracion')
  .option('-s, --segments <n>', 'Segundos de cada segmento de escucha', '20')
  .option('-c, --clip <n>', 'Duracion del clip que se saca del pico', '45')
  .option('-t, --threshold <x>', 'Sensibilidad del pico (1.1 = salta facil, 2 = solo lo gordo)')
  .option('--no-chat', 'Ignora el chat y usa solo el volumen')
  .option('--max <n>', 'Clips maximos por sesion', '5')
  .option('--hours <n>', 'Horas maximas grabando en una sesion', '6')
  .option('--wait <min>', 'Minutos esperando a que empiece el directo', '0')
  .option('--file <path>', 'Ensayo: analiza un video local como si fuera el directo')
  .option('--name <name>', 'Nombre visible cuando usas --file')
  .description('Escucha el directo en tiempo real y saca clips cuando hay pico')
  .action(async (name, options) => {
    const roster = await loadRoster();
    const { watchLive, simulateLive } = await import('./live.js');

    try {
      if (options.file) {
        const streamer = options.name
          ? genericStreamer(roster, { name: options.name })
          : name
            ? resolveStreamer(roster, name)
            : genericStreamer(roster, { name: 'Directo' });
        await simulateLive({
          streamer,
          file: path.resolve(ROOT, options.file),
          segmentSeconds: Number(options.segments),
          clipSeconds: Number(options.clip),
          threshold: options.threshold ? Number(options.threshold) : 1.3,
          maxClips: Number(options.max) || 3,
        });
        return;
      }

      const targets = name
        ? [resolveStreamer(roster, name)]
        : roster.streamers.filter((s) => String(s.platform || 'twitch').toLowerCase() === 'twitch');

      if (!targets.length) {
        fail('No hay streamers de Twitch en la configuracion');
        process.exitCode = 1;
        return;
      }

      for (const streamer of targets) {
        await watchLive({
          streamer,
          segmentSeconds: Number(options.segments),
          clipSeconds: Number(options.clip),
          threshold: options.threshold ? Number(options.threshold) : null,
          chat: options.chat !== false,
          maxClips: Number(options.max) || 5,
          hours: Number(options.hours) || 6,
          waitMinutes: Number(options.wait) || 0,
        });
      }
    } catch (err) {
      fail(err.message);
      process.exitCode = 1;
    }
  });

program
  .command('auth')
  .argument('<provider>', 'youtube')
  .option('-p, --port <n>', 'Puerto local para el retorno de Google', '4843')
  .option('-w, --wait <min>', 'Minutos que el enlace queda esperando', '5')
  .option('-a, --account <name>', 'Nombre para esta cuenta (para tener varias y cambiar entre ellas)')
  .option('-e, --email <correo>', 'Cuenta de Google a la que apuntar (te la deja elegida en el selector)')
  .description('Autoriza la cuenta del canal: subir clips y leer sus datos (se hace una sola vez)')
  .action(async (provider, options) => {
    if (String(provider).toLowerCase() !== 'youtube') {
      fail('Por ahora solo existe: clips auth youtube');
      process.exitCode = 1;
      return;
    }

    const { runYoutubeAuth, accountKey, accountNameFromKey } = await import('./youtube.js');
    try {
      header('Autorizar YouTube');
      info('Se abrira el navegador. Entra con la cuenta del canal y pulsa PERMITIR.');
      info('Pide tres permisos: subir videos, ver el canal y ver sus estadisticas.');
      const { refreshToken } = await runYoutubeAuth({
        port: Number(options.port) || 4843,
        timeoutMs: (Number(options.wait) || 5) * 60 * 1000,
        email: options.email || null,
      });
      const key = accountKey(options.account);
      const name = accountNameFromKey(key);
      const previous = process.env.YOUTUBE_REFRESH_TOKEN;
      if (previous && previous !== refreshToken && key === 'YOUTUBE_REFRESH_TOKEN') {
        await setEnvValue('YOUTUBE_REFRESH_TOKEN_ANTERIOR', previous);
        warn('La cuenta que habia antes queda guardada como "anterior" por si quieres volver.');
      }
      await setEnvValue(key, refreshToken);
      await setEnvValue('YOUTUBE_ACCOUNT', name);
      await setEnvValue('YOUTUBE_REFRESH_TOKEN', refreshToken);
      ok(`YouTube autorizado (cuenta "${name}") y guardado en .env`);
      info('Comprueba los datos con: npm run clips -- stats');
      info('Ver y cambiar de cuenta: npm run clips -- accounts');
    } catch (err) {
      fail(err.message);
      process.exitCode = 1;
    }
  });

program
  .command('publish')
  .option('--limit <n>', 'Cuantos clips subir en esta pasada', '10')
  .option('--privacy <mode>', 'public | unlisted | private', 'public')
  .option('--dry-run', 'Solo enseña lo que subiria, sin subir nada')
  .option('--per-day <n>', 'Tope de subidas en 24 h (0 = sin tope)', '0')
  .option('--gap <min>', 'Minutos minimos entre dos subidas (0 = sin hueco)', '0')
  .option('--windows <lista>', 'Franjas de subida en hora de Madrid (por defecto las de la config)')
  .option('--file <path>', 'Sube un archivo concreto en vez de los aprobados')
  .option('--title <text>', 'Titulo cuando usas --file')
  .description('Sube a YouTube los clips que hayas aprobado')
  .action(async (options) => {
    const { publishApproved, publishFile } = await import('./publish.js');
    try {
      header('Publicar en YouTube');
      if (options.file) {
        await publishFile({
          file: options.file,
          title: options.title || null,
          privacy: options.privacy,
        });
        return;
      }
      await publishApproved({
        limit: Number(options.limit) || 10,
        privacy: options.privacy,
        dryRun: Boolean(options.dryRun),
        perDay: Number(options.perDay) || 0,
        minGapMinutes: Number(options.gap) || 0,
        windows: options.windows
          ? String(options.windows).split(',').map((s) => s.trim()).filter(Boolean)
          : (await loadRoster().catch(() => null))?.defaults?.publish?.windows || [],
      });
    } catch (err) {
      fail(err.message);
      process.exitCode = 1;
    }
  });

program
  .command('reloj')
  .option('--arm', 'Das permiso: una pieza al día, dentro de las franjas')
  .option('--off', 'Quitas el permiso: el reloj deja de subir')
  .option('--status', 'Enseña cómo está el reloj (es lo que hace por defecto)')
  .option('--once', 'Una pasada ahora mismo')
  .option('--loop', 'Se queda mirando cada pocos minutos')
  .option('--every <min>', 'Minutos entre pasadas con --loop', '10')
  .option('--per-day <n>', 'Piezas al día al armar el reloj', '1')
  .option('--no-auto', 'Al armar: no aprobar solo clips, exigir aprobación a mano')
  .option('--dry-run', 'Con --once: solo enseña qué subiría')
  .option('--no-harvest', 'Con --once: no cosecha si no hay nada aprobado')
  .description('Reloj diario: sube una pieza al día solo cuando tú lo autorizas')
  .action(async (options) => {
    const reloj = await import('./reloj.js');
    try {
      if (options.arm) {
        const status = await reloj.armarReloj({
          perDay: Number(options.perDay) || 1,
          autoApprove: options.auto !== false,
        });
        header('Reloj diario');
        ok(`Reloj armado: ${status.perDay} pieza(s) al día, solo en ${status.windows.join(' y ') || 'cualquier hora'}`);
        info(
          'Sube lo mejor del día anterior o un viral de ahora mismo; si no hay nada bueno, no sube nada. ' +
            (status.autoApprove
              ? 'Puede aprobar solo un clip de 8,5+ y 100+ visitas/hora que no hayas aprobado tú.'
              : 'Solo subirá lo que apruebes a mano.'),
        );
        info('Para que vigile solo: nohup bash work/reloj-diario.sh > /dev/null 2>&1 &');
        return;
      }

      if (options.off) {
        await reloj.pararReloj();
        ok('Reloj desarmado: no subirá nada hasta que lo armes otra vez');
        return;
      }

      if (options.loop) {
        await reloj.runReloj({ everyMinutes: Number(options.every) || 10 });
        return;
      }

      if (options.once) {
        const result = await reloj.relojPass({
          dryRun: Boolean(options.dryRun),
          harvest: options.harvest === false ? false : null,
        });
        if (result.published) ok(`Subida y verificada: ${result.url} (${result.verify.verdict})`);
        else if (result.dryRun) info(`Simulación: ${result.title} (${result.summary})`);
        else info(`No he subido nada: ${result.skipped}${result.clock ? ` (son las ${result.clock})` : ''}`);
        return;
      }

      const status = await reloj.relojStatus();
      header('Reloj diario');
      console.log(`  ${status.authorized ? color.green('● armado') : color.dim('○ desarmado')}` +
        (status.authorizedAt ? color.dim(` desde ${status.authorizedAt.slice(0, 16).replace('T', ' ')}`) : ''));
      console.log(`  ${status.perDay} pieza(s) al día · franjas: ${status.windows.join(', ') || 'cualquier hora'}`);
      console.log(
        `  Ahora son las ${status.clock} en Madrid: ${status.open ? color.green('dentro de franja') : color.yellow('fuera de franja')}`,
      );
      console.log(`  Subidas en 24 h: ${status.todayCount} de ${status.perDay}${status.uploadedToday ? color.dim(' (ya está la de hoy)') : ''}`);
      if (status.lastPick) {
        console.log(`  Última pieza: «${status.lastPick.title}» → ${status.lastPick.url}`);
        console.log(`  Verificación: ${status.lastResult || 'sin comprobar'}`);
      }
      console.log(`  Bucle: ${status.loopAlive ? color.green('vigilando') : color.yellow('parado')}${status.heartbeatAt ? color.dim(` · último latido ${status.heartbeatAt.slice(11, 19)}`) : ''}`);
      console.log(color.dim(`  Log: ${status.log}`));
    } catch (err) {
      fail(err.message);
      process.exitCode = 1;
    }
  });

program
  .command('verify')
  .alias('verificar')
  .argument('<video>', 'Id o URL del vídeo de YouTube')
  .description('Comprueba si un vídeo subido se ve, está bloqueado o lo ha rechazado YouTube')
  .action(async (video) => {
    const { verifyVideo } = await import('./verify.js');
    try {
      const result = await verifyVideo(video);
      header('Verificación del vídeo');
      console.log(`  ${result.verdict === 'ok' ? color.green('✓') : color.yellow('!')} ${result.verdict}: ${result.detail}`);
      if (result.api && !result.api.error) {
        console.log(
          color.dim(
                          `  API: privacidad ${result.api.privacyStatus || '—'} · estado ${result.api.uploadStatus || '—'}` +
              ` · ${Array.isArray(result.api.blocked) ? result.api.blocked.length : 0} países bloqueados` +
              ` · ${Array.isArray(result.api.allowed) ? result.api.allowed.length : 0} permitidos` +
              // 0 bloqueados y 0 permitidos = el vídeo no lleva restricción de países.
              (result.api.blocked?.length || result.api.allowed?.length ? '' : ' (sin restricción)'),
          ),
        );
      }
      if (result.page && !result.page.error) {
        console.log(
          color.dim(
            `  Página: ${result.page.status || '—'} · ${result.page.formats ?? 0} formatos` +
              ` · ${result.page.availableCountries ?? 0} países disponibles`,
          ),
        );
      }
      console.log(color.dim(`  ${result.url}`));
    } catch (err) {
      fail(err.message);
      process.exitCode = 1;
    }
  });

program
  .command('review')
  .option('-p, --port <n>', 'Puerto local', '3737')
  .option('--host <address>', 'Donde escuchar: 0.0.0.0 = todos los dispositivos de tu red, 127.0.0.1 = solo este PC', '0.0.0.0')
  .description('Abre la mesa de revision de clips en el navegador')
  .action(async (options) => {
    const { runReview } = await import('./review-server.js');
    try {
      await runReview({
        port: Number(options.port) || 3737,
        host: options.host || '0.0.0.0',
      });
    } catch (err) {
      fail(`No pude abrir la mesa de revision: ${err.message}`);
      process.exitCode = 1;
    }
  });

program
  .command('quota')
  .description('Cuanto cupo de subidas te queda (proyecto y canal)')
  .action(async () => {
    const { printQuota } = await import('./quota.js');
    await printQuota();
  });

program
  .command('stats')
  .description('Datos reales del canal: vistas, retencion, likes y de donde vienen')
  .option('--days <n>', 'Ventana en dias', '14')
  .option('--ids <ids>', 'Mirar solo estos ids (separados por comas)')
  .option('--save <path>', 'Guardar el resultado en JSON', 'work/studio-stats.json')
  .action(async (options) => {
    const { printStudioReport } = await import('./studio.js');
    try {
      if (!youtubeConfigured()) {
        fail('YouTube sin autorizar: ejecuta npm run clips -- auth youtube');
        process.exitCode = 1;
        return;
      }
      header('Datos del canal');
      await printStudioReport({
        days: Number(options.days) || 14,
        ids: options.ids || null,
        save: options.save || 'work/studio-stats.json',
      });
    } catch (err) {
      fail(err.message);
      process.exitCode = 1;
    }
  });

program
  .command('accounts')
  .description('Ver las cuentas de YouTube guardadas y cambiar la que se usa')
  .option('--use <name>', 'Poner esta cuenta como la activa')
  .action(async (options) => {
    const { knownAccounts, accountKey, accountNameFromKey } = await import('./youtube.js');
    header('Cuentas de YouTube');

    if (options.use) {
      const key = accountKey(options.use);
      const token = process.env[key];
      if (!token) {
        fail(`No hay ninguna cuenta guardada que se llame "${options.use}".`);
        const names = knownAccounts().map((a) => a.name);
        if (names.length) info(`Las que hay: ${names.join(', ')}`);
        else info('Todavia no hay ninguna: npm run clips -- auth youtube');
        process.exitCode = 1;
        return;
      }
      const name = accountNameFromKey(key);
      await setEnvValue('YOUTUBE_ACCOUNT', name);
      await setEnvValue('YOUTUBE_REFRESH_TOKEN', token);
      ok(`La cuenta activa ahora es "${name}"`);
      warn('Reinicia la mesa de revision y el robot para que usen esta cuenta.');
      return;
    }

    const accounts = knownAccounts();
    if (!accounts.length) {
      warn('No hay ninguna cuenta autorizada todavia.');
      info('Autoriza la primera con: npm run clips -- auth youtube');
      return;
    }

    const { channelOf } = await import('./studio.js');
    for (const account of accounts) {
      let line = `${account.active ? color.green('●') : color.dim('○')} ${color.bold(account.name)}`;
      try {
        const channel = await channelOf(account.token);
        if (channel) {
          const subs = channel.statistics?.hiddenSubscriberCount
            ? ''
            : ` · ${channel.statistics?.subscriberCount ?? 0} subs`;
          const handle = channel.snippet?.customUrl ? ` (${channel.snippet.customUrl})` : '';
          line += color.dim(`  ${channel.snippet?.title || channel.id}${handle}${subs}`);
        } else {
          line += color.dim('  (ese token no tiene canal)');
        }
      } catch (err) {
        line += color.yellow(`  (no pude leerla: ${err.message})`);
      }
      if (account.active) line += color.green('  ← la que sube ahora');
      console.log(`  ${line}`);
    }

    console.log('');
    info('Cambiar de cuenta: npm run clips -- accounts --use <nombre>');
    info('Anadir otra cuenta: npm run clips -- auth youtube --account <nombre>');
  });

program
  .command('add')
  .argument('<name>', 'Nombre visible del streamer')
  .option('-p, --platform <platform>', 'twitch | kick | youtube', 'twitch')
  .option('-c, --channel <channel>', 'Usuario o canal')
  .option('-l, --language <language>', 'es | en | pt...')
  .description('Añade un streamer a la configuracion')
  .action(async (name, options) => {
    const added = await addStreamer({
      name,
      platform: options.platform,
      channel: options.channel,
      language: options.language,
    });
    ok(`Añadido ${added.name} (${added.platform} @${added.channel})`);
  });

program
  .command('run')
  .argument('[name]', 'Streamer de la configuracion')
  .option('--vod <url>', 'URL de un VOD concreto')
  .option('--file <path>', 'Video local en vez de descargar')
  .option('--name <name>', 'Nombre para los clips cuando usas --file')
  .option('-n, --clips <n>', 'Cuantos clips generar')
  .option('--all', 'Procesa todos los streamers de la configuracion')
  .option('--force', 'Ignora caches y rehace el trabajo')
  .option('--no-llm', 'Desactiva el LLM (solo heuristica)')
  .option('--keep-segments', 'Conserva los trozos de video descargados')
  .option('-l, --language <lang>', 'Idioma del audio original (es, en...)')
  .option('--dub <lang>', 'Dobla el clip a otro idioma (es, en, pt...)')
  .description('Genera clips de un VOD (o de un archivo local)')
  .action(async (name, options) => {
    const roster = await loadRoster();
    const targets = [];

    if (options.all) {
      targets.push(...roster.streamers.map((s) => resolveStreamer(roster, s.name)));
    } else if (options.file) {
      targets.push(
        genericStreamer(roster, {
          name: options.name || 'Clip',
          language: roster.defaults.language,
        }),
      );
    } else if (name) {
      targets.push(resolveStreamer(roster, name));
    } else {
      fail('Indica un streamer, --all, o --file <video>');
      process.exitCode = 1;
      return;
    }

    if (options.file && !path.isAbsolute(options.file)) {
      options.file = path.resolve(ROOT, options.file);
    }

    let total = 0;
    for (const streamer of targets) {
      try {
        const result = await runForStreamer({
          streamer,
          vodUrl: options.vod || null,
          localFile: options.file || null,
          clipCount: options.clips ? Number(options.clips) : null,
          force: Boolean(options.force),
          useLlm: options.llm !== false,
          keepSegments: Boolean(options.keepSegments),
          language: options.language || null,
          dubLanguage: options.dub || null,
        });
        total += result.posts.length;
      } catch (err) {
        fail(`${streamer.name}: ${err.message}`);
        process.exitCode = 1;
      }
    }

    if (targets.length > 1) {
      log('');
      ok(`${total} clips generados en total`);
    }
  });

await loadEnv();
await program.parseAsync(process.argv);
