import { fetchJson, warn } from './util.js';

export function llmConfigured() {
  return Boolean(process.env.LLM_API_KEY && process.env.LLM_MODEL);
}

function extractJson(text) {
  const raw = String(text || '');
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('El LLM no devolvio JSON');
  return JSON.parse(body.slice(start, end + 1));
}

/**
 * Pide al modelo que puntue, titule y escriba el gancho de cada candidato.
 * Solo aceptamos score/title/hook/reason: los tiempos siguen siendo los nuestros.
 */
export async function rankWithLlm(candidates, { cfg, count, language }) {
  const baseUrl = (process.env.LLM_BASE_URL || 'https://freebuff.com/api/v1/paid').replace(/\/$/, '');
  const model = process.env.LLM_MODEL;
  const top = candidates.slice(0, 24);

  const list = top
    .map(
      (c, i) =>
        `[${i}] ${c.start.toFixed(1)}s-${c.end.toFixed(1)}s (audio ${c.features.loud}): ${String(c.text).slice(0, 500)}`,
    )
    .join('\n');

  const prompt = `Eres editor de clips virales para TikTok, Reels y Shorts de streamers jugando GTA 6.
Elige los ${count} mejores momentos del listado. Un buen clip: arranca con tension, tiene un pico claro (susto, risa, fail, jugada, reaccion) y se entiende sin contexto.

Devuelve SOLO este JSON, sin texto extra:
{"clips":[{"index":0,"score":9.1,"title":"...","hook":"...","reason":"..."}]}

Reglas:
- "index" debe existir en la lista.
- "title": maximo 65 caracteres, sin comillas, atractivo pero honesto.
- "hook": 2-5 palabras en MAYUSCULAS para quemar en pantalla.
- "score": 0-10.
- Escribe titulos y ganchos en ${language === 'en' ? 'ingles' : 'español'}.

Candidatos:
${list}`;

  const data = await fetchJson(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.LLM_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      max_tokens: 2000,
      messages: [
        { role: 'system', content: 'Respondes unicamente con JSON valido.' },
        { role: 'user', content: prompt },
      ],
    }),
  });

  const content = data?.choices?.[0]?.message?.content;
  const parsed = extractJson(Array.isArray(content) ? content.map((c) => c.text).join('') : content);
  const clips = Array.isArray(parsed.clips) ? parsed.clips : [];
  if (!clips.length) throw new Error('El LLM no devolvio clips');

  const ranked = [];
  for (const item of clips) {
    const index = Number(item.index);
    const candidate = top[index];
    if (!candidate) continue;
    const llmScore = Math.min(10, Math.max(0, Number(item.score) || 0));
    ranked.push({
      ...candidate,
      score: Number((llmScore / 10) * 0.85 + candidate.score * 0.15).toFixed(4),
      title: String(item.title || '').trim().slice(0, 80) || null,
      hook: String(item.hook || '').trim().slice(0, 40) || null,
      reason: String(item.reason || '').trim().slice(0, 200) || null,
      llmScore,
    });
  }

  if (!ranked.length) warn('Ningun indice del LLM coincidio con los candidatos');
  return ranked;
}
