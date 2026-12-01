# Clip Agency — fábrica de clips verticales para GTA 6

Una agencia de bots en local: coge el último directo de un streamer, entiende lo que dice,
detecta los momentos con más tensión, los corta en vertical 9:16 con subtítulos quemados
y te deja el clip y sus metadatos listos para subir a TikTok, Reels o Shorts.

No necesita cuenta de nadie para funcionar. Todo corre en tu máquina: FFmpeg, ffprobe y
yt-dlp vienen dentro de `node_modules` y Whisper se ejecuta en local.

## Cómo funciona

| Paso | Qué hace | Dónde queda |
| ---- | -------- | ----------- |
| 1. Ingesta | Resuelve el último VOD y baja **solo el audio** | `work/<streamer>/<vod>/audio.*` |
| 2. Transcripción | Whisper local, palabra por palabra, en bloques de 10 min con caché | `work/.../transcript.json` |
| 3. Análisis | Picos de volumen (EBU R128) + palabras de hype + LLM opcional | `work/.../highlights.json` |
| 4. Vídeo | Baja el vídeo una vez a calidad limitada (Twitch/Kick) o solo el trozo (YouTube) | `work/.../video.mp4` |
| 5. Render | Reencuadre 9:16, fondo desenfocado, subtítulos karaoke, audio a −14 LUFS | `output/<streamer>/<vod>/*.mp4` |
| 6. Empaquetado | Título, gancho, descripción, hashtags, miniatura | `output/.../posts.json` |

Descargar primero solo el audio es lo que permite analizar un directo de 8 horas en
minutos. El vídeo se baja **después**, cuando ya sabes qué minutos importan, y a la
calidad que elijas (`maxHeight: 720` por defecto), no a la máxima disponible.

## Requisitos

- Node.js 20 o superior (probado en Node 24).
- ~1,5 GB libres: modelo de Whisper (~250 MB) y clips.
- Windows, macOS o Linux. En Windows no hace falta instalar nada más ni permisos de admin.

## Instalación

```bash
npm install
cp .env.example .env      # opcional: el pipeline funciona sin tocar el .env
```

Si tu npm bloquea los scripts de instalación (npm 11+), autoriza los binarios:

```bash
npm install-scripts approve ffmpeg-static youtube-dl-exec onnxruntime-node
npm rebuild ffmpeg-static youtube-dl-exec onnxruntime-node
```

Comprueba que todo está en su sitio:

```bash
npm run doctor
```

## Primer clip

```bash
# Último directo de un streamer de la config
npm run clips -- run Rubius

# Un VOD concreto
npm run clips -- run xQc --vod https://www.twitch.tv/videos/123456789

# Probar con un vídeo que ya tengas en disco (no descarga nada)
npm run clips -- run --file C:/ruta/directo.mp4 --name "Prueba" -n 2

# Sacar 5 clips de cada streamer configurado
npm run clips -- run --all -n 5
```

Al terminar verás la ruta de cada clip, su duración y su puntuación.

## Comandos

| Comando | Para qué |
| ------- | -------- |
| `npm run doctor` | Diagnóstico: binarios, filtros de FFmpeg, modelo, config |
| `npm run clips -- list` | Streamers configurados |
| `npm run clips -- add Ibai --channel ibai --language es` | Añadir un streamer |
| `npm run clips -- run <nombre>` | Generar clips del último VOD |
| `npm run clips -- run --all` | Toda la agencia de una tacada |
| `npm run clips -- run <nombre> --force` | Ignorar cachés y rehacer |
| `npm run clips -- run <nombre> --no-llm` | Solo heurística, sin gastar tokens |
| `npm run clips -- run <nombre> --keep-segments` | Conservar los trozos descargados |
| `npm run review` | Mesa de revisión en el navegador (`http://127.0.0.1:3737`) |
| `npm run clips -- harvest <nombre>` | Procesa los clips nuevos que creó la comunidad en Twitch |
| `npm run worker` | Robot 24/7: cosecha clips nuevos cada X minutos |
| `npm run live` | Escucha el directo en vivo y saca clips de los picos |

## Configuración

`config/streamers.json` tiene dos bloques: `defaults` y `streamers`.

| Campo | Qué controla |
| ----- | ------------ |
| `platform` | `twitch`, `kick` o `youtube` |
| `channel` | Usuario del canal (sin `@`) |
| `language` | Idioma del audio para Whisper (`es`, `en`…) y de los títulos |
| `clipSeconds` | Duración objetivo del clip (45 s por defecto) |
| `minClipSeconds` / `maxClipSeconds` | Límites duros del corte |
| `clipsPerVod` | Cuántos clips sacar por directo |
| `layout` | `blur` (juego centrado con fondo desenfocado) o `crop` (recorte a sangre) |
| `captions` | Quemar subtítulos o no |
| `captionStyle` | `card` (tarjeta blanca con palabras clave en rojo) o `karaoke` (palabra a palabra) |
| `cardHighlights` | Palabras que van en rojo en la tarjeta (el nombre del streamer ya se resalta solo) |
| `maxHeight` | Altura máxima del vídeo descargado (720 por defecto; 1080 si quieres más calidad) |
| `downloadMode` | `auto` (recomendado), `full` (baja el VOD entero y corta en local) o `section` (solo el trozo; útil en YouTube) |
| `hashtags` | Hashtags que se escriben en `posts.json` |
| `hypeWords` | Palabras/frases que suben la puntuación (risas, gritos, fails) |

Cada streamer hereda `defaults` y solo sobreescribe lo que pongas.

### Estilos de subtítulo

- **`card`** (por defecto): tarjeta blanca de esquinas redondeadas con el titular en
  mayúsculas, palabras clave en rojo y fija durante todo el clip. Es el estilo de los
  clips hablados tipo Shorts: limpio, legible y sin taparle la cara al streamer.
- **`karaoke`**: subtítulos palabra a palabra con relleno amarillo. Mejor para gameplays
  con mucha acción y frases rápidas, donde interesa seguir el audio.

El texto de la tarjeta sale del `title` de cada clip, así que con LLM conectado gana
mucho: el modelo escribe titulares con gancho en vez de recortar la transcripción.

## El cerebro: con LLM y sin LLM

Sin claves funciona: puntúa por volumen, densidad de habla y palabras de hype, y titula con
las primeras palabras del clip. Sirve para empezar hoy mismo.

Con un LLM (cualquier API OpenAI-compatible: Freebuff, OpenAI, Groq, OpenRouter…) además
elige mejor entre candidatos y escribe **título, gancho y motivo**. Rellena en `.env`:

```
LLM_API_KEY=...
LLM_BASE_URL=https://freebuff.com/api/v1/paid
LLM_MODEL=...
```

Los tiempos de corte siempre los decide el pipeline: el modelo solo puntúa, no mueve el vídeo.

Para transcribir por API en vez de en local (`ASR_BACKEND=api`), el endpoint debe exponer
`/audio/transcriptions` compatible con OpenAI.

## Salida

```
output/<streamer>/<vod>/
  01_el-titulo-del-clip.mp4     ← vertical 1080x1920, subtítulos quemados
  01_el-titulo-del-clip.jpg     ← miniatura
  02_....
  posts.json                    ← título, gancho, descripción, hashtags, score, tiempos
  report.md                     ← resumen legible del lote
```

`posts.json` es lo que consumiría un publicador automático:

```json
{
  "n": "01",
  "file": "output/rubius/123456/01_....mp4",
  "title": "...",
  "hook": "NO PUEDE SER",
  "description": "...",
  "hashtags": ["#gta6", "#rubius"],
  "start": 812.4,
  "duration": 44.7,
  "score": 8.9
}
```

## Doblar los clips a otro idioma

Convierte un clip en inglés (o cualquier idioma) a español **con subtítulos traducidos**,
manteniendo el audio original del streamer y el sonido del juego: se entiende lo que pasa sin
poner una voz encima. Es lo que permite publicar a streamers ingleses en cuentas en español.

```bash
npm run clips -- harvest Rubius --language en --dub es
npm run clips -- run xQc --dub es
```

Qué hace:

1. Transcribe el audio original (Whisper, en el idioma que le digas con `--language`).
2. Traduce cada bloque con Google Translate (gratis, sin clave).
3. Traduce **frases completas** (no trozos sueltos) y reparte el resultado en líneas de dos
   renglones como máximo, cada una en su segundo exacto.
4. Descarta los segmentos repetidos que a veces devuelve Whisper.
5. Traduce también **la tarjeta**.
6. Solo si pones `"voice": true`: sintetiza la voz del idioma destino, la acelera si no cabe
   (máx. 1,8×) y la mezcla bajando el audio original al 18 % (`dub.originalVolume`).

Se configura por streamer:

```json
"dub": { "enabled": true, "language": "es", "subtitles": true, "voice": false }
```

### Dos versiones por clip: original + doblada

Con `languages` sale **un MP4 por idioma**. `"original"` se resuelve al idioma del clip, asi
que la misma config vale para un streamer ingles (sale en ingles y en espanol) y para uno
espanol (sale solo en espanol, sin doblar nada de mas). Es lo que esta puesto por defecto:

```json
"languages": ["original", "es"]
```

```bash
npm run clips -- harvest Rubius --language en   # -> 01_en_....mp4 + 01_es_....mp4
```

Cada version lleva su tarjeta, su descripcion y su idioma en `posts.json`. Las dos llevan
subtitulos: la original en su idioma y la doblada traducidos, con el mismo audio. `--dub X`
hace lo mismo para una sola pasada (original + X) sin tocar la config.

Aviso: los endpoints de Google Translate y TTS son públicos y **no oficiales** (pueden
limitarte si abusas). El código está aislado en `src/translate.js` y `src/tts.js`, así que
cambiar a un proveedor con API de pago (Azure Speech, ElevenLabs) no toca el resto.

## Publicar en YouTube automáticamente

Los clips que apruebas en la mesa de revisión pueden subirse solos. YouTube no tiene un
endpoint de "Shorts": un MP4 vertical de 3 minutos o menos se publica como Short.

### Configurar (una sola vez)

1. Crea un proyecto en `console.cloud.google.com`.
2. Habilita la **YouTube Data API v3**.
3. Pantalla de consentimiento: tipo **Externo**, añade el permiso `youtube.upload` y pon **tu
   correo como usuario de prueba** (sin eso Google no te deja autorizar).
4. Credenciales → ID de cliente OAuth → tipo **Aplicación de escritorio**.
5. Copia el Client ID y el Client Secret al `.env`.
6. `npm run clips -- auth youtube` abre el navegador. Sale un aviso de app no verificada:
   *Configuración avanzada* → continuar. El `refresh_token` se guarda solo en el `.env`.

En estado "Testing" el token caduca a los 7 días; si publicas la app (aunque siga sin
verificar) deja de caducar.

### Uso

```bash
npm run clips -- publish --dry-run        # ver qué subiría
npm run clips -- publish                  # sube los aprobados como públicos
npm run clips -- publish --privacy unlisted
npm run clips -- worker --publish         # robot: cosecha y sube lo aprobado
```

Límites: 100 subidas al día por proyecto. Un Short de más de 1 minuto con reclamo de copyright
queda bloqueado, así que los clips van a 60 s o menos.

**TikTok**: su Content Posting API solo publica en privado hasta pasar una auditoría, así que
no está integrado. Se puede añadir cuando interese.

## El robot: clips de la comunidad

Antes de analizar un VOD de 8 horas hay un atajo mucho más rentable: **los clips que los
espectadores ya crearon**. Alguien vio el directo, encontró el momento y le puso título;
esa señal es oro y llega gratis por la API de Twitch.

```bash
npm run clips -- harvest Rubius          # clips de las últimas 24 h
npm run clips -- harvest Rubius --since 72 --max 5
npm run clips -- harvest --file clip.mp4 --title "RUBIUS SUELTA UN DATO"   # probar sin Twitch
```

Qué hace con cada clip: lo descarga (son cortos), lo reencuadra a 9:16, quema la tarjeta
con **el título del clip** y lo deja en `output/<streamer>/clips/<id>/` en estado `pending`.
No repite trabajo: guarda los ids ya procesados en `work/<streamer>/clips/state.json`.

Necesita credenciales gratuitas de Twitch en el `.env` (crea una app en
dev.twitch.tv/console/apps y copia Client ID y Secret):

```
TWITCH_CLIENT_ID=...
TWITCH_CLIENT_SECRET=...
```

Sin credenciales todo lo demás sigue funcionando; solo el `harvest` desde Twitch queda
apagado.

### Bucle 24/7

```bash
npm run worker                       # cada 30 minutos, todos los streamers
npm run worker -- --interval 15 --max 2
npm run worker -- --once             # una pasada y sale (útil con cron)
```

Para tenerlo de verdad siempre encendido hace falta una máquina que no se apague: un VPS
pequeño con `node src/cli.js worker` dentro de `tmux`/`systemd`, o el Programador de tareas
de Windows si lo dejas en el PC. Freebuff construye el robot; no es el servidor.

Para cazar el momento **mientras ocurre**, sin esperar a que nadie lo recorte, está el robot
de directo: `npm run live` (siguiente apartado).

## El robot del directo (tiempo real)

`harvest` espera a que los espectadores creen clips. El robot de directo no espera a nadie:
se engancha al directo **mientras se emite**, escucha y corta el momento en caliente.

```bash
npm run live DjMaRiiO                     # todos los streamers de Twitch, o solo uno
npm run live DjMaRiiO --threshold 1.3      # más sensible (salta antes)
npm run live DjMaRiiO --segments 15 --clip 40 --max 3
npm run live DjMaRiiO --wait 60            # espera hasta 60 min a que empiece el directo
npm run live -- --file work/clip.mp4 --name Prueba   # ensayo sin directo
```

Qué hace, paso a paso:

1. Pregunta a Twitch si el canal está emitiendo (y con qué juego) antes de gastar nada.
2. Graba el directo en segmentos de 10–20 s **sin recodificar** (copia directa), en
   `work/<streamer>/live/<sesion>/segments/`.
3. Se conecta al chat como espectador anónimo y cuenta mensajes por segundo.
4. Puntúa cada segmento frente a lo normal de esa misma sesión:
   `0,7 × chat + 0,3 × volumen` (si el chat no está disponible, solo volumen).
5. Cuando hay pico, coge los segmentos de alrededor, corta ~30 s centrados en el pico, lo
   transcribe y lo monta con **el mismo formato de siempre**: tarjeta arriba, subtítulos
   abajo, audio original.
6. Lo deja en `output/<streamer>/live/<sesion>/posts.json` en estado `pending`.

Lo que **no** hace: publicar. Los clips del directo pasan por la mesa de revisión igual que
los demás (`npm run review`); solo se suben cuando tú los apruebas.

| Opción | Para qué |
| ------ | -------- |
| `--segments <s>` | Cada cuántos segundos se analiza el directo (10–60, por defecto 20) |
| `--clip <s>` | Duración del clip que se saca del pico (45 por defecto) |
| `--threshold <x>` | Sensibilidad: 1,1 salta con casi todo; 2 solo con lo gordo |
| `--no-chat` | Ignora el chat y usa solo el volumen |
| `--max <n>` | Clips por sesión (por defecto 5); al llegar, cierra la sesión |
| `--hours <n>` | Tope de horas grabando de una tirada (por defecto 6) |
| `--wait <min>` | Espera a que el streamer empiece a emitir |
| `--file / --name` | Ensayo con un vídeo local, sin directo ni chat |

Notas prácticas:

- Necesita las mismas credenciales de Twitch que `harvest` (para saber si hay directo).
- El chat solo cuenta mensajes: no guarda nicks ni contenido.
- Ajusta `--threshold` las primeras veces. Si salen clips de nada, súbelo; si no sale
  ninguno en un directo movido, bájalo y mira el registro de cada segmento.
- Cada clip cuesta una transcripción de ~30 s (Whisper local), así que el clip aparece uno
  o dos minutos después del pico, no al instante.

## Revisar antes de publicar

```bash
npm run review
```

Abre `http://127.0.0.1:3737`: una rejilla con **todos** los clips de `output/` (cualquier
streamer y cualquier VOD), con reproductor, filtros por estado y por streamer, y contador.

- Editas título, hashtags y descripción de cada clip.
- **Aprobar** / **Rechazar** guarda el campo `status` en el `posts.json` del VOD.
- Ese JSON es exactamente lo que leería un publicador automático: el panel no publica
  nada, solo deja decidido qué sale y con qué texto.
- Corre en `127.0.0.1` (solo tu máquina), sin cuentas ni base de datos.

El clip de `output/demo/` es una prueba sintética que puedes borrar sin miedo.

## Montar la agencia

1. Añade tus streamers a `config/streamers.json` (o con `clips add`).
2. Ajusta `clipsPerVod`, `layout` y `hashtags` por streamer.
3. Programa una pasada cada hora con el Programador de tareas de Windows:

```bat
schtasks /Create /SC HOURLY /TN "ClipAgency" ^
  /TR "cmd /c cd /d C:\ruta\a\clip-agency && node src\cli.js run --all >> output\agency.log 2>&1"
```

En macOS/Linux, lo mismo con `cron`: `0 * * * * cd /ruta && node src/cli.js run --all`.

Cada VOD se cachea por su id: si vuelve a pasar, no repite transcripción ni clips ya hechos.

## Rendimiento (orientativo)

| Etapa | Coste |
| ----- | ----- |
| Audio de un VOD de 4 h | ~150 MB de descarga |
| Vídeo de un VOD de 4 h a 720p | 1,5–2,5 GB (se borra al terminar salvo `--keep-segments`) |
| Transcripción local `whisper-small` (CPU) | 0,5–1,5× la duración del audio |
| Transcripción por API | ~1 min por hora de audio |
| Render de un clip de 45 s | 10–30 s |

La descarga del vídeo es la etapa que más depende de tu conexión y del throttling de
Twitch/Kick: a 720p60 un directo de 3 h ronda los 2 GB. Si tu línea va justa, baja a
`maxHeight: 480` (los clips siguen saliendo a 1080×1920, con algo menos de detalle).

Si vas justo de tiempo: `ASR_MODEL=Xenova/whisper-base` y `layout=crop`.

## Límites y responsabilidad

Esto corta contenido de terceros. Para que la agencia dure:

- Usa clips como contenido transformativo (tu edición, tus subtítulos, tu gancho), no el
  directo en bruto, y respeta los términos de Twitch/Kick y de cada plataforma.
- Muchos streamers permiten clipping explícitamente; otros no. Preguntar o unirse a sus
  programas de clips evita strikes y reclamaciones.
- GTA 6 y sus marcas son de Rockstar/Take-Two: no vendas los clips como contenido oficial.

## Siguientes pasos naturales

- Publicación automática (TikTok Content Posting API, YouTube Data API).
- Panel web para revisar clips antes de publicar y aprobar/rechazar.
- Detección de cara para poner la webcam en un recuadro en vez del fondo desenfocado.
