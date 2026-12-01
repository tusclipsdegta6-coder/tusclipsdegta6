/**
 * Receta de viralidad para clips de GTA 6.
 *
 * La cosecha ya no ordena por "lo mas nuevo": cada clip se puntua con lo que
 * se dice dentro (risas, sustos, absurdeces, momentos de GTA) y con la prueba
 * social de Twitch (visitas por hora). Solo los que pasan el liston se montan.
 *
 * Devuelve { score, tags, reason }: score 0-10, tags para la mesa de revision
 * y una frase corta que explica por que se ha elegido (o por que no).
 */

const deaccent = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** Señales que hacen viral un momento. Peso = cuanto suma cada aparicion. */
const SIGNALS = [
  {
    tag: 'risas',
    label: 'se parte de risa',
    weight: 0.95,
    max: 3,
    re: /(?:ja){2,}|(?:je){2,}|(?:js){2,}|(?:ha){2,}|\blol\b|risas|carcajada|me parto|me muero de risa/g,
  },
  {
    tag: 'susto',
    label: 'reaccion fuerte',
    weight: 0.8,
    max: 3,
    re: /\b(no puede ser|no me lo puedo creer|wtf|what the|madre mia|dios mio|hostia|joder|que cojones|no way|increible|brutal|que locura|locura|flipando|alucina)\b/g,
  },
  {
    tag: 'absurdo',
    label: 'algo absurdo',
    weight: 0.7,
    max: 3,
    re: /\b(que haces|que esta haciendo|por que|como es posible|se ha roto|bug|glitch|desaparec\w*|volando|imposible|rarisimo|de repente|no tiene sentido)\b/g,
  },
  {
    tag: 'gta',
    label: 'caos de GTA',
    weight: 0.5,
    max: 3,
    re: /\b(policia|poli|atraco|robo|helicoptero|tanque|explos\w*|atropell\w*|multa|borracho|salto|puente|dispar\w*|wasted|se busca)\b/g,
  },
  {
    tag: 'gancho',
    label: 'engancha desde el principio',
    weight: 0.45,
    max: 2,
    re: /\b(mira|mira esto|mirad|fijaos|escucha|escuchad|espera|atento|te vas a reir|acaba de|no te lo pierdas|esto es|vamos a ver|os ensen\w*|te ensen\w*|os voy a|vamos a probar)\b/g,
  },
];

/**
 * Lo que el dueño quiere de verdad (20/11): curiosidades del juego. Un clip que
 * ENSENA algo de GTA 6 (un sitio del mapa, las 6 estrellas, un secreto, la
 * fisica de arcade) vale mucho mas que uno de risas sueltas. El total de este
 * grupo va topado para que no infle la nota de cualquier clip con policia.
 */
const THEMES = [
  {
    tag: 'curiosidad',
    label: 'descubre un secreto',
    weight: 0.9,
    max: 2,
    re: /\b(secreto|secretos|sabias que|no sabias|easter egg|escondid\w*|curiosidad|curiosidades|truco|trucos|por primera vez|nunca habia visto|he encontrado|encontre|hay un)\b/g,
  },
  {
    tag: 'estrellas',
    label: 'se pone a 6 estrellas',
    weight: 0.9,
    max: 2,
    re: /\b((?:seis|6|cinco|5) estrellas|nivel de busqueda|la poli|la policia|los polis|ejercito|swat|fbi|helicopteros?|redada|te buscan)\b/g,
  },
  {
    tag: 'sitios',
    label: 'ensena un sitio del mapa',
    weight: 0.85,
    max: 2,
    re: /\b(club|puticlub|discoteca|hotel|playa|cayo|isla|zoo|aeropuerto|base militar|casino|parking|tunel|alcantarilla|barrio)\b/g,
  },
  {
    tag: 'arcade',
    label: 'fisica de arcade',
    weight: 0.8,
    max: 2,
    re: /\b(fisicas?|arcade|flota|rebota|despega|sale volando|se dobla|rompe el juego|de locos)\b/g,
  },
];
const THEME_CAP = 2.4;

/**
 * Contenido sexual explicito. El dueño lo veta y YouTube no lo monetiza: si
 * aparece, el clip se tira aunque sea gracioso.
 * Ojo: "puticlub" se quito de la lista el 20/11 porque el dueño lo pidio como
 * TEMA (como es ese sitio del mapa); la escena sigue revisandose a ojo.
 */
const EXPLICIT =
  /\b(sexo|sexual|porno|porn|desnud\w*|tetas|pechos|striptease|stripper|prostitut\w*|club de alterne|orgia|mamada|corrida|pene|vagina|culos?|culazo|culito|culote|nalgas|vergas?|erotic\w*|masaje erotico|escort|cachond\w*)\b/g;

/** Hablar de menus y ajustes no es un clip: resta. */
const BORING =
  /\b(ajustes|graficos|fps|resolucion|menu|configura\w*|tutorial|mision|misiones|parche|actualizacion|descarg\w*|instalar|precio|tienda|comprar|euros|dolares|empezamos|vamos a empezar|de momento|en principio)\b/g;

function countMatches(text, pattern) {
  const matches = text.match(pattern);
  return matches ? matches.length : 0;
}

/**
 * Whisper se queda en bucle con los gritos: el mismo trozo de tres palabras
 * cuatro veces o mas no es una frase, es una transcripcion rota. No se puede
 * titular ni subtitular, asi que no entra en la cola (paso el 25/11 con dos
 * clips de Alexby11).
 */
function repeatedTrigram(text) {
  const words = deaccent(String(text || ''))
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const counts = new Map();
  for (let i = 0; i + 2 < words.length; i += 1) {
    const key = `${words[i]} ${words[i + 1]} ${words[i + 2]}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return Math.max(0, ...counts.values());
}

/**
 * Puntua un clip. `views` y `createdAt` son la prueba social de Twitch:
 * un clip con muchas visitas en poco tiempo es que ha funcionado.
 */
export function scoreViral({ title = '', transcript = null, duration = 0, views = 0, createdAt = null } = {}) {
  const text = deaccent(`${title} ${transcript?.text || ''}`);
  const words = Array.isArray(transcript?.words) ? transcript.words.length : 0;
  const seconds = Math.max(1, Number(duration) || 0);

  const tags = [];
  const labels = [];
  let score = 3;

  // Gritos: no hay frase que contar, asi que no hay titular que escribir. Se
  // queda marcado y fuera de la cola automatica (se puede montar a mano con
  // --only si interesa la reaccion).
  if (transcript?.screams) {
    const ageScream = createdAt
      ? Math.max(0.25, (Date.now() - new Date(createdAt).getTime()) / 3600_000)
      : Math.max(0.25, seconds / 3600);
    return {
      score: 0,
      tags: ['gritos'],
      reason: 'Solo gritos: no hay frase que contar',
      viewsPerHour: Number((Number(views) > 0 ? Number(views) / ageScream : 0).toFixed(1)),
    };
  }

  // Transcripcion en bucle: mismo trozo cuatro veces o mas. No hay nada que contar.
  if (repeatedTrigram(String(transcript?.text || '')) >= 4) {
    const ageLoop = createdAt
      ? Math.max(0.25, (Date.now() - new Date(createdAt).getTime()) / 3600_000)
      : Math.max(0.25, seconds / 3600);
    return {
      score: 0,
      tags: ['transcripcion-rota'],
      reason: 'Transcripcion en bucle: no hay frase que contar',
      viewsPerHour: Number((Number(views) > 0 ? Number(views) / ageLoop : 0).toFixed(1)),
    };
  }

  // Puerta cerrada: lo explicito no entra ni con nota alta.
  if (countMatches(text, EXPLICIT)) {
    const ageHours = createdAt
      ? Math.max(0.25, (Date.now() - new Date(createdAt).getTime()) / 3600_000)
      : Math.max(0.25, seconds / 3600);
    return {
      score: 0,
      tags: ['explicito'],
      reason: 'Contenido explicito: no vale para Shorts',
      viewsPerHour: Number((Number(views) > 0 ? Number(views) / ageHours : 0).toFixed(1)),
    };
  }

  for (const signal of SIGNALS) {
    const hits = Math.min(signal.max, countMatches(text, signal.re));
    if (!hits) continue;
    score += hits * signal.weight;
    tags.push(signal.tag);
    labels.push(signal.label);
  }

  // Curiosidades del juego: es lo que el dueño quiere. Va con tope para que un
  // clip que solo dice "policia" no suba como si ensenara algo.
  const themeLabels = [];
  let themeScore = 0;
  for (const theme of THEMES) {
    const hits = Math.min(theme.max, countMatches(text, theme.re));
    if (!hits) continue;
    themeScore += hits * theme.weight;
    tags.push(theme.tag);
    themeLabels.push(theme.label);
  }
  if (themeScore > 0) score += Math.min(THEME_CAP, themeScore);
  labels.unshift(...themeLabels);

  // Ensenar algo Y hacerlo con intencion (montaje, mirad, espera) es justo lo
  // que el dueño pide: el clip no es una anecdota, es una demostracion.
  if (themeScore > 0 && tags.includes('gancho')) {
    score += 0.6;
    labels.push('lo ensena con intencion');
  }

  // Energia: como se dice, no solo que se dice.
  const exclamations = (String(transcript?.text || '').match(/[!?¡¿]/g) || []).length;
  const repeated = /(\b\w+\b)\s+\1\b/i.test(String(transcript?.text || ''));
  const energy = Math.min(1, exclamations / 4 + (repeated ? 0.4 : 0));
  if (energy > 0) {
    score += energy * 0.6;
    if (energy >= 0.6) {
      tags.push('intensidad');
      labels.push('lo dice gritando');
    }
  }

  // Prueba social: visitas por hora desde que se creo el clip.
  const ageHours = createdAt
    ? Math.max(0.25, (Date.now() - new Date(createdAt).getTime()) / 3600_000)
    : Math.max(0.25, seconds / 3600);
  const viewsPerHour = Number(views) > 0 ? Number(views) / ageHours : 0;
  if (viewsPerHour >= 5) {
    score += Math.min(1.6, Math.log10(1 + viewsPerHour) * 0.55);
    tags.push('comunidad');
    labels.push(`${Math.round(viewsPerHour)} visitas/hora`);
  }

  // Charla tecnica y clips con mucho silencio no valen para Shorts.
  const boringHits = countMatches(text, BORING);
  if (boringHits >= 2) {
    score -= Math.min(1.8, boringHits * 0.45);
    tags.push('charla-tecnica');
  }

  const density = words / seconds;
  if (words && density < 0.6) {
    score -= 1.0;
    tags.push('mucho-silencio');
  } else if (words && density < 1.1) {
    score -= 0.4;
  }

  const final = Math.max(0, Math.min(10, score));
  const rounded = Number(final.toFixed(1));

  const reason = why({ rounded, labels, tags, viewsPerHour, boringHits });

  return { score: rounded, tags, reason, viewsPerHour: Number(viewsPerHour.toFixed(1)) };
}

function why({ rounded, labels, tags, viewsPerHour, boringHits }) {
  if (tags.includes('gritos')) {
    return 'Solo gritos: no hay frase que contar';
  }
  if (tags.includes('explicito')) {
    return 'Contenido explicito: no vale para Shorts';
  }
  if (tags.includes('charla-tecnica') && rounded < 5) {
    return 'Habla de ajustes o menus: no hay momento que enseñar';
  }
  if (tags.includes('mucho-silencio') && rounded < 5) {
    return 'Mucho silencio y poca chicha para un Short';
  }
  const good = labels.filter((label) => !label.includes('visitas/hora')).slice(0, 3);
  if (!good.length) {
    return 'Sin momento claro: conversacion normal';
  }
  const visitas = viewsPerHour >= 5 ? ` · ${Math.round(viewsPerHour)} visitas/hora` : '';
  return `${good.join(', ')}${visitas}`;
}
