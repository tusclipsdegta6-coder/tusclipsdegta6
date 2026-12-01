/**
 * Detector de clips que son todo gritos.
 *
 * Con musica y micro alto de fondo, el volumen y el espectro no separan un
 * grito de alguien hablando fuerte (probado con 12 clips del canal). Lo que si
 * es inequivoco es la salida de Whisper: cuando solo hay gritos devuelve la
 * misma palabra o el mismo trozo en bucle ("¡Venga! ¡Venga!..."), o una vocal
 * estirada ("Aaaaaaahhh"). Eso se detecta con la transcripcion de un trozo
 * corto y se corta ahi: no se sigue transcribiendo el resto del clip.
 */

const clean = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** ¿La transcripcion es un grito (vocal estirada o bucle de lo mismo)? */
export function isScreamTranscript(transcript) {
  const words = (transcript?.words || [])
    .map((word) => clean(word.text))
    .filter(Boolean);
  const tokens = (words.length ? words.join(' ') : clean(transcript?.text)).split(' ').filter(Boolean);
  if (tokens.length < 3) return false;

  // "Aaaaaaahhh", "noooo": vocal estirada. Una sola en una frase larga no
  // basta (es un "ay" normal); en una escucha corta, si.
  const stretched = tokens.join(' ').match(/\b[aeiou]{4,}\S*/g) || [];
  if (stretched.length >= 2 || (stretched.length === 1 && tokens.length <= 8)) return true;

  // Todo esto vale para la escucha corta (8 s); en un clip largo que repite
  // "ay" mientras habla, no es un grito.
  if (tokens.length > 40) return false;

  // Muy pocas palabras distintas en lo que se oye: "suscribete, vamos, ven...".
  if (tokens.length >= 6 && new Set(tokens).size / tokens.length <= 0.35) return true;

  // Bucle: la misma palabra o el mismo bloque corto ocupa casi todo lo que se oye.
  for (const size of [1, 2, 3]) {
    const counts = new Map();
    for (let i = 0; i + size <= tokens.length; i += 1) {
      const gram = tokens.slice(i, i + size).join(' ');
      counts.set(gram, (counts.get(gram) || 0) + 1);
    }
    const best = Math.max(0, ...counts.values());
    if (best >= 3 && best * size >= tokens.length * 0.8) return true;
  }
  return false;
}

/** Transcripcion vacia con la marca de gritos, para no volver a transcribirlo. */
export function screamTranscript(probe, duration = null) {
  return {
    backend: probe?.backend || null,
    language: probe?.language || null,
    duration: Number(duration || probe?.duration || 0),
    words: [],
    segments: [],
    text: '',
    screams: true,
    heard: String(probe?.text || '').replace(/\s+/g, ' ').trim().slice(0, 160),
  };
}
