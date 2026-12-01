# Clip Agency — memoria del proyecto

Este archivo se lee automáticamente al empezar a trabajar en esta carpeta.
Si algo aquí contradice una suposición tuya, manda este archivo.

## Qué es

Agencia automatizada de clips verticales de **GTA 6** para YouTube Shorts, con
objetivo de **generar ingresos**. El dueño **no programa**: hay que explicar sin
jerga, en español de España, y no volver a preguntar lo ya decidido aquí.

Canal: **Tus Clips de GTA**.

## Reglas de contenido (decididas por el dueño)

- **Solo GTA 6.** Nada de otros juegos aunque el streamer sea del roster.
  Se comprueba con la **categoría real del clip en Twitch**, no con el título.
  Quedan fuera Just Chatting, GTA V (¡no es 6!), LoL, Fortnite, Minecraft, FIFA…
  Ojo: los clips cortados del **directo** (`output/<streamer>/live/...`) no tienen
  categoría en Twitch; esos se revisan a ojo.
- **Nuevo primero** para buscar (ventana de 24 h y orden por fecha), pero **lo
  que se monta se elige por receta viral, no por ser lo último**. Ver abajo.
- **Criterio viral (19/11, pedido por el dueño: «necesitamos clips virales,
  divertidos, extravagantes, curiosos, chocantes»).** `src/viral.js` puntúa cada
  clip de 0 a 10 con lo que se dice dentro y con la prueba social de Twitch:
  - suma: risas (`jajajaja`, `me parto`), reacción fuerte (`no puede ser`, `wtf`,
    `hostia`, `qué locura`), algo absurdo (`qué haces`, `se ha roto`, `bug`,
    `volando`), caos de GTA (policía, atraco, explosión, atropello, `wasted`) y
    gancho (`mira`, `espera`, `acaba de`), más gritos/interjecciones y **visitas
    por hora** (un clip con muchas visitas en poco tiempo ha funcionado);
  - resta: charla técnica (ajustes, gráficos, menú, parche, descarga, precio) y
    clips con mucho silencio;
  - la cosecha descarga y transcribe un **grupo** (`clips.pool`, 6 por defecto),
    puntúa todos y **monta solo los que pasan `clips.minViral` (4,5)**, de más
    viral a menos. El resto se marca visto y se explica en el log por qué se
    cayó («Fuera (3.2/10): … · Habla de ajustes o menús»).
  - Consecuencia: una pasada tarda más (6 descargas y 6 transcripciones para
    sacar 2-3 clips) y puede salir **cero** de un streamer si ese día no hay
    nada bueno. Es a propósito: mejor cero que relleno.
  - La mesa de revisión enseña la nota viral, las etiquetas y el motivo.
- **Curiosidades del juego (20/11, pedido por el dueño: «clips con gancho y con
  intención, el club, las 6 estrellas, los secretos»).** `src/viral.js` puntúa
  ahora cuatro **temas** con tope de +2,4 en total: secretos/descubrimientos
  («he encontrado», «sabías que», «easter egg», «por primera vez»), **6 estrellas
  / la poli / el ejército / helicópteros**, **sitios del mapa** (club, puticlub,
  hotel, casino, base militar, isla, túnel…) y **física arcade** (flota, rebota,
  se dobla, se rompe, «de locos»). Si además lo enseña con intención («mirad»,
  «vamos a ver», «os enseño», «espera»), suma 0,6 más.
  **«Puticlub» se quitó de la puerta `EXPLICIT`** porque el dueño lo pidió como
  tema; el resto de lo explícito sigue vetado y la escena se revisa a ojo en un
  fotograma antes de aprobar.
  Para que el robot use la receta nueva **hay que reiniciarlo** (el proceso
  carga el módulo al arrancar): Parar / Iniciar robot en la mesa.
- **Españoles primero** en la cosecha: Rubius, Ibai, Auronplay, IlloJuan, TheGrefg,
  DjMaRiiO, Folagor, Axozer, Alexby11. Después los ingleses (xQc, Kai Cenat,
  IShowSpeed) con más audiencia.
- **Todo en español.** De un streamer inglés sale **solo** la versión traducida al
  español (subtítulos en español, audio original). Nunca la versión en inglés.
  - El idioma de origen es el de la config del streamer (`language`), no lo que
    adivine la transcripción: Whisper marcó "es" en clips de xQc y se colaban
    como versión original, con título en inglés.
  - Si el título no se puede traducir, el clip **no se saca** (antes se quedaba
    en inglés y acababa en la cola).
  - `work/reject-english.mjs --apply` descarta cualquier post de la cola que no
    esté en español (aplicado: 4 fuera, los dobles de IShowSpeed y Kai Cenat).
- **Duración 15–60 s.** Menos de 15 s se descarta: no da tiempo a que pase nada.
- **Con audio.** Un clip con la pista muda (≤ −60 dB) no se sube nunca.
- **Título con sentido.** Títulos basura ("gtavi", "robles", "jj", "h", "2", "wa",
  "lag", el nombre del streamer a secas) se sustituyen por la frase más potente
  del clip, con el nombre delante.
- **Nada explícito** (19/11): el dueño avisó de que en el juego hay un hotel/club
  con escenas explícitas y no quiere eso en el canal. `src/viral.js` tiene una
  puerta cerrada (`EXPLICIT`): si el audio dice sexo, desnudos, tetas, culos,
  puticlub, estríper… el clip saca 0 y no entra, aunque sea gracioso. Ojo con no
  meter en la lista palabras de uso normal en España (`polla` como interjección
  dio un falso positivo y se quitó).
  **21/11: para lo visual el dueño cambió el criterio**: una escena explícita no
  se tira, se tapa con borrosidad en la zona (`privacyBlur` de `src/render.js`,
  rectángulo en coordenadas 0..1 del vídeo original). El audio explícito sigue
  fuera porque no se puede tapar, y si la escena es todo el clip se tapa el
  cuerpo entero y se revisan un par de fotogramas antes de dejarlo en la cola.
- **El título de Twitch no sirve para elegir.** En un directo grande mucha gente
  abre clips porque sí: el nombre que le pone la comunidad no dice si el momento
  vale. Se elige por lo que pasa dentro (transcripción + receta viral) y el
  título de nuestro vídeo se escribe **después**, describiendo lo que se ve.
- **Gritos: no se transcriben.** Cuando el clip es todo gritos, Whisper entra
  en bucle y escribe la misma palabra 20 veces: minutos perdidos y un título
  inventado. Antes de transcribir se hace una **escucha de 8 s**
  (`src/harvest.js`); si `src/asr/scream.js` ve una vocal estirada ("Aaaaaah")
  o el mismo bloque en bucle ("¡No! ¡No! ¡No!…"), se corta ahí y la
  transcripción se guarda vacía con `screams: true`. `src/viral.js` lo marca
  `gritos` con nota 0 y motivo «Solo gritos: no hay frase que contar»: no entra
  solo en la cola; si interesa la reacción, se monta a mano con `--only`.
- Contenido buscado: **divertido, curioso o morboso**, de los mejores streamers.
  Lo elige la receta viral de `src/viral.js` (arriba), no el orden de llegada.

## Estilo visual aprobado (no cambiar sin permiso)

- Vertical 9:16, **fondo desenfocado** (layout `blur`, **el de por defecto desde
  el 19/11 por la noche**): la jugada va nítida en una franja horizontal
  centrada (y 640) y arriba y abajo queda el mismo fotograma ampliado y
  desenfocado. El dueño lo aprobó tal cual: «me flipa así con el desenfoque está
  perfecto». **Sin segunda cámara.** El layout `black` (fondo negro tipo cartel,
  franja en y 600) sigue en el código por si algún día lo quiere.
- **Subtítulos en trozos de 3 palabras** (19/11: el dueño dijo que la calidad de
  las letras era mejorable). Antes se pintaba la frase entera de Whisper (hasta
  12 palabras) en letra 62; ahora van por palabras con sus tiempos reales, en
  trozos de 3 palabras / 18 caracteres, en **Anton 78** con contorno 10 y margen
  520. Se leen de un vistazo y no tapan la franja nítida.
- **Subtítulo solo fuera de la imagen nítida** (franja borrosa o hueco negro),
  nunca encima. Los clips
  suelen traer los subtítulos del juego ya quemados abajo: se recorta el **20 %
  inferior** del original (antes 90 px; medido, la línea más alta empieza al 17 %
  del borde inferior, así que con 13 % asomaba media línea = "doble subtítulo").
- **Título arriba**, en la franja desenfocada, **sin recuadro blanco**. Estilo
  desde el 19/11 (referencia Short de Rubius):
  - línea pequeña arriba, en dorado (`#F5D8AF`) y espaciada: `AXOZER · GTA 6`;
  - debajo el titular grande en **blanco**, en minúsculas normales (no mayúsculas),
    **alineado a la izquierda**, contorno fino (no pegatina) e interlineado apretado;
  - ocupa el ancho útil de la franja (hasta 3 líneas), con el tamaño limitado
    también por el alto: nunca invade la franja de vídeo, que empieza en y=600.
- Sobre negro el texto se lee solo: sin recuadros, sin sombras raras.
- **Subtítulos abajo**, en el hueco negro bajo la jugada, posición media.
- Fuente legible estilo GTA: **Anton** (gratis).
- Audio original del clip. **Sin voz sintética** (`dub.voice: false`).
- `captionStyle: card` (`writeTitleCard` en `src/subtitles.js`).
- **Clips de directo**: los cortes publicitarios de Twitch (pantalla morada
  «Commercial break in progress») se cuelan en la grabación. Antes de dejar uno
  en la cola, mirar un fotograma del primer segundo; si es un anuncio, se
  descarta. Pasó el 19/11 con un clip de Auronplay.
- **Títulos del directo**: se quitan muletillas del principio («y ¿y cómo lo
  pago?» → «Cómo lo pago?»), no se cortan palabras colgando («…con») y se evita
  una frase de dos palabras («La vida») como titular.

## Cómo funciona (comandos)

    npm run doctor                      # comprobar entorno
    npm run clips -- harvest <Nombre> --since 24 --max 2
    npm run clips -- shortlist <Nombre> --since 24 --pool 8   # candidatos con su texto, sin montar
    npm run clips -- harvest <Nombre> --only id1,id2            # montar los elegidos a mano
    npm run clips -- review --port 3738 # panel (por defecto en toda la red local)
    npm run clips -- quota              # cupo de subidas que queda
    npm run clips -- stats --days 14    # vistas, retencion, likes y origen (YouTube Analytics)
    npm run clips -- publish --privacy public --limit 40
    npm run clips -- publish --dry-run  # ver qué subiría, sin subir

`publish` **solo** sube `status: "approved"` y salta los ya publicados.

### Botón del robot en el panel (19/11, noche)

Arriba a la derecha de la mesa hay **Iniciar robot** / **Parar**. Arranca
`clips worker` (una pasada cada 30 min, **sin** `--publish`: monta clips, no
sube nada) desde el propio servidor del panel, sin terminal. El proceso se
lanza suelto, así que **sigue vivo aunque cierres la pestaña**; el panel enseña
punto verde, hora de arranque y PID mientras corre. Se para con **Parar**, que
mata solo ese proceso y sus hijos (ffmpeg/yt-dlp). Estado en `work/bot.json` y
lo que va haciendo en `work/bot.log`.

Ojo: si se cae el **panel** (`review`), el botón no puede resucitarlo; hay que
relanzar `npm run clips -- review --port 3738` y pulsar Iniciar robot.

Scripts de apoyo en `work/`:

- `approve-batch.mjs` — marca una lista blanca de clips como aprobados.
- `unapprove-queue.mjs` — devuelve la cola a `pending` (vaciar sin perder nada).
- `check-audio.mjs` — mide el volumen de los clips subidos.
- `reject-non-gta6.mjs` — descarta por categoría de Twitch todo lo que no sea GTA 6.
  Sin `--apply` solo enseña lo que haría.
- `rerender-pending.mjs` — vuelve a pintar con el estilo actual los clips
  pendientes y los aprobados sin subir, sin descargar ni transcribir de nuevo.
  Sin `--apply` solo enseña la lista.

## Ver la mesa en otros dispositivos

- `review` escucha en **toda la red local** (`--host 0.0.0.0`) e imprime las
  direcciones; la primera que sale es la del WiFi real (las vEthernet/WSL son
  virtuales y no las ve el móvil). Para volver a solo-este-PC: `--host 127.0.0.1`.
- En el móvil, misma WiFi: `http://<IP-del-PC>:3738`. Murió si se apaga el PC o
  el móvil sale de la red.
- El cortafuegos de Windows ya permite `node.exe` en el perfil Público (la WiFi de
  casa está marcada como Pública). Si el móvil no carga, mirar aislamiento de
  clientes del router.
- Fuera de casa: túnel temporal de Cloudflare, sin cuenta:
  `work/tools/cloudflared.exe tunnel --url http://127.0.0.1:3738 --no-autoupdate`
  imprime una URL `*.trycloudflare.com`. Cambia en cada arranque y **cualquiera**
  con el enlace entra sin contraseña.

## Límites reales de YouTube (2026)

Son **dos límites distintos**; no confundirlos:

1. **Límite del canal** — cuántos vídeos sube un canal en 24 h. **No está publicado**
   y cuenta igual desde navegador, móvil o API. Hoy en este canal el muro está en
   **10 subidas**. Responde `400 uploadLimitExceeded`. Se sube con **Funciones
   avanzadas** (verificar teléfono y luego identidad o historial).
   https://support.google.com/youtube/answer/9890437
   Ojo: en la tabla oficial, la fila «Subir vídeos y Shorts» tiene la columna del
   **teléfono vacía**; el «límite diario más amplio» llega con **historial del
   canal o identidad**. El teléfono solo da vídeos >15 min, directos y miniaturas.
   Su nivel actual se mira en Studio → Configuración → Canal → Acceso a funciones.
2. **Cuota del proyecto de Google Cloud** — `videos.insert` tiene **100 subidas al
   día por proyecto**, y esa cuota la **comparten todos los canales** que suban con
   la misma app. Resetea a medianoche del Pacífico (≈09:00 en España).

Consecuencias:

- **Borrar vídeos no devuelve cupo.** El contador cuenta subidas hechas en 24 h, no
  los vídeos que existen en el canal.
- Más canales multiplican el tope por canal, pero **no** pasan de 100/día en total
  mientras usen el mismo proyecto. Subir más requiere auditoría de cuota de Google.
- Subir los mismos clips a varios canales es **contenido duplicado**: riesgo de
  strikes y cierre. Canales separados solo con contenido distinto.

### Cómo llegar a las 100 subidas al día

1. **Quitar el muro de ~10 del canal** (es el que frena de verdad): teléfono en
   `youtube.com/verify`, luego Studio → Ajustes → Canal → Funciones avanzadas
   (identidad o historial). Sin eso, `--limit 40` solo consigue 10.
2. **La cuota de 100 es del proyecto de Google Cloud**, no del canal. Para pasar
   de 100: otro proyecto de Google Cloud + otro login OAuth por canal (cada
   proyecto tiene sus 100). Más canales con la **misma** app no suman.
3. **Pedir ampliación de cuota** en Cloud Console → YouTube Data API v3 → Cuotas.
   Google exige auditoría y suele rechazarla para granjas de clips.
4. Antes de cada tanda: `npm run clips -- quota` dice cuántas quedan y cuándo
   resetea (medianoche del Pacífico ≈ 09:00 peninsular).

## Monetización (datos comprobados 19/11/2026)

| Nivel | Suscriptores | Vía Shorts | Qué abre |
|---|---|---|---|
| Fans y Shopping | 500 + 3 subidas/90 d | 3 M vistas/90 d | Membresías, Super Thanks, Shopping |
| Anuncios | 1.000 | 10 M vistas/90 d | Reparto de ingresos (45 % al canal) |

- Desde **1/2/2027**: nuevos solicitantes necesitan **20 M** vistas/90 d; quien ya
  cobre debe mantener **10 M** cada 90 d para seguir ingresando por Shorts.
- 10 M en 90 días ≈ **110.000 vistas/día**.
- **Contenido reutilizado o producido en masa no es elegible.** Clips de streamers
  ajenos subidos en serie caen aquí: hay que transformar de verdad.

## 23/11 (tarde): caza a mano de «los mejores de ayer y hoy»

El dueño pidió clips de 8-10/10, no mediocres, y señaló el momento del **tacón**
de TheGrefg (su novia entrando en el cuarto). Barrido `work/_hunt.mjs 48`
(1.053 clips de 35 canales españoles, GTA 6, ordenado por **visitas/hora**):

- Lo más visto en 48 h: Rubius «Hueles a choto» **35.371 visitas / 10 s**;
  Auronplay «ESTAS BIEN LUCIA?» 6.789 / 30 s; IlloJuan «Easter Eggazo» 3.719 /
  60 s; TheGrefg «a qué huele greg?» 4.004 / 15 s; Auronplay «yeu» 1.984 / 28 s.
- **El tacón no se puede usar.** Sus cuatro clips (`entra sofig`, `tacon gta`,
  `pillan a the grefg en el tacon`, y el de IlloJuan «y sin avisar») son la
  escena del club: bailarina en tanga y audio explícito («tetas», «culo»,
  «foll…»). El audio no se tapa, y tapar el vídeo entero deja 28 s de pantalla
  borrosa. Descartados a mano en la cola.
- **«Hueles a choto» tampoco:** 10 s (por debajo del mínimo de 15) y su VOD ya
  no existe (`video_id: ""`, `vod_offset: null`), así que no hay forma de
  alargarlo con el contexto de alrededor.
- **Subido 23/11 16:2x:** Auronplay «Auronplay prueba ropa en GTA 6 y todo le
  parece de maruja» (antes «yeu») → https://youtube.com/shorts/rLAG3Gf2JkI
  28 s, miniatura puesta. Elegido a ojo tras ver fotogramas: es el único de
  ayer/hoy con momento claro, gracioso y sin nada explícito.
- Rechazados a mano: los 3 del club de TheGrefg, «Con las manos en la
  Vaselina», «yo es que soy muy de…» (audio explícito) y «de la infombra…»
  (transcripción en bucle de gritos).
- Conclusión para el dueño: **el nicho entero está en decenas o pocos miles de
  visitas** y los clips que más corren son justo los morbosos que nuestras
  reglas vetan. No es que no sepamos elegir: los «buenos» de los demás canales
  se saltan esas reglas.

## 23/11 (tarde 2): listón de 40 visitas/hora y dos subidas al día

Decisión del dueño (23/11, «vale hazlo») tras ver que el nicho entero se mueve
en decenas o pocos miles de visitas y que lo que más corre es lo morboso:

- **Solo entra un clip si lleva 40 o más visitas/hora.** Nuevo ajuste
  `defaults.clips.minViewsPerHour: 40` en `config/streamers.json`; lo aplica
  `src/harvest.js` **antes de descargar y transcribir** (ahorra minutos de
  Whisper en clips que no van a ningún lado). Con el listón puesto, la cosecha
  pide 25 clips a Twitch (75 al servidor) y **ordena por visitas/hora**, no por
  fecha: se montan los que más corren, no los últimos. Si ninguno llega, lo dice
  en el log («Ningún clip llega a 40 visitas/hora, el mejor sin ver: X/h») y no
  monta nada. `--only` sigue saltándose el listón, para cuando el dueño o el
  agente eligen a mano.
- Medido en el barrido de 48 h: **10 de 1.053 clips** pasaban el listón. Es un
  filtro duro a propósito: mejor cero que relleno. El tacón y demás escenas del
  club ni siquiera llegan (25 y 23 visitas/hora).
- **Subidas: dos al día como máximo, y solo en dos franjas** (hora de Madrid):
  `18:00-19:00` y `21:30-22:30`. `defaults.publish` queda con `perDay: 2` y
  `minGapMinutes: 60`; las franjas de 14:30 y 23:30 se quitan. Comprobado con
  `publish --dry-run` a las 16:28: «no es franja de subida (18:00-19:00,
  21:30-22:30)».
- **La subida automática sigue apagada.** El robot se arranca sin `--publish`,
  como siempre: monta clips y no sube nada. Para que suba solo hace falta que el
  dueño diga «activa las subidas»; entonces se lanza
  `node src/cli.js worker --publish` (ya limitado a 2/día en esas dos franjas).
- Robot reiniciado para que cargue el listón nuevo (PID 4512, 23/11 16:28).
  Primera pasada: 12 streamers, **0 clips nuevos** (todo lo bueno de las últimas
  24 h ya estaba visto) y el aviso del listón en cada uno.

## 23/11 (tarde 3): purga de la cola — 152 clips borrados

El dueño pidió **no solo** devolver a pendientes los aprobados viejos, sino
**borrar del disco todo lo que no haga falta**, dejando constancia de qué se fue.

- **Criterio aplicado** (`work/_purge.mjs`): una carpeta se queda solo si tiene
  un clip **publicado** (ya está en YouTube) o un clip **no descartado con 40+
  visitas/hora** (el listón nuevo). Todo lo demás se borra: carpeta de salida
  (MP4 vertical + miniatura + posts.json) y carpeta de fuente en `work/`
  (original horizontal, audio, `asr/`, transcripción).
- **Resultado: 152 tarjetas y 135 carpetas borradas.** La cola pasa de **186 a
  34**: 4 aprobadas (las 4 ya subidas) y 30 pendientes que sí pasan el listón.
- **Qué se borró:**
  - **119 pendientes** que no llegaban a 40 visitas/hora (relleno: charla,
    menús, escenas sin momento, clips de 20-30 s con 2-20 visitas).
  - **28 ya descartados**: escenas del club y audio explícito (tacón, ducha,
    «Vaselina», «MADRE MIA»), transcripciones en bucle de gritos, duplicados y
    clips por debajo de 20 s.
  - **5 aprobados viejos sin subir**: Alexby «alucina al ver a Mandy» (58 s),
    Axozer «enseña el mapa» (60 s), DjMaRiiO «DJ HEROE» (30 s), DjMaRiiO
    «FUNAO» (30 s) y Rubius «se encuentra una iguana» (30 s). Eran de 19-21/11
    y no pasaban el listón nuevo.
  - Reparto por streamer: thegrefg 34, rubius 19, auronplay 18, ishowspeed 17,
    kai-cenat 16, djmariio 15, illojuan 14, xqc 8, alexby11 5, axozer 4,
    folagor 2.
- **Listado completo** (título, nota viral, visitas/hora, estado y motivo de cada
  uno) en `work/purga-2026-11-23.json`. **No se puede deshacer**: si algún día
  hiciera falta uno, hay que volver a cosecharlo con `--only`.
- Disco: `output/` baja de 3,3 GB a 709 MB y quedan ~60 GB libres.
- La lógica con la que se decidió es la de ahora: **publicado o 40+ visitas/hora,
  y nada descartado**. Es más trabajada que la de antes (que era «todo lo que se
  descargue, a la cola, y ya veremos»), y es la que hay que usar para limpiar de
  aquí en adelante.

## 23/11 (tarde 4): el formato TOP 3, montado y programado

El dueño preguntó si íbamos a subir un Short con 3 clips y luego pidió montarlo,
enseñárselo y subirlo a la mejor hora. **Hecho, y el formato queda abierto**: es
un recurso para cuando haya tres clips buenos del mismo streamer, no el formato
por defecto.

- **`work/_top3.mjs`** monta el vídeo: renderiza cada tramo con el mismo encuadre
  (sin titular propio), encadena y quema **un solo ASS** con el rótulo
  «ILLOJUAN · GTA 6 / TOP 3 MOMENTOS», la etiqueta 1/3, 2/3, 3/3 al empezar cada
  tramo y los subtítulos de cada clip **desplazados** a su hueco. Para otro
  streamer se cambian las tres líneas de `SEGMENTS`.
- **Arreglos de subtítulos para un vídeo largo** (el chunker de 3 palabras se
  solapaba: en 90 s salían 29 líneas dobles): recorta cada trozo hasta el
  principio del siguiente, tira trozos sin letras y los que repiten lo anterior.
  Resultado: 59 líneas, **0 solapes**. Además hay un mapa `FIXES` para corregir
  a mano lo que Whisper inventa («iguala» → «iguana», «Buani de coño» →
  «¡Ni de coña!») y para **borrar** los trozos que no se entienden: es mejor el
  hueco que una frase falsa.
- **Elegidos** (todos por encima del listón): «Tas bien? lmao» (368 visitas/h),
  «Vaya trickshot» (102) y «Que miras?» (98). 90,3 s, 1080×1920, audio a −19 dB.
- **Descartados en el proceso, por lo que se vio**: «Y sin avisar» (escena del
  club), «Trevor en la radio» (15 s de cartel estático del feed al principio),
  «W Michael Jackson» (su audio es la canción: Whisper escribió «mi esperma» →
  subtítulos basura) y «Mi bici» (todo de noche, casi negro).
- **Subido el 23/11 a las 18:00:12** → https://youtube.com/shorts/lCQ5D3XXsmo
  («TOP 3: lo mejor de IlloJuan en GTA 6»), miniatura puesta, oEmbed devuelve el
  título y el canal. Log: `work/top3-publish.log`.
- **Segundo Short de la noche, 21:30**: xQc «consiguió el final de Bonnie y Clyde
  en GTA 6» (445 visitas/h, 60 s, escena limpia en el descapotable, subtítulos en
  español). Aprobado y programado con `work/_pub_2130.sh`; log en
  `work/xqc-publish.log`.
- **«GOTY» de TheGrefg (244 visitas/h) se tiró**: al mirar fotogramas era otra vez
  el club, con desnudo y el subtítulo «pezón». Rechazado, carpeta borrada y
  anotado en `work/purga-2026-11-23.json`. Con 40+ visitas/hora no basta: el
  club sigue colándose por los ojos.
- **Subida programada a las 18:00** con `work/_pub_top3.sh` en segundo plano
  (espera a la franja, sube con `publish-picked.mjs` y pone miniatura; log en
  `work/top3-publish.log`). Va como un `posts.json` normal en
  `output/illojuan/clips/Top3IlloJuan-2026-11-23/`, así que la mesa y el resto
  de scripts lo ven como un clip más.

## Estado (actualizar al final de cada tanda)

- Subidos al canal: 18 Shorts (8 de días previos + 10 del 19/11).
- De los 10 del 19/11, el dueño borrará casi todos: los 2 mudos
  (`wtf is gta bro`, `wtf es gta hermano`) y los 3 en inglés de IShowSpeed.
- Cola de subida: los aprobados **no se suben** hasta que él lo pida.
- 19/11: pasada `reject-non-gta6` → 17 clips descartados (Just Chatting, GTA V,
  LoL, Fortnite, uno de xQc). Quedan 5 sin categoría (clips de directo) para
  revisar a ojo.
- 19/11 (tarde): estilo de titular nuevo (kicker dorado + titular blanco a la
  izquierda) y recorte del 20 % inferior. Rehechos con `rerender-pending.mjs` los
  5 pendientes y los 10 aprobados sin subir (15 clips, 0 fallos). Los emojis del
  titular se quitan al pintar porque Anton no los tiene.
- 19/11 (noche, pendiente de su decisión): comparación desenfoque vs negro en
  `output/_preview/compare.html` (dos clips, mismo título y subtítulos).
- 19/11 (noche): composición tipo cartel copiada del Short de ejemplo → fondo
  negro (`layout: black`), jugada en franja centrada en y=600 y subtítulos en el
  hueco de abajo. Sin segunda cámara. Los 15 clips rehechos otra vez con ella.
- **19/11 (tarde-noche, hecho): desenfoque aprobado** («me flipa así con el
  desenfoque está perfecto») → `layout: blur` es el de por defecto en
  `config.js` y `config/streamers.json`. Repintados los 13 clips de la cola con
  fuente local (`rerender-pending.mjs --apply`): 13/13, 0 fallos.
- **19/11 cosecha de 24 h**: 12 clips nuevos (Rubius 2, Auronplay 2, IlloJuan 1,
  TheGrefg 2, DjMaRiiO 2, Axozer 2, Kai Cenat 1 traducido). Ibai sin clips.
  Folagor, Alexby11, xQc e IShowSpeed se repitieron con `--max 5` porque sus dos
  más nuevos eran cortos o falló la traducción.
- **19/11 clips en directo** (los que estaban emitiendo GTA 6): Auronplay 1,
  Axozer 2, DjMaRiiO 2. Uno de Auronplay descartado por empezar con publicidad.
- **19/11 títulos**: `weakTitle` ya detecta masetas de teclado (casi sin
  vocales), títulos del directo copiados (`(DROPS) … | Suscríbete …`) y ya no
  marca como basura un titular largo que empieza por el nombre del streamer
  (antes «Axozer enseña el mapa…» se consideraba malo). `work/retitle-weak.mjs`
  arregla los ya montados: coge la mejor frase del clip y los repinta.
- **19/11 (noche, hecho): criterio viral.** El dueño dijo que algunos clips no
  eran coherentes y pidió «clips virales, divertidos, extravagantes, curiosos,
  chocantes». Hasta ahora la cosecha montaba **los más recientes** de Twitch sin
  puntuar nada (las visitas solo eran filtro mínimo): de ahí los clips sosos.
  Ahora `src/viral.js` puntúa cada clip (risas, reacción, absurdo, caos de GTA,
  gancho, gritos y visitas/hora, restando charla técnica y silencios), la
  cosecha escucha un grupo de 6 (`clips.pool`) y solo monta los que pasan
  `clips.minViral` (4,5), de más viral a menos. La mesa enseña nota, etiquetas
  y motivo; el log dice por qué se cae cada descartado.
- **19/11 (noche, hecho): subtítulos.** Trozos de 3 palabras con tiempos reales
  (antes la frase entera de hasta 12) y Anton 78 con contorno 10: se leen mucho
  mejor. Comprobado en un fotograma real de un clip de Auronplay.
- **19/11 (noche): transcripción.** Probado `Xenova/whisper-medium`: escribe
  mejor (acentos, puntuación, «o sea»), pero tarda **317 s por 28 s de audio** y
  deja el PC a 0,3 GB de RAM libre → no vale en este equipo. Se queda
  `whisper-small`. Para subir calidad de verdad hay que usar
  `ASR_BACKEND=api` (necesita clave de un servicio de transcripción) o un PC con
  más RAM.
- **19/11 (noche, hecho): modo curador.** El dueño pidió que los clips los
  elija el agente y no solo la fórmula. Dos comandos nuevos:
  `clips shortlist <Nombre> --pool 8` descarga y escucha candidatos y deja una
  lista con texto, visitas y nota (no monta nada, no toca la cola) y
  `clips harvest <Nombre> --only id1,id2` monta exactamente los elegidos, sin
  filtros ni listón. Primera tanda: 4 candidatos de IlloJuan, 8 de Auronplay y
  8 de Rubius → elegidos **2 de Rubius** (iguana atropellada y el minuto de
  silencio por el guacamayo), con título reescrito a mano y repintados. El resto
  fuera por charla, silencio o **transcripción rota** (Whisper entra en bucle
  con los gritos: «¿Qué haces?» 29 veces seguidas). «EL SORDO» de IlloJuan ya
  estaba aprobado en la cola y no se tocó.
- **19/11 (noche, hecho): limpieza por contenido.** Se puntuaron los 41 clips
  sin subir leyendo su transcripción (no el título). Resultado: 15 rechazados
  (11 con transcripción rota por bucles de Whisper, 3 de charla técnica, 1 sin
  momento), 2 explícitos más fuera (IlloJuan «EL SORDO» y uno de TheGrefg del
  club) y 2 títulos reescritos y repintados a lo que de verdad pasa
  («TheGrefg intenta atracar a Jason y acaba aparcando la moto», «Rubius se
  encariña con una iguana y se niega a atropellarla»). Del material actual solo
  ~5 aguantan el listón: el resto era relleno.
- **19/11 (noche, hecho): gritos y título de TheGrefg.** El clip de TheGrefg
  pasa a «TheGrefg quiere montar un atraco y acaba atracando la moto» (58
  caracteres; con «en GTA 6» se cortaba en la tercera línea) y está repintado y
  revisado en un fotograma real. La escucha corta de gritos se probó con el clip
  de Alexby de los alaridos: 28 s en vez de transcribir el minuto entero, y
  queda marcado `gritos`.
- **19/11 (noche, hecho): botón para arrancar el robot.** Antes el robot solo
  se lanzaba desde una terminal, así que al cerrar esa pestaña se moría y no
  había forma de volver a arrancarlo desde la mesa. Ahora el panel tiene
  **Iniciar robot / Parar** (`src/bot.js`, `GET /api/bot`, `POST /api/bot/start`
  y `POST /api/bot/stop`): arranca `worker` despegado (sobrevive al cierre de la
  pestaña), enseña PID y hora, y para solo su propio proceso. Probado de verdad:
  arrancó, descargó un clip y se paró sin dejar procesos colgando.
- **19/11 (noche 2, hecho): cosecha nueva + TheGrefg en directo.** Se relanzó
  la cosecha con las reglas actuales y, a la vez, `clips live TheGrefg`
  (segmentos de 20 s, pico por chat+volumen) para cazar las **6 estrellas**.
  Hubo tres sesiones de escucha (umbral 1,5 / 2 / 2,6) y 14 clips, pero **las 6
  estrellas no llegaron** en toda la noche: el directo va de sorteos de códigos
  de GTA 6 cada 30 min y de partidas normales. Del directo se quedan **3**,
  retitulados con gancho y repintados: «Pasa la policía justo cuando no tenía
  que pasar», «Dice que el tiro ha sido perfecto… y no le ha dado» y «Uno acaba
  comido por un tiburón en plena boda». El resto
  fuera a mano: cortes publicitarios, frases sueltas, charla de suscriptores y
  un clip cuyo audio era el diálogo del juego en inglés.
- **19/11 (noche 2): `rerender-pending.mjs` y clips del directo.** El script
  solo miraba `work/<streamer>/.../clip.mp4`; ahora, si no lo encuentra, busca
  `clip_01`, `clip_02`… de la sesión y saca las palabras de `asr/` (cada chunk
  con su offset). Sin eso, retitular un clip de directo dejaba el vídeo con el
  título viejo quemado.
- **19/11 (noche 2): RAM.** Cosecha y escucha a la vez dejan el PC a 0,1 GB
  libre (dos whisper-small en paralelo). Se paró la cosecha tres veces; lo ya
  descargado no se pierde porque los clips vistos no se repiten.
- **19/11 (noche 2): descartes a mano.** Fuera «pajin» y «mandy» (Rubius, charla
  de despedida), «parece un niño de 13 años» y «jajjajajaaja» (Auronplay, doble
  sentido y lenguaje explícito) y «ERROR HISTORICO: IlloJuan borra GTA VI»
  (8/10, pero son 60 s de la pantalla de descarga: menús, sin jugada). Queda
  «Auronplay revienta el coche y se queda flipando» (4,7/10).
- **19/11 (noche 2): el club se cuela por los ojos.** La puerta `EXPLICIT` de
  `src/viral.js` lee el audio, así que no ve una escena de club con bailarinas
  en tanga. Un clip de DjMaRiiO (6,4/10) pasó el filtro y se descartó al mirar
  el fotograma. Antes de aprobar, mirar siempre un fotograma del MP4 real.
- **19/11 (noche 2): ojo con los acentos por `curl`.** Mandar el título en JSON
  desde `curl` en Git Bash rompe los acentos («tibur�n»). Los cambios de título
  se hacen con `node -e` + `fetch`, que escribe UTF-8.
- Cola actual del panel (20/11): 4 pendientes, 26 aprobados (5 ya subidos
  hoy), 132 descartados (162 total).
  Los 4 pendientes: «Auronplay revienta el coche y se queda flipando»,
  «Pasa la policía justo cuando no tenía que pasar», «Dice que el tiro ha sido
  perfecto… y no le ha dado» y «Uno acaba comido por un tiburón en plena boda».
  5 de los pendientes no tienen ni fuente ni transcripción (clips de directo
  antiguos, `work/` limpio): no se pueden juzgar sin volver a bajarlos.
- **20/11 (tarde, hecho): robot relanzado.** Llevaba parado desde el 19/11 a
  las 20:09 (murió transcribiendo). Arrancado desde el panel con
  `POST /api/bot/start` (PID nuevo): vuelve a cosechar cada 30 min y ya está
  descartando por nota (4,2 «lo dice gritando», 3,6 «mucho silencio»).
- **20/11: TheGrefg ya no está en directo.** El directo terminó de madrugada; la
  escucha relanzada salió sola con «no está en directo». **Las 6 estrellas no
  llegaron.** Cuando vuelva a emitir hay que relanzar `clips live TheGrefg`.
- **20/11 (tarde, hecho): 5 Shorts subidos** (públicos, canal 10/día):
  Rubius iguana (`bq6Z5URZccE`), Rubius cocodrilo (`x1g6wyc9row`), Rubius
  guacamayo (`IDwuH1WUcRU`), TheGrefg atraco (`jzJy6EpZUd0`) y Axozer robar el
  coche por favor (`vOzREn9JweA`). Se eligieron a mano por nota viral, título y
  fotograma (los demás aprobados eran charla, estilo viejo o del club).
- **20/11: tercer botón «Subir» en la mesa.** Cada tarjeta tiene ahora
  **Aprobar · Rechazar · Subir**. Subir guarda lo que hay en el formulario
  (título, hashtags, descripción), aprueba el clip y lo manda a YouTube público
  en un solo clic (`POST /api/clips/upload` → `uploadClip()` en
  `src/review-server.js`, con el mismo control de audio mudo ≤ −60 dB). Si ya
  estaba subido devuelve su enlace sin gastar cupo, y la tarjeta cambia el botón
  por **Ver en YouTube**. La lista `/api/clips` ya trae `published`.
- **20/11: al reiniciar la mesa, `taskkill //T` se lleva el robot.** El robot
  arrancado desde el panel es hijo del panel; el `/T` lo mata también (pasó al
  reiniciar para cargar el botón nuevo). Después de reiniciar la mesa hay que
  volver a pulsar **Iniciar robot**.
- **20/11: estudio de visitas y horas (`work/youtube-stats2.mjs`).** Lee la
  página pública de cada Short y guarda `work/youtube-stats.json` (visitas,
  likes, fecha real de publicación). Resultado: **27 subidos, 15 vivos, 17
  visitas, 2 likes**; **12 devuelven 404** (los del 19/11 menos dos y tres del
  18/11) y casi todos eran **parejas del mismo clip en inglés y español** → si
  los retiró YouTube por spam, el canal está tocado; hay que mirarlo en Studio.
  Ninguna franja horaria destaca (13:05 y 15:43 concentran las 17 visitas; los 9
  del 20/11, 0). Con este volumen **no se puede elegir «el mejor clip» con
  datos**. Informe en el documento «Estudio de los Shorts de Tus Clips de GTA».
- **20/11: los 4 DjMaRiiO de las 14:20 los subió el dueño** con el botón
  «Subir» nuevo (el endpoint real, no una prueba). Funcionó.
- **20/11: `work/publish-picked.mjs`.** Sube **solo** los aprobados que se le
  pasen por id, en ese orden, con el mismo control de audio y dejando el
  `published` en `posts.json`. Ojo: carga `.env` con `loadEnv()` al principio;
  sin eso `youtubeConfigured()` falla aunque el token esté guardado.
- **20/11: cupo.** Tras esos 5, al canal le quedan **5 subidas hoy** (muro de 10
  cada 24 h; la primera de la tanda libera sitio el 21/11 a las ~14:11). Cuota
  del proyecto: 0 de 100 usada. Quedan 8 aprobados con archivo, todos flojos.
- **20/11 (hecho): permiso de lectura + `clips stats`.** El token solo tenía
  `youtube.upload`, así que no había forma de ver retención ni de dónde vienen
  las visitas. Ahora `clips auth youtube` pide **tres** permisos (subir, leer el
  canal y leer estadísticas) y hay comando nuevo:
  `npm run clips -- stats --days 14` enseña por vídeo vistas, retención media,
  duración media vista, likes, comentarios y suscriptores ganados, más el total
  del canal y el origen del tráfico; guarda todo en `work/studio-stats.json`.
  Con `--ids a,b,c` mira vídeos concretos (marca los que ya no existen).
  Ojo: **impresiones y CTR de miniatura no los da esta API** (son informes
  masivos de otra API y en Shorts casi no existen porque no hay miniatura que
  clicar). Para eso queda Studio a mano. Además hay que tener habilitada la
  «YouTube Analytics API» en el proyecto de Google Cloud.
- **20/11 (hecho): cambiar de cuenta.** `clips auth youtube` abre **siempre** el
  selector de cuenta de Google (`prompt=select_account`), así que se puede
  entrar con la cuenta personal o con el canal de marca sin cerrar sesión.
  Para tener varias guardadas: `clips auth youtube --account canal2` (cada una
  vive en su clave `YOUTUBE_REFRESH_TOKEN_<NOMBRE>` del `.env`),
  `npm run clips -- accounts` enseña las que hay con el nombre real del canal
  y marca la activa, y `--use <nombre>` cambia la que sube.
  Si se reautoriza **sin** nombre y es otra cuenta, la de antes se guarda como
  `anterior` (se vuelve con `--use anterior`).
  Tras cambiar de cuenta hay que **reiniciar la mesa y el robot**: leen el `.env`
  al arrancar y si no siguen subiendo con la vieja.
- **20/11 (hecho): lectura de estadísticas conectada.** Token nuevo con
  `youtube.readonly` + `yt-analytics.readonly` (cuenta `principal`; la de solo
  subida quedó como `anterior`). Hubo que **habilitar la YouTube Analytics API**
  en el proyecto `114425865761` (sin eso: `403 SERVICE_DISABLED`).
  Aprendido a golpes: la consulta por vídeo necesita `dimensions=video` **y**
  `filters=video==id1,id2` — con `filter` (singular) o sin filtro devuelve
  `400 The query is not supported`.
  **Sorpresa**: con todo bien, Analytics devuelve **0 vistas, 0 minutos y 0
  suscriptores** en 365 días, mientras la API pública cuenta 18 visitas y 2
  likes. O el canal es demasiado nuevo para que YouTube haya procesado sus
  estadísticas, o no está siendo elegible para ellas: hay que volver a mirar en
  24-48 h antes de sacar conclusiones de retención.
  Para autorizar hay un atajo: con la espera abierta, `http://localhost:4843`
  redirige solo a Google (no hay que copiar la URL larga, que se corta).
  El informe «Estudio de los Shorts de Tus Clips de GTA (20/11)» quedó actualizado
  con estos datos (rev. 3): 15 vivos, 18 visitas (el canal marca 17), 2 likes,
  0 comentarios y 0 subs; los 10 del 20/11 en 9 minutos suman **1 visita** y los
  4 de DjMaRiiO en 42 s, cero → la ráfaga es el único patrón claro.
- **20/11 (hecho): reparto de subidas en 24 h.** Decisión del dueño: no renunciar
  a las 10 del cupo, pero **espaciarlas todo el día**. `publish` acepta
  `--per-day <n>` (tope en 24 h) y `--gap <min>` (hueco mínimo entre dos
  subidas); el robot (`worker --publish`) los aplica por defecto a **10/día y
  144 min** (≈ uno cada 2 h 24 min, o sea 10 repartidos en ~22 h) y **sube 1 por
  pasada**. Si no toca, dice el motivo y no gasta cupo ni cola.
  Ojo: el reparto solo sirve si hay 10 clips aprobados y buenos al día; la
  cosecha saca 2-3. Si la cola no da, se sube lo que haya: mejor cero que relleno.
- Mesa levantada en el puerto **3738** (el 3737 es de otra pestaña), accesible en
  la red local y por túnel `trycloudflare` mientras el PC siga encendido.
- Límite del canal agotado el 19/11; se libera a las ~24 h de la última subida.
- Cosecha nueva del 19/11 hecha con las reglas actuales (españoles, 12 h, 2 por
  streamer). 19 clips antiguos marcados como `rejected` por durar < 15 s.

## 20/11 (noche): mirar a cuatro españoles en directo, sin preguntar

Cuando el dueño dijo «selecciona 4 streamers y míralos, pero hazlo sin que te lo
pida», los cuatro que estaban emitiendo **GTA 6** ese momento eran **Auronplay**
(62,5 k), **DjMaRiiO** (12 k), **Axozer** (688) y **Alexby11** (851). Rubius,
Ibai, IlloJuan, TheGrefg, Folagor y xQc estaban apagados.

- `work/watch-four.sh` los escucha **en cadena y de uno en uno** (regla de RAM):
  1 h por streamer, segmentos de 20 s, clip de 45 s, umbral 2,2 y **máximo 2
  clips** por sesión. No sube nada: lo que salga va a la cola de la mesa.
- Se lanza en segundo plano: `nohup bash work/watch-four.sh > work/live-four.log 2>&1 &`
  y el PID queda en `work/live-four.pid`. El avance se lee con
  `tail -f work/live-four.log`; los clips caen en `output/<Streamer>/live/<fecha>/`.
- Elegir siempre **a quién está emitiendo GTA 6 en ese momento**, no a los cuatro
de la lista fija: eso se mira con `fetchStream` de `src/twitch.js`.

## Convenciones de trabajo

- No preguntar lo que ya está decidido en este archivo.
- No subir nada sin que lo pida; `publish` solo cuando lo diga.
- Antes de dar algo por bueno: comprobar audio y duración del MP4 real.
- Decir siempre qué se comprobó y qué no.
- **Una escucha de directo a la vez.** Este PC tiene 7,7 GB de RAM: la cosecha
  más una escucha ya van justas, y dos transcripciones simultáneas lo dejan sin
  memoria y se quedan minutos en «transcribiendo…». Mejor en cadena: cosecha →
  directo → directo.
- Al cosechar, `--max 2` coge solo los dos clips más nuevos y a veces los dos son
  cortos (< 20 s), así que el streamer se queda a cero. En ese caso repetir con
  `--max 5` (los ya vistos no se repiten).

## 21/11 (tarde): canal ajeno, cosecha de los 4 en directo y repintado

- **Canal analizado: Mira Esto (@MiraEstoMomentos)**, 586 subs, 28 vídeos,
  2.259.760 vistas, creado el 6/10/2026. No es un canal de GTA: es humor
  general de streamers españoles. Tres vídeos (TheGrefg Frank de la Jungla
  1,2 M; Pereira «mira mi vena» 553 K; Pereira/Agustín 366 K) suman ~94 %
  de las vistas; la mediana ronda 558 y los últimos subidos están en 16–121.
  Su clip de GTA 6 («Speed con GTA») tiene 25 vistas: el nicho GTA no les
  funciona; les funciona el momento humano que se entiende sin contexto.
- **Cosecha del 21/11 (16:15–16:30)**, con el robot parado para no tener dos
  transcripciones: Auronplay 2 clips, DjMaRiiO 1, Axozer y Alexby11 sin
  novedades. Los tres nuevos se descartaron al mirar transcripción/fotograma:
  «DUCHITA DIA 4» (escena de ducha; luego tapada con borrosidad y devuelta a la
  cola como «DjMaRiiO no encuentra el ángulo en la ducha de GTA 6»),
  «Defensor de las Girls» («sopla polla», 60 s de relleno) y «que locura»
  (escena con subtítulos en inglés, sin reacción). Fuera también «MOMENTO
  COXINO» (transcripción en bucle),
  «FINAL DE GTA VI» (duplicado) y «Grand Theft Auto VI clip at 9h33m35s»
  (solo diálogo de escena).
- **5 clips retitulados y repintados** (`rerender-pending --only=…`, 0 fallos):
  «TheGrefg pierde la misión por culpa de una orca», «TheGrefg alucina con
  GTA 6 en primera persona», «TheGrefg atropella a una vecina y no sabe qué
  hacer», «IShowSpeed se emociona con el final de GTA 6» y «Kai Cenat no se
  cree quién sale en GTA 6».
- **Robot reiniciado** a las 16:34 (PID 18176).
- **3 Shorts subidos a mano (21/11, 17:58)**, elegidos por nota y reglas, con
  la web comprobada después (la página devuelve el título nuevo):
  - TheGrefg atropella a una vecina y no sabe qué hacer → https://youtube.com/shorts/xEz5Z-FDk-4
  - TheGrefg alucina con GTA 6 en primera persona → https://youtube.com/shorts/8cvrGbn_JMA
  - DjMaRiiO no encuentra el avión que ve todo el chat → https://youtube.com/shorts/mqDIl0h61-A
  Fuera de la tanda: «MADRE MIA» (hotel explícito y doble sentido), «Vaya
  hostia» (transcripción en bucle) y «Atrapado» (duplicado de «Pasa la policía
  justo cuando no tenía que pasar»). Los de IShowSpeed y Kai no se subieron
  porque los subtítulos quemados siguen en inglés (fallo de traducción):
  revisar `buildSubLines`/dub antes de usarlos.
- Tras la tanda: **5 aprobados esperando** y **65 pendientes**; el robot sigue
  cosechando pero no sube (se arranca sin `--publish`).
- **Medición a 48 h (acordado con el dueño).** Baseline del 21/11 a las 18:00:
  los 3 Shorts con **0 visitas, 0 likes**, `playability: OK` y
  `shortsEligible: true`. El 23/11 sobre las 18:00, ejecutar
  `node work/youtube-stats2.mjs` y comparar: si pasan de ~100 visitas, el
  criterio de gancho funciona; si siguen en 0–20, el freno es el arranque del
  canal, no la selección. Ojo: `work/youtube-stats.json` solo lista los 3
  porque el resto de `posts.json` está archivado en frío; el canal marca 18
  vídeos. La siguiente tanda, **espaciada** (no varios a la vez).
- **Miniaturas (22/11).** Hasta el 21/11 las subidas iban sin miniatura: YouTube
  ponía un fotograma automático. Ahora `uploadShort` no la manda pero
  `publishOne` y `work/publish-picked.mjs` sí, con `setThumbnail()`
  (`src/youtube.js`) y el `poster` vertical del render; si falla, el vídeo se
  queda subido igual. Puestas a los 3 ya publicados con
  `node work/apply-thumbnails.mjs [--apply] [ids]` (3 de 3, sin error).
  Ojo: en el feed de Shorts la miniatura no se ve (reproduce solo); cuenta en
  la página del canal, búsqueda y parrilla.
- Estado 22/11: los 3 salen en las pestañas Shorts y Vídeos del canal;
  visitas 1 / 1 / 0. `work/shorts-baseline.json` guarda esa foto.
- **Suscriptores reales 22/11 (API `channels.list`, no a ojo): 0.** El canal
  `UCwdiqh_V1jSYk8BGUuCBRbg` tiene 0 suscriptores, **32 visitas en total y 18
  vídeos** (media < 2 visitas por vídeo). La web no muestra la cifra (YouTube la
  oculta con 0 o si está oculta en Studio). Corrección: el «8 suscriptores» que
  se dijo el 22/11 era un error, no un dato medido. Comprobación:
  `node work/_subs.mjs`. Consecuencia: los 0-1 visitas de los 3 nuevos son el
  comportamiento normal de un canal sin audiencia, no un fallo de miniatura.
- **Redes (22/11, pedido del dueño): no se pueden crear desde aquí.** TikTok,
  Instagram y Discord exigen teléfono/correo, captcha y aceptar condiciones, y
  automatizarlo va contra sus normas. Preparado para que lo abra él en 5 min por
  red: `work/social-setup.md` (pasos, usuario `tusclipsdegta6`, bios listas para
  copiar, canales de Discord y el aviso de contenido reutilizado) y logo
  cuadrado en `output/social/logo-1080.png` (1080×1080, fondo del clip de
  TheGrefg muy desenfocado + «TUS CLIPS» / «DE GTA» en Anton, generado con
  ffmpeg `drawtext` y `assets/fonts/anton.ttf`). Correo común:
  `tusclipsdegta6@gmail.com`. Subir desde el PC (`tiktok.com/upload`,
  `instagram.com`) para no pasar los MP4 al móvil.
- **Textos de redes (22/11):** `work/social-captions.md` tiene los tres primeros
  TikTok/Reels listos para copiar (avión de DjMaRiiO primero por ser 30 s y
  entenderse sin contexto; luego vecina y primera persona de TheGrefg), con
  hashtags distintos a los de YouTube y un primer comentario para empujar
  interacción. Regla: un clip al día y a distinta hora que el Short.
- **Franjas de subida (22/11, pedido del dueño).** `defaults.publish` en
  `config/streamers.json`: `windows: 14:30-15:30, 18:00-19:00, 21:30-22:30,
  23:30-00:30` (hora de Madrid, con ventana nocturna que cruza medianoche),
  `perDay: 4`, `minGapMinutes: 60`. `insideWindows()` en `src/publish.js` corta
  la subida fuera de franja; el worker y `publish` la leen de la config (opción
  `--windows` para forzar otra). Probado a 7 horas distintas y con dry-run real
  a las 20:01 («no es franja de subida»). Sin franjas configuradas se sube a
  cualquier hora. **Ojo: subir automático sigue exigiendo que el clip esté
  `approved`**; el robot de la mesa arranca sin `--publish`.
- **Barrido de clips 22/11 19:59** (`work/_scan-gta.mjs <horas>`, guarda
  `work/scan-gta.json`): 12 h, GTA 6 (id de Twitch «Grand Theft Auto VI»),
  españoles en directo + roster. Lo más visto es **128 visitas / 5 s**
  (IlloJuan «rraaawr»), 105 (Rubius), 80 (IlloJuan «Coño, dinero!»). Nada viral:
  el nicho se mueve en decenas de visitas. **Kick no está integrado** (solo
  Twitch; no hay endpoint global de clips por juego, hay que ir canal por
  canal).
- **Cosecha de esos tres (22/11):** IlloJuan «Coño, dinero!» 4,3 (modo foto con
  la rejilla y «así que reiniciamos»), Rubius «jumps» 4,1 (playa, NPC en bikini,
  sin momento), DjMaRiiO «ROMPE HUEVOS 3000» 4,0 (dos NPC en ropa interior).
  Los tres con transcripción vacía. **Ninguno se aprueba**: se quedan en
  `pending` para que los vea en la mesa. El robot se paró para cosechar y se
  volvió a arrancar (PID 8440).

## 23/11 (noche): el reloj de 3 horas, trabajando sin dormir

A las 18:53:52 se paró el robot del panel (iba cada 30 min) y se arrancó
`work/_reloj_3h.sh`: un bucle que da **pasadas de `worker --once` seguidas**,
sin la siesta de 30 minutos, de 18:53 a **21:53** (3 horas). Log: `work/reloj.log`.
- Cada pasada tarda **5-6 minutos** y suele sacar ~2 clips nuevos.
- Sin `--publish`: el reloj solo cosecha y monta; las subidas siguen yendo por
  `work/publish-picked.mjs` y por las franjas de la config.
- Se paró el robot del panel para no tener dos cosechando a la vez (7,7 GB de RAM).
  Mientras dure el reloj, **el panel enseña el robot como parado**: es normal, el
  reloj vive fuera de él. Al acabar, arrancarlo otra vez desde el panel.
- El disco no se movió en la primera pasada (59 GB libres). A este ritmo la cola
  puede crecer bastante: habrá que purgar otra vez con el criterio de siempre.

## 23/11 (noche 2): una sola pieza al día, y nada de xQc

Decisión del dueño: «solo sube 1 recopilación o 1 clip suelto, probemos esa
fórmula, y que no sean de xQc».

- **Se canceló el Short de xQc de las 21:30** (`work/_pub_2130.sh` parado, proceso
  muerto) y el clip volvió a `pending`: no se subió ni gasta cupo. Sigue en la
  cola por si algún día se quiere, pero **xQc queda fuera del canal** por orden
  del dueño (audio en inglés; solo va con subtítulos traducidos y no convence).
- **Esta noche la pieza única es el TOP 3** que ya salió a las 18:00:12
  (https://youtube.com/shorts/lCQ5D3XXsmo). No se sube nada más.
- **`defaults.publish.perDay` pasa de 2 a 1** en `config/streamers.json`: la
  fórmula que se prueba es **una pieza al día**, sea recopilación o clip suelto.
  Las franjas siguen 18:00-19:00 y 21:30-22:30; con una al día, la de las 18:00
  es la que manda y la de la noche queda por si se retrasa.
- Para volver a dos al día: poner `perDay: 2`.

## 23/11 (noche 3): el TOP 3 quedó ilegible y se subieron dos clips sueltos

El TOP 3 (`lCQ5D3XXsmo`) está **publicado pero bloqueado en 249 países**
(reclamación de Content ID; `privacyStatus: public`, `uploadStatus: processed`,
sin `rejectionReason`). En la página de reproducción da `UNPLAYABLE` / «El vídeo
no está disponible» y 0 formatos, así que no lo ve nadie. El dueño no pudo
borrarlo ni desde Studio, y la API tampoco puede: el token no trae permiso de
borrado ni de cambiar privacidad (solo `youtube.readonly`, `youtube.upload`,
`yt-analytics.readonly`; `src/youtube.js` ya incluye el scope `youtube` para
cuando se reautorice con `npm run clips -- auth youtube`).

Por eso, a petición del dueño, esa noche se subieron **dos clips sueltos** (sin
xQc, los dos con más nota de la cola):

- **`zpdCfQ98l3k`** — «tas bien? lmao» (IlloJuan, 29 s, 368 visitas/h, nota 6.4),
  subido 21:54, miniatura puesta.
- **`AvrplV2Snn8`** — «No te quiero joder el coche bro!!» (DjMaRiiO, 22 s, nota
  7.1, la más alta de la cola), subido **00:54:59 del 24/11**, o sea **fuera de
  las franjas 18:00-19:00 y 21:30-22:30** y ya pasado el día. Fue un error de
  procedimiento: `work/publish-picked.mjs` **no comprueba franjas** (es una
  subida a mano) y en ese momento no se miró el reloj — el turno había quedado
  parado por una desconexión y se dio por hecho que seguía siendo la noche del
  23. **Antes de cualquier subida a mano: comprobar `date` y la franja.**
  Miniatura puesta. **Se recortó a
  21,9 s** porque los últimos 8 s del render venían en negro (la pantalla del
  directo se apagó); el original está en
  `output/djmariio/clips/BlitheAntsyFriesBudStar-.../_orig_backup.bin`. Al
  elegir clip, `blackdetect` (`d=0.4:pix_th=0.10`) es obligatorio: hay más
  renders con cola negra.

Los dos verificados después de subir: `public`, `processed`, **0 países
bloqueados**, 249 permitidos y `status: OK` con formatos en la página. Ojo:
`youtubei/v1/player` con cliente WEB devuelve `UNPLAYABLE` («Es necesario volver
a cargar la página») en vídeos recién subidos aunque estén perfectos; la prueba
fiable es leer `ytInitialPlayerResponse` de `youtube.com/watch?v=<id>` y mirar
`playabilityStatus.status` + `availableCountries`.

Otros descartes de esa noche: «DIOS MIO JAJAJ» (el mp4 en disco dura 18,7 s
frente a 37,6 s anotados: render incompleto), «La coleta» (19,7 s, por debajo del
mínimo de 20) y «MASAJE» (masaje en bikini, demasiado al filo).

El reloj de 3 h terminó a las 21:54 con 180 pasadas; el robot del panel se
arrancó otra vez a las 21:57 (intervalo 30 min).

## 24/11 (noche 4): reloj diario, verificación y sección nueva en la mesa

Pedido del dueño: un reloj de todos los días que, **con su autorización previa**,
sube **una pieza al día** —un clip normal o una recopilación del día anterior, o
un clip viral de ahora mismo— y que el vídeo pase **verificación**.

- **`src/reloj.js`** + **`work/reloj-diario.sh`**. Estado en `work/reloj.json`,
  historial y log en `work/reloj/` (`historial.json`, `reloj.log`), PID del bucle
  en `work/reloj.pid`. Nada de esto toca la cola normal: es su propia sección.
- **Solo sube si está armado.** Se arma con `npm run clips -- reloj --arm` o con
  el botón **Armar reloj** de la mesa; se desarma con `--off` / **Parar**. Yo no
  lo armo: la autorización es del dueño.
- **Qué elige** (`pickClip`): primero un **viral de ahora** (cosechado hace menos
  de 6 h y con nota ≥ 8,5), y si no lo hay, **lo mejor de las últimas 30 h** que
  esté aprobado y sin subir, ordenado por nota. Si no hay nada aprobado, y el
  reloj se armó con la autoaprobación (por defecto), **se aprueba él mismo un
  solo clip** de las últimas 30 h que pase un listón alto: **nota ≥ 8,5**,
  **≥ 100 visitas/hora** y 20–60 s; queda firmado como `approvedBy: "reloj"`.
  Con `clips reloj --arm --no-auto` solo sube lo que apruebes tú a mano. Si no
  hay nada que pase, **no sube nada** (mejor cero que relleno) y hace **una
  cosecha al día** como mucho (`harvestDay`) antes de decidir.
  **Ojo con la autoaprobación**: el filtro mira el audio y las visitas, no la
  escena, así que una escena del club puede colarse como se colaba antes a mano.
  Si molesta, se arma con `--no-auto`.
- **Límites respetados**: franjas de `defaults.publish.windows`
  (18:00-19:00 y 21:30-22:30) y `perDay: 1` contando las subidas de las últimas
  24 h (si ya se subió algo a mano, el reloj no sube otra).
- **`src/verify.js`** comprueba el vídeo subido por dos sitios: la API
  (`videos.list`: privacidad, estado, `rejectionReason`, países bloqueados) y la
  página `watch?v=<id>` (`ytInitialPlayerResponse`: `playabilityStatus`,
  formatos, países disponibles). Veredictos: `ok`, `privado`, `oculto`,
  `rechazado`, `bloqueado` (reclamación de Content ID: 200+ países y 0 formatos),
  `procesando`, `sin comprobar`. A mano: `npm run clips -- verify <id o URL>`.
  El reloj lo hace solo después de cada subida y lo apunta en `historial.json`.
  Ojo: **la API no expone las reclamaciones de Content ID**; lo único visible es
  el bloqueo de países.
- **Sección nueva en la mesa**: franja «Reloj diario» bajo el robot, con punto,
  estado (`Armado/Desarmado · 0/1 hoy · fuera de franja (hh:mm) · vigilancia
  parada`), botones **Armar reloj / Parar** y `/api/reloj` (GET),
  `/api/reloj/arm` y `/api/reloj/off` (POST). `loopAlive` avisa si el bucle se
  cayó (latido de menos de 25 min).
- **Bucle**: `nohup bash work/reloj-diario.sh > /dev/null 2>&1 &` (una pasada cada
  10 min; `node src/cli.js reloj --once` también sirve a mano). Si se apaga el PC
  hay que volver a lanzarlo; el reloj no se arma solo.
- Reiniciar la mesa con `taskkill //T` se llevó el robot (como siempre): mesa
  relanzada en el 3738 y robot arrancado otra vez (PID 24396, 25/11 01:12).
  Comprobado: estado armado/desarmado, `--once --dry-run`, verificación de un
  vídeo bueno (`zpdCfQ98l3k` → ok) y del TOP 3 bloqueado (`lCQ5D3XXsmo` →
  bloqueado, 249 países, 0 formatos).

## 25/11 (noche 5): estudio del primer vídeo, examen de calidad y turno 24/7

Pedido del dueño: averiguar por qué no funcionó el primer vídeo, dejar la
agencia trabajando sola toda la noche, correr un **examen de calidad a cada
agente** (mínimo 7) y contarle todo por la mañana.

- **Estudio: `work/estudio-primer-video.md`.** El primer vídeo es `FDedB5fd8UY`
  («XQC pirateará GTA 6», 18/11 12:05, 34 s, audio en inglés, **8 visitas**
  hoy). Canal: **0 suscriptores, ~40 visitas, 18 vídeos**, 2 visitas por vídeo
  de media. Causas medidas: (1) canal sin audiencia que arranque el vídeo; (2)
  **ráfagas y duplicados EN/ES** → de 27 subidos, **12 devolvieron 404**;
  (3) el primer vídeo no tenía gancho (inglés con título español, sin miniatura,
  estilo viejo de subtítulos); (4) contenido reutilizado + **Content ID en el
  TOP 3** (249 países bloqueados).
- **`work/examen-calidad.mjs`** (+ `work/examen-calidad.json` y `.md`): pone
  nota de 0 a 10 a nueve agentes —cosecha, transcripción, nota viral, títulos,
  render, reloj, verificación, publicación y panel— mezclando pruebas con casos
  conocidos y medidas reales (ffprobe, volumen, `blackdetect`, transcripciones,
  cola, API de YouTube). Aprobado = **7**. `--rapido` salta red y vídeo.
  Resultado de la primera pasada: media **8,8** con dos suspensos; tras los
  arreglos, **media 9,8, 9/9 aprueban** (títulos 8,6 por un «bro» en un titular
  ya publicado).
- **Arreglos que salieron del examen:** `src/viral.js` tiene ahora guardia de
  **transcripción en bucle** (mismo trozo de 3 palabras 4+ veces → nota 0, tag
  `transcripcion-rota`): dos clips de Alexby11 se colaban así. Corregida la
  ficha del clip publicado «No te quiero joder el coche bro!!» (30 s → 21,9 s
  reales).
- **`work/turno-noche.mjs`**: supervisor en Node (sin bash) con un ciclo cada
  30 min: levanta la mesa si se cayó, arranca el robot por la mesa si está
  parado (o hace una pasada suelta), relanza el bucle del reloj si no late,
  pasa el examen (rápido cada ciclo, completo cada 6) y **escribe el informe de
  la mañana a partir de las 07:30** en `work/informe-manana.md`. Guardas: no
  cosecha con menos de 1,5 GB de RAM o 8 GB de disco. **No sube nada.**
  Log: `work/turno-noche.log`, PID en `work/turno-noche.pid`.
- **Inicio automático:** `schtasks` da «Acceso denegado» sin administrador, así
  que el lanzador `work/turno-noche.cmd` está copiado en la carpeta de inicio
  del usuario (`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\ClipAgencyTurnoNoche.cmd`).
  Se quita borrando ese archivo. **Con el PC apagado no corre nada**: el turno
  vuelve solo al iniciar sesión, no mientras está apagado.
- **Token de YouTube (corregido el 25/11 por la tarde):** el
  `invalid_client · The OAuth client was not found` de la madrugada **ya no se
  reproduce**. Comprobado con peticiones reales: el refresco devuelve **200**,
  el canal responde (**Tusclipsdegta6 · 1 sub · 20 vídeos · 91 visitas**) y los
  permisos son `youtube.upload`, `youtube.readonly` y `yt-analytics.readonly`.
  El `.env` no se ha tocado desde el 20/11 16:05 (proyecto **114425865761**), así
  que el fallo vino de un proceso con un `YOUTUBE_CLIENT_ID` viejo en memoria:
  `loadEnv()` **no pisa** variables ya definidas. Regla: tras cambiar
  credenciales, reiniciar mesa y robot. **Falta el permiso `youtube` completo**
  (no se puede borrar ni cambiar privacidad por API). Si vuelve el
  `invalid_client`: cliente OAuth nuevo en el proyecto 114425865761 y
  `npm run clips -- auth youtube`; si la pantalla de consentimiento está en
  «Testing», el token caduca cada 7 días → hay que publicarla.
- **Por qué no va solo todavía (medido el 25/11 15:15):** (1) **material**: 45
  pendientes, mejor **7,8**, 23 por debajo de 5 → con listón 8,5 el reloj no
  subiría aunque se armara; (2) **memoria**: 0,8 GB libres de 7,7 (Opera ~1,4
  GB, Discord ~750 MB; Node solo 38 MB) → los ciclos 2 y 3 del turno se
  saltaron la cosecha por la guarda de 1,5 GB; (3) **reinicio**: `AutoAdminLogon
  = 0`, tras reiniciar Windows el equipo se queda en la pantalla de contraseña
  y el turno no arranca; (4) el turno no comprueba YouTube ni reintenta una
  subida fallida. La suspensión del equipo ya está desactivada. El paso a paso
  se le dio al dueño en el chat el 25/11.

**25/11: el dueño subió el listón de subida a 8,5.** `minUploadScore: 8.5` en
`work/reloj.json` y en los valores por defecto de `src/reloj.js`: el reloj no
sube **nada** por debajo de **8,5/10**, ni de lo aprobado a mano ni de lo que se
aprueba él solo (`hotMinScore` y `autoMinScore` también a 8,5). El listón de
cosecha (`minViral: 4.5`) no cambia: eso solo decide qué se monta para revisar,
no qué se sube. La mesa enseña el criterio en la franja del reloj (`solo nota ≥
8,5`). Consecuencia práctica: si en la cola no hay nada de 8,5, el reloj no sube
y espera a la siguiente cosecha; eso es lo pedido (mejor cero que relleno).

**25/11 (tarde): prueba de formato 4:3, pedida por el dueño («hazme un video 4:3
para probar»).** Hecho con `work/_test-4x3.mjs`, que no toca la cadena normal:
lee un clip ya descargado (`work/<streamer>/clips/<id>/clip.mp4` + su
`transcript.json`), y monta **1440x1080** con el mismo estilo de la agencia:
fondo desenfocado del propio clip (gblur 26, oscurecido), franja nítida **a todo
el ancho** (1440) en y=170, recorte del 20 % inferior como siempre, titular
arriba a la izquierda (kicker dorado + titular blanco) y subtítulos de 3
palabras abajo, todo con un ASS propio de 1440x1080 (PlayResX/Y) en
`output/_test/4x3/captions43.ass`. Resultado: `output/_test/4x3/rubius-zumbis-4x3.mp4`
(30,0 s, 1440x1080, con audio; 3 fotogramas revisados a ojo). **No es el formato
de producción**: el vertical 9:16 sigue siendo el único que usa la cola y el
reloj. Para otra prueba, cambiar `SRC_DIR`, `KICKER` y `TITLE` en la cabecera
del script y volver a lanzarlo. Ojo: la primera pieza que probé (DjMaRiiO «DJ
ASCO», la de mejor nota) era del club y se tiró; el 4:3 no cambia las reglas de
contenido.

**25/11 (tarde 2): comparación 4:3 vs 16:9, pedida por el dueño.** Mismo clip
(Rubius «Tengo zumbis?», 30 s) montado dos veces con `work/_test-formatos.mjs`:
`output/_test/4x3/rubius-zumbis-4x3.mp4` (1440x1080) y
`output/_test/16x9/rubius-zumbis-16x9.mp4` (1920x1080). Ojo con el 16:9: con el
estilo de siempre la franja nítida se come casi todo el cuadro y arriba/abajo
solo quedan ~108 px, así que el rótulo y los subtítulos van más pequeños.
Página para verlas juntas y sincronizadas: `output/_test/comparar-4x3-16x9.html`
(botón «Reproducir los dos»; si uno se retrasa más de 120 ms se le pone al día).
**El visor de HTML del panel no sirve los MP4** (error 4, solo entrega el .html),
así que la página se ve con un servidor estático mínimo:
`node work/_serve-comparison.mjs` → `http://127.0.0.1:4173/`. Cuidado: el
entorno trae `PORT=0`, por eso el script usa `COMPARE_PORT` y no `PORT`. Nada de
esto toca la cola ni el reloj: el formato de producción sigue siendo el vertical.

**25/11 (tarde 3): FORMATO DE PRODUCCIÓN CAMBIADO A 4:3 (1440x1080).** El dueño
vio la comparación y eligió el 4:3: «usaremos ese a partir de ahora ya que se ve
mucho mejor». Esto manda sobre el estilo visual vertical de más arriba.
- **`src/frame.js`** (nuevo) guarda el formato: `width: 1440`, `height: 1080`,
  `bandY: 170`, `bandHeight: 648`. Todo lo que dependa del encuadre tiene que
  leerlo de ahí, no llevar números sueltos.
- **`src/render.js`**: los tres layouts (`blur` —el de por defecto—, `black` y
  `crop`) van a 1440x1080; la franja nítida sale a todo el ancho en y=170 y el
  fondo desenfocado llena el resto. El plan B de `drawtext` también cambia
  (gancho 46 arriba, subtítulo 58 a `h-100`).
- **`src/subtitles.js`**: los tres ASS pasan a `PlayResX 1440 / PlayResY 1080`.
  Titular: línea pequeña en dorado a `pos(60,22)` y titular en blanco desde
  `pos(60,70)`, con el tamaño calculado para no pasar de y=170 (94 px con una
  línea, 63 con dos, 43 con tres). Se parten a 26 caracteres por línea en vez de
  18. Subtítulos de doblaje: Anton 58, margen inferior 44.
- **`src/review.html`**: la tarjeta de la mesa enseña la miniatura en 4/3 (antes
  9/16). Las miniaturas de la cola se regeneran al repintar (`posterFrame` sale
  del MP4 nuevo, así que también es 4:3).
- **Consecuencia importante:** YouTube solo trata como Short lo vertical o
  cuadrado. Con 4:3 las piezas **dejan de ser Shorts** y salen como vídeo normal
  del canal: cambia el alcance y el reparto de vistas. Los hashtags de la config
  (`#shorts` entre ellos) siguen puestos: decisión del dueño si se quitan.
- Repintado de la cola con `node work/rerender-pending.mjs --apply` (45 clips
  pendientes/aprobados sin subir con fuente local). No descarga ni transcribe.

**25/11 (tarde 4): primera tanda con el formato nuevo.** El dueño eligió la
combinación «vídeo normal en 4:3 + Short vertical 9:16» y autorizó saltarse el
listón de 8,5 para probarlo (`defaults.publish.perDay` pasa de 1 a **2**).
- **18:00:02 · vídeo normal 4:3** → https://youtube.com/shorts/EtKhhcKF53Q
  (Rubius «Tengo zumbis?», 30 s, nota 7,0, 1440x1080). Miniatura puesta y
  verificado: `public`, `processed`, 0 países bloqueados, reproduce con 9
  formatos. Al ser 4:3 **YouTube no lo trata como Short**, aunque el enlace use
  `/shorts/`: sale como vídeo normal del canal. Se le quitó `#shorts` de la
  descripción y de los hashtags; quedan `#gta6 #rubius #gta6clips #directos`.
- **Short vertical 9:16 preparado**: `output/thegrefg/shorts/2026-11-25-barco/`
  («TheGrefg no sabe subirse a un barco en GTA 6», 36 s, 1080x1920, estilo
  vertical antiguo con `work/_make-short-9x16.mjs`). Programado para las 21:30
  con `work/_pub_short_2130.mjs` (espera a la hora, sube con
  `publish-picked.mjs`, verifica y lo apunta). Si el PC se apaga antes, no sube.
- **Ojo, choque de archivos**: intenté repintar a mano el clip de Rubius
  mientras `rerender-pending.mjs --apply` estaba escribiendo ese mismo MP4 y el
  archivo quedó a medias (`moov atom not found`). Se arregló solo al terminar el
  repintado. **Regla: no lanzar un render a mano sobre un archivo que el
  repintado esté tocando**; esperar a que pase de ese clip.
  El repintado terminó bien: 45 clips, código 0.

**25/11 (tarde 5): reloj armado y cosecha a máxima potencia** (petición del
dueño, «activa el reloj ya son las 7 y prepara el cosechador de clips máxima
potencia», 18:59).
- **Reloj armado** con `node src/cli.js reloj --arm --per-day 1`: 1 pieza al
día, franjas 18:00-19:00 y 21:30-22:30, listón 8,5. Hoy ya contaba **1 subida
en 24 h** (el 4:3 de las 18:00), así que hoy no sube nada más: queda armado
para mañana. El bucle del reloj ya estaba vivo (latido cada 10 min).
- **Cosechador a tope**: el robot de la mesa se reinició con
  `intervalMinutes: 5` (antes 30), o sea pasadas seguidas en vez de una cada
  media hora, y `defaults.clips.pool` sube de **6 a 9** candidatos por streamer
  (el código admite hasta 12). Se mantienen el listón de 40 visitas/hora, el
  `minViral` 4,5 y los 12 streamers de la config.
- Primera pasada con RAM libre en **0,7 GB**: funciona (Rubius y Auronplay sin
  nada sobre 40/h; IlloJuan un **8,1/10 con 166 visitas/hora**). La memoria es
  el cuello de botella real: el turno de noche no *arranca* cosecha por debajo
  de 1,5 GB, pero el robot ya lanzado no se detiene por eso.
- Corregido el aviso de `reloj --arm`, que decía «6,5+» cuando el listón real
  es **8,5**.

## 30/11 (noche): 5 días parados, permiso caducado y vigilante nuevo

El dueño preguntó por qué no se había subido nada desde el 25 y por qué no estaba
automatizado. Lo que pasó, medido:

- **Subidas desde el 25/11: ninguna.** Las últimas son del 25/11 (Rubius 4:3 a
  las 18:00 y el Short del barco a las 21:30). Antes de eso, la del 23/11.
- **El token de YouTube estaba revocado** (`invalid_grant: Token has been
  expired or revoked`), en las dos cuentas guardadas. Con eso, **cualquier**
  subida o cambio habría fallado aunque hubiera habido clip bueno. Se reautorizó
  el 30/11 por la noche (cuenta `principal`).
  Causa más probable: la app de OAuth está en **«Prueba»** en Google Cloud y
  Google caduca los refresh token a los ~7 días. Para que no se repita:
  Cloud Console → Pantallas de consentimiento OAuth → **Publicar aplicación**.
  (No se ha comprobado el estado de la app; hay que mirarlo ahí.)
- **El bucle del reloj murió el 27/11 a las 03:16** (último latido) y nadie lo
  relanzó: era un `nohup bash work/reloj-diario.sh` atado a la sesión. La mesa
  (3738) y el robot también estaban caídos.
- Aun estando vivo, el 26/11 a las 21:04 el reloj hizo cosecha y **no subió
  nada**: ningún clip pasaba el listón de 8,5. Eso es por diseño.

Arreglos de esta noche:

- **`work/retitle-youtube.mjs`** (`<videoId> "Título nuevo" [--apply]`): cambia
  el título y la primera línea de la descripción por la API y lo apunta en el
  `posts.json` del clip. Probado con `EtKhhcKF53Q` («Rubius: Tengo zumbis?» →
  «Rubius cree que hay zombis en GTA 6 y entra en pánico»), confirmado por API y
  por oEmbed público.
- **Automatización de verdad**: `work/vigia.mjs` (revisión cada 10 min) →
  `work/agencia.mjs` (arranca la mesa si el 3738 no responde, arranca el robot
  si está parado y hace la pasada `reloj --once`). Lanzador oculto
  `work/vigia.vbs`, copiado a **Inicio de Windows**
  (`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\vigia-agencia.vbs`),
  así que arranca solo al iniciar sesión y no depende de Freebuff.
  Log: `work/agencia.log`.
- **El Programador de tareas de Windows no sirve en este equipo**: las tareas
  (`schtasks`) se crean pero se quedan «en cola» y no ejecutan nada (probado con
  una tarea de eco: no escribió el archivo). Por eso se usa la carpeta Inicio.
- **El bucle de bash ya no se usa**: `reloj-diario.sh` se moría al soltarlo.
  Ahora la pasada del reloj la hace `agencia.mjs` cada 10 min, con el mismo
  ritmo y con el mismo `reloj --once` de siempre.
- **Títulos**: el del vídeo subido ya está cambiado. En la cola siguen títulos
  flojos que hay que arreglar antes de subir («emotivo» 8,1, «DJ ASCO» 7,8,
  «mistes bist» 6,9). Regla: nada de una sola palabra ni el título de Twitch;
  streamer delante y lo que pasa dentro, con gancho.

- **Aviso de permiso (30/11, pedido del dueño)**: la app de Google se queda en
  «Prueba» a propósito y el dueño quiere que se le avise 3 h antes de que
  caduque. `agencia.mjs` lee la fecha del `.env` (metadatos, no el contenido),
  calcula caducidad = fecha + 7 días y **tres horas antes lanza
  `clips auth youtube`** (abre la pantalla de Google) dejándolo en
  `work/permiso.log` y apuntándolo en `work/permiso.json` (máximo un aviso cada
  20 h). Si el PC está apagado a esa hora, lo hace la primera vez que arranque.
  Primera caducidad calculada: **7/12/2026 sobre las 23:17** (aviso sobre las
  20:17, hora de Madrid).

## 01/12 (madrugada) · volumen y estética

- **Listón bajado a 8,0 y dos piezas al día**: `work/reloj.json` pasa a
  `perDay: 2`, `minUploadScore/hotMinScore/autoMinScore: 8.0` (antes 8,5), con
  `autoMinVph: 100` igual. Se hace para que haya volumen: con 8,5 la cola entera
  (máximo 8,1) no llegaba nunca y el reloj llevaba días en 0.
- **Más munición**: `config/streamers.json` sube `clips.maxPerRun` de 3 a 6 y
  `clips.pool` de 9 a 18, para que cada pasada del robot traiga el doble de
  candidatos y aparezcan más notas altas.
- **Miniaturas 16:9 nuevas** (`src/thumb.js`): fondo desenfocado del propio clip,
  fotograma nítido a la izquierda (recorte 2:1 centrado, que quita el titular
  quemado de arriba y los subtítulos de abajo) y panel oscuro a la derecha con
  streamer + titular grande en Anton. Sale a 1280×720, el formato que pide
  YouTube. En el feed de Shorts no se ve ninguna miniatura; esto cuenta para la
  página del canal y la búsqueda.
- **Enganchadas al flujo**: `publish.js` ahora compone la 16:9 en cada subida y
  la pone; si falla, cae al póster vertical de siempre. Las 9 ya publicadas se
  regeneraron y se subieron a mano con `node work/apply-thumbs16x9.mjs --apply`
  (todas «✓»).
- **Estética del canal por API**: `work/channel-aesthetic.mjs` (leer y, con
  `--apply`, guardar). Descripción del canal vacía → escrita (qué es el canal,
  streamers, horarios, hashtags) y 12 palabras clave. La imagen de cabecera y el
  avatar **no se pueden cambiar por API**: solo desde YouTube Studio.
- **Ojo con la API del canal**: `part=snippet` da `ERROR_PART_UNEXPECTED` y
  `snippet` + `brandingSettings` juntos dan `branding_settings cannot be used
  with other parts`. Solo vale `part=brandingSettings`. Además la lectura va con
  retraso: hay que esperar ~10 s para ver lo guardado.

## 01/12 (madrugada): la agencia se va a la nube (GitHub Actions)

El dueño avisó de que se le apaga el PC y pidió algo en la nube que siga
trabajando sin él. Se prepara **GitHub Actions** (gratis): la nube enciende un
ordenador suyo, cosecha, monta y sube una pieza aunque el PC esté apagado.

- **`.github/workflows/agencia.yml`**: dos pasadas (16:10 y 20:40 UTC = 17:10 y
  21:40 Madrid), `workflow_dispatch` para lanzarlo a mano, ffmpeg del sistema,
  caché del modelo de transcripción, secretos `YOUTUBE_CLIENT_ID`,
  `YOUTUBE_CLIENT_SECRET` y `YOUTUBE_REFRESH_TOKEN`.
- **`work/cloud-run.mjs`**: cuenta las subidas de las últimas 24 h **por API**
  (no por el disco, que en la nube empieza vacío), no sube más de **una al día**
  desde la nube (evita repetir el mismo clip), espera a la franja de Madrid y
  llama a `clips reloj --once` cada 3 min hasta que sube o se acaba el tiempo.
  Probado en local con `--guard-only`: lee el canal («0 subidas en 24 h») y
  calcula bien la siguiente franja. **Sin probar aún en GitHub**: falta el repo.
- **`.gitignore`**: fuera `work/` entero (23 GB de vídeos fuente), `output/`,
  `.cache/` (380 MB), `subastas-vega-baja/`, `site/`, zips y `.env`. Del `work/`
  solo se suben a mano `cloud-run.mjs` y `reloj.json` (`git add -f`).
- **Repositorio local listo**: `git init` + commit `30362a7`, **44 ficheros,
  421 KB**, con `assets/fonts/anton.ttf` incluido. Sin remoto todavía: espera la
  URL del repositorio del dueño.
- **`CLOUD.md`**: los pasos en cristiano (crear repo público, pegar los 3
  secretos desde el `.env`, botón Run workflow) y los límites: GitHub arranca
  5-20 min tarde, y el permiso de Google sigue caducando cada ~7 días (la nube
  no puede pulsar el botón de Google).
