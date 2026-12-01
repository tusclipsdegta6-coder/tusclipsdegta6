# La agencia en la nube (GitHub Actions)

Qué consigue: si el PC está apagado, la nube enciende un ordenador suyo dos veces
al día, cosecha, monta y sube **una pieza** dentro de la franja de las 18:00 o de
las 21:30 (hora de Madrid). No depende de que el PC esté encendido.

Qué **no** consigue: saltarse el reautorizado de Google. La app está en «Prueba»,
así que el permiso caduca cada ~7 días y hay que volver a darlo desde un móvil u
otro PC. Cuando llegue ese día, el aviso de las 3 horas sigue estando puesto en el
PC (si está encendido); si está apagado, aquí fallará la subida y se verá en el
registro del repositorio.

## Lo que ya está hecho (en esta carpeta)

- `.github/workflows/agencia.yml` — el «despertador»: 17:10 y 21:40 de Madrid,
  más un botón para lanzarlo a mano.
- `work/cloud-run.mjs` — el que decide: cuenta lo subido en 24 h (máximo una
  pieza por día desde la nube, para no repetir el mismo clip), mira la franja y
  llama al reloj de siempre hasta que sube.
- `.gitignore` — los vídeos, la cola y los secretos **no** se suben al
  repositorio.
- El modelo de transcripción se guarda en caché entre pasadas (no se baja entero
  cada vez).

## Lo que tienes que hacer tú (5 minutos, solo clics)

1. Entra en `github.com` con tu cuenta (si no tienes, se crea gratis).
2. Arriba a la derecha: **+ → New repository**. Nombre: `tusclipsdegta6`.
   Márcalo **Public** (los minutos son gratis e ilimitados; si es privado, hay
   un tope de 2.000 minutos al mes). **No** marques «Add a README».
3. Pásame la dirección del repositorio (algo como
   `https://github.com/TU-USUARIO/tusclipsdegta6`). Yo subo el código desde este
   PC; te saldrá una ventana de GitHub para entrar una vez.
4. En el repositorio: **Settings → Secrets and variables → Actions → New
   repository secret**, y crea tres, copiándolos del archivo `.env` de esta
   carpeta (se abren con el Bloc de notas):
   - `YOUTUBE_CLIENT_ID`
   - `YOUTUBE_CLIENT_SECRET`
   - `YOUTUBE_REFRESH_TOKEN`
   Se pegan una vez y ya no se ven más. **No me los pases por el chat.**
   (Si prefieres no tocar el `.env`, dímelo: te instalo la herramienta de GitHub
   y los meto yo desde el archivo sin enseñarlos en pantalla.)
5. En el repositorio: pestaña **Actions** → workflow **Agencia (nube)** →
   **Run workflow** para probar a mano. A los pocos minutos se ve el resultado.

## Cómo se mira si funcionó

- Pestaña **Actions** del repositorio: cada pasada con su hora y su resultado.
- Si sale verde pero dice «Ya hay una pieza en las últimas 24 h», es correcto:
  ese día ya se subió.
- Si sale rojo, casi siempre será el permiso de Google caducado (mensaje
  `invalid_grant`). Se arregla con `clips auth youtube` desde el PC.

## Aviso importante

GitHub no es puntual al minuto: las pasadas programadas pueden empezar 5-20
minutos tarde. El trabajo espera dentro de la franja, así que entra igual, pero
no te extrañe que la subida sea a las 18:12 y no a las 18:00.
