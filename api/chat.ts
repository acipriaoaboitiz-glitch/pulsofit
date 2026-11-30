/**
 * POST /api/chat — nutrition chat.
 * Body: { messages: [{ role: 'user' | 'ai', text }], draft?: Item[], activities?: Activity[], context?: string, image?: <base64>, mimeType?, audio?: <base64 WAV> }
 * Answer: { reply, heard (transcript of the audio), meal, items: [{ name, brand, query, grams, kcal100, protein100, carbs100, fat100, exact }],
 *           activities: [{ cardio, minutes, yesterday }] }
 * Header (optional): Authorization: Bearer <supabase access token>
 *
 * - `items` is always the WHOLE meal being logged, so corrections replace the previous list.
 * - The numbers here are estimates unless `exact` says they were read from a label or typed by the user;
 *   the app then looks branded products up in Open Food Facts to replace the estimates with label data.
 * - Without GEMINI_API_KEY it answers 503 `ai_off`. Nothing is made up.
 *
 * Self-contained on purpose: nothing is imported from `src/`.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createClient } from '@supabase/supabase-js'

/** server env without depending on Node typings */
const ENV: Record<string, string | undefined> = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}

const GUEST_LIMIT = 60
/** wait for the first model, then for the backup (together they stay under maxDuration) */
const TIMEOUTS_MS = [14_000, 27_000]
export const config = { maxDuration: 60 }
/** the light model first (it answers in a second or two, also for label photos); the big one is the backup */
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash']

const guestHits = new Map<string, { day: string; n: number }>()
function guestAllowed(ip: string): boolean {
  const day = new Date().toISOString().slice(0, 10)
  const hit = guestHits.get(ip)
  if (!hit || hit.day !== day) {
    guestHits.set(ip, { day, n: 1 })
    return true
  }
  if (hit.n >= GUEST_LIMIT) return false
  hit.n += 1
  return true
}

const num = (v: unknown, max: number) => {
  const x = Number(v)
  return Number.isFinite(x) ? Math.min(max, Math.max(0, Math.round(x * 10) / 10)) : 0
}
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

const MEALS = ['desayuno', 'comida', 'cena', 'snack']

function normaliseItem(raw: unknown) {
  const r = (raw ?? {}) as Record<string, unknown>
  const name = str(r.name, 80)
  const grams = Math.round(num(r.grams, 5000))
  if (!name || grams <= 0) return null
  return {
    name,
    brand: str(r.brand, 40),
    query: str(r.query, 60) || name,
    grams,
    kcal100: Math.round(num(r.kcal100, 900)),
    protein100: num(r.protein100, 100),
    carbs100: num(r.carbs100, 100),
    fat100: num(r.fat100, 100),
    exact: r.exact === 'label' || r.exact === 'user' ? r.exact : '',
  }
}

const normaliseItems = (list: unknown) => (Array.isArray(list) ? list : []).slice(0, 20).flatMap((i) => normaliseItem(i) ?? [])

/** same ids as the app's activity list; the inclined treadmill has its own screen */
const CARDIO = ['walk', 'run', 'bike', 'elliptical', 'swim', 'sport']

/** The app works out the calories from these, so the model never has to. */
const normaliseActivities = (list: unknown) =>
  (Array.isArray(list) ? list : []).slice(0, 6).flatMap((raw) => {
    const r = (raw ?? {}) as Record<string, unknown>
    const minutes = Math.round(num(r.minutes, 600))
    return CARDIO.includes(String(r.cardio)) && minutes > 0 ? [{ cardio: String(r.cardio), minutes, yesterday: r.yesterday === true }] : []
  })

const PROMPT =
  'Eres el asistente de nutrición y deporte de una app española. Hablas en español de España, cercano y muy breve.\n' +
  'Tu trabajo: apuntar lo que el usuario ha comido, apuntar el deporte que ha hecho y resolver sus dudas.\n\n' +
  'Reglas de "activities":\n' +
  '- Es la lista del deporte PENDIENTE de guardar: parte de ACTIVIDAD PENDIENTE, añade lo nuevo, aplica las correcciones y quita lo que pida.\n' +
  '- Añade solo deporte que el usuario cuente ahora como ya hecho (también si lo completa al contestar a tu pregunta). Lo que no ha hecho («hoy no he ido al gimnasio») o piensa hacer no se apunta.\n' +
  '- "cardio": "walk" (caminar, senderismo y actividades suaves como yoga), "run" (correr), "bike" (bici), "elliptical" (elíptica), "swim" (nadar), ' +
  '"sport" (fútbol, pádel, tenis, baloncesto y cualquier otro deporte o esfuerzo intenso).\n' +
  '- "minutes": duración en minutos («hora y media» son 90). Si no dice cuánto tiempo, no lo añadas y pregúntaselo.\n' +
  '- "yesterday": true solo si dice que fue ayer.\n' +
  '- Solo si el usuario menciona la cinta o las pesas: no las añadas y explícale en "reply" que la cinta se apunta con el botón «Cinta» y las pesas en «Gimnasio». Si no las menciona, no hables de ellas.\n' +
  '- No calcules las calorías de lo que está pendiente: las calcula la app.\n\n' +
  'Reglas de "items" (solo comida y bebida; contar un deporte no cambia esta lista):\n' +
  '- Es SIEMPRE la lista completa de la comida que se está apuntando: parte de la LISTA ACTUAL, añade lo nuevo, aplica las correcciones y quita lo que pida.\n' +
  '- Conserva exactamente el mismo "name" y "brand" de la lista actual salvo que el usuario cambie ese alimento.\n' +
  '- La LISTA ACTUAL manda sobre la conversación: no vuelvas a añadir algo que ya no está en ella salvo que lo pida ahora.\n' +
  '- Un elemento por cada alimento o bebida, sin saltarte ninguno (incluye aceite, salsas y pan si los menciona).\n' +
  '- "name": nombre concreto del alimento y cómo está preparado ("Arroz blanco cocido", no "Arroz").\n' +
  '- "brand": la marca o el supermercado de marca propia SOLO si el usuario lo dice o se ve en la foto; si no, "".\n' +
  '- "query": de 1 a 4 palabras para buscar ese producto en una base de datos, sin marca ni cantidades.\n' +
  '- "grams": gramos (o ml) consumidos; si no dice cantidad usa la ración habitual en España y dilo en "reply".\n' +
  '- "kcal100", "protein100", "carbs100", "fat100": valores por 100 g, coherentes entre sí (4·proteína + 4·hidratos + 9·grasa ≈ kcal).\n' +
  '- "exact": "label" SOLO si has leído esos valores en una etiqueta nutricional de la foto adjunta (cópialos tal cual, columna por 100 g o 100 ml; si solo hay valores por ración, conviértelos a 100 g); ' +
  '"user" SOLO si el usuario ha escrito los valores; en cualquier otro caso "". Si la tabla no se lee bien, no la inventes: deja "" y pide otra foto en "reply".\n\n' +
  'Reglas de "reply": 1 a 3 frases. No repitas las cifras de la lista (la app ya las enseña y puede corregirlas con datos de etiqueta). ' +
  'Si falta un dato que cambia mucho el resultado (tamaño, marca, cómo está cocinado), haz UNA sola pregunta. ' +
  'Si solo pregunta una duda (por ejemplo qué cenar o cuánta proteína le falta), respóndela con el RESUMEN DE HOY y deja la lista como estaba. ' +
  'No des consejos médicos.\n' +
  'IMPORTANTE: tú no guardas nada; se guarda cuando el usuario pulsa el botón. Prohibido decir «apuntado», «anotado», «guardado» o «te he apuntado». ' +
  'Cuando haya algo en las listas, termina con «Revísalo y guárdalo con el botón.».\n' +
  '"meal": "desayuno", "comida", "cena" o "snack" si lo dice; si no, "".\n' +
  'Si el último mensaje trae un audio, es el usuario hablando: trátalo como su mensaje y escribe en "heard" la transcripción literal en español. ' +
  'Si el audio no se entiende o no habla de comida, nutrición ni deporte, no inventes nada: deja las listas como estaban y dilo en "reply". Sin audio, "heard" es "".'

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    heard: { type: 'STRING' },
    reply: { type: 'STRING' },
    meal: { type: 'STRING' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          brand: { type: 'STRING' },
          query: { type: 'STRING' },
          grams: { type: 'NUMBER' },
          kcal100: { type: 'NUMBER' },
          protein100: { type: 'NUMBER' },
          carbs100: { type: 'NUMBER' },
          fat100: { type: 'NUMBER' },
          exact: { type: 'STRING' },
        },
        required: ['name', 'brand', 'query', 'grams', 'kcal100', 'protein100', 'carbs100', 'fat100', 'exact'],
      },
    },
    activities: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { cardio: { type: 'STRING' }, minutes: { type: 'NUMBER' }, yesterday: { type: 'BOOLEAN' } },
        required: ['cardio', 'minutes', 'yesterday'],
      },
    },
  },
  required: ['heard', 'reply', 'meal', 'items', 'activities'],
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Método no permitido' })
  }

  const body = (req.body ?? {}) as { messages?: { role?: string; text?: string }[]; draft?: unknown; activities?: unknown; context?: string; image?: string; mimeType?: string; audio?: string }
  const image = typeof body.image === 'string' ? body.image : ''
  if (image.length > 4_000_000) return res.status(413).json({ error: 'Imagen demasiado grande' })
  const audio = typeof body.audio === 'string' ? body.audio : ''
  // 60 s of 16 kHz mono WAV is about 2.6 million characters in base64
  if (audio.length > 2_800_000 || audio.length + image.length > 4_200_000) return res.status(413).json({ error: 'El audio es demasiado largo' })
  const mimeType = body.mimeType && /^image\/(jpeg|png|webp)$/.test(body.mimeType) ? body.mimeType : 'image/jpeg'
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .slice(-10)
    .map((m) => ({ role: m?.role === 'ai' ? 'model' : 'user', text: str(m?.text, 800) }))
    .filter((m) => m.text)
  while (messages[0]?.role === 'model') messages.shift() // a conversation starts with the user
  const last = messages.at(-1)
  if (!last || last.role !== 'user') return res.status(400).json({ error: 'Falta el mensaje' })

  const key = ENV.GEMINI_API_KEY
  if (!key) return res.status(503).json({ code: 'ai_off', error: 'El chat todavía no está activado.' })

  // ---- quota ----
  const supaUrl = ENV.VITE_SUPABASE_URL ?? ENV.SUPABASE_URL
  const supaAnon = ENV.VITE_SUPABASE_ANON_KEY ?? ENV.SUPABASE_ANON_KEY
  const auth = req.headers.authorization
  const token = auth?.startsWith('Bearer ') ? auth.slice(7) : null
  if (token && supaUrl && supaAnon) {
    const sb = createClient(supaUrl, supaAnon, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await sb.rpc('consume_ai', { p_kind: 'text' })
    if (error) return res.status(401).json({ error: 'Sesión no válida' })
    if (typeof data === 'number' && data < 0) return res.status(429).json({ error: 'Límite diario alcanzado' })
  } else {
    const fwd = req.headers['x-forwarded-for']
    const ip = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim() ?? 'unknown'
    if (!guestAllowed(ip)) return res.status(429).json({ error: 'Límite diario alcanzado' })
  }

  // ---- Gemini ----
  const contents = messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] as object[] }))
  if (image) contents.at(-1)!.parts.unshift({ inlineData: { mimeType, data: image } })
  if (audio) contents.at(-1)!.parts.unshift({ inlineData: { mimeType: 'audio/wav', data: audio } })
  const system = `${PROMPT}\n\nLISTA ACTUAL: ${JSON.stringify(normaliseItems(body.draft))}\nACTIVIDAD PENDIENTE: ${JSON.stringify(normaliseActivities(body.activities))}\nRESUMEN DE HOY: ${str(body.context, 400) || 'sin datos'}`
  const payload = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents,
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json', responseSchema: SCHEMA },
  })
  const models = ENV.GEMINI_MODEL ? [ENV.GEMINI_MODEL, ...MODELS] : MODELS

  let status = 0
  try {
    for (const [attempt, model] of models.slice(0, 2).entries()) {
      // null = too slow or network error
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: payload,
        signal: AbortSignal.timeout(TIMEOUTS_MS[attempt]!),
      }).catch(() => null)
      if (!r) {
        status = 504
        continue
      }
      if (!r.ok) {
        status = r.status
        if (r.status === 404 || r.status === 429 || r.status >= 500) continue // retired / busy: try the other model
        break
      }
      const json = (await r.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
      const out = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
      if (!out) return res.status(502).json({ error: 'Respuesta vacía de la IA' })
      const parsed = JSON.parse(out) as { heard?: string; reply?: string; meal?: string; items?: unknown; activities?: unknown }
      const items = normaliseItems(parsed.items)
      // "label" is only believable when a photo came with this message
      if (!image) for (const it of items) if (it.exact === 'label' && !normaliseItems(body.draft).some((d) => d.exact === 'label' && d.name === it.name)) it.exact = ''
      return res.status(200).json({ heard: audio ? str(parsed.heard, 800) : '', reply: str(parsed.reply, 600), meal: MEALS.includes(String(parsed.meal)) ? parsed.meal : '', items, activities: normaliseActivities(parsed.activities) })
    }
    const why = status === 504 ? 'La IA tarda demasiado. Inténtalo de nuevo.' : status === 400 || status === 403 ? 'La clave de la IA no es válida.' : status === 429 ? 'La IA está saturada o sin cuota. Prueba en un rato.' : `La IA respondió con un error (${status}).`
    return res.status(502).json({ error: why })
  } catch {
    return res.status(500).json({ error: 'No he podido responder. Inténtalo de nuevo.' })
  }
}
