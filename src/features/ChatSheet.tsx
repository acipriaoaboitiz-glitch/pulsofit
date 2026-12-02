import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowUp, AudioLines, Camera, Check, ChevronDown, Keyboard, Loader2, Mic, Minus, Pause, Play, Plus, RefreshCw, RotateCcw, ScanBarcode, Trash2, X } from 'lucide-react'
import { Orb } from '../components/Orb'
import { Sheet } from '../components/Sheet'
import { MealPicker } from './ProductSheet'
import { ChatActivities } from './ChatActivities'
import type { PendingActivity } from './ChatActivities'
import { ChatExercises } from './ChatExercises'
import { cardioById } from '../lib/calc'
import { gymCatalog, gymPlan, mergeExercises } from '../lib/chatGym'
import type { PendingExercise } from '../lib/chatGym'
import { exerciseById } from '../lib/exercises'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { compressImage } from '../lib/ai'
import { MAX_AUDIO_SECONDS, startRecording, toVoiceNote } from '../lib/audio'
import type { Recording, VoiceNote } from '../lib/audio'
import { SOURCE_INFO, findData, itemKey, mergeDraft, picked, sendChat } from '../lib/nutriChat'
import type { DraftItem, Source } from '../lib/nutriChat'
import { macrosFor } from '../lib/off'
import type { FoodLog, Meal } from '../lib/types'
import { MEALS, cn, haptic } from '../lib/utils'

interface Message {
  role: 'user' | 'ai'
  text: string
  image?: string
  audio?: VoiceNote
  /** what the AI understood from the voice note */
  heard?: string
}

interface Attempt {
  list: Message[]
  image?: string
  audio?: VoiceNote
}

/** The conversation survives closing the sheet (to scan a code, for example) while the app stays open. */
const memory: { messages: Message[]; draft: DraftItem[]; activities: PendingActivity[]; exercises: PendingExercise[]; since: number; meal: Meal | null; busy: boolean; sync?: () => void } = { messages: [], draft: [], activities: [], exercises: [], since: 0, meal: null, busy: false }

const EXAMPLES = ['200 g de arroz, pechuga y un yogur Hacendado', 'He jugado a fútbol hora y media', 'Press banca 3x10 con 60 kg', '¿Qué ceno para llegar a mi proteína?']

const LOG_SOURCE: Record<Source, FoodLog['source']> = { label: 'custom', user: 'custom', mine: 'custom', table: 'custom', off: 'search', ai: 'ai' }

const BARS = 28
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

function VoicePlayer({ note }: { note: VoiceNote }) {
  const ref = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [progress, setProgress] = useState(0)
  // a fixed drawing per note, only decorative: characters taken from all along the recording
  const heights = Array.from({ length: BARS }, (_, i) => 5 + ((note.url.charCodeAt(Math.floor(((i + 0.5) / BARS) * note.url.length) + (i % 3)) * 7) % 18))

  const toggle = () => {
    const a = ref.current
    if (!a) return
    if (playing) a.pause()
    else void a.play().catch(() => setPlaying(false))
  }

  return (
    <div className="flex items-center gap-2.5">
      <audio
        ref={ref}
        src={note.url}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setProgress(0)}
        onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime / Math.max(0.1, note.seconds))}
      />
      <button aria-label={playing ? 'Pausar audio' : 'Escuchar audio'} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald text-[#03130d] active:scale-90" onClick={toggle}>
        {playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" className="ml-0.5" />}
      </button>
      <span className="flex h-6 items-center gap-[2px]" aria-hidden>
        {heights.map((h, i) => (
          <i key={i} className="w-[3px] rounded-full" style={{ height: h, background: i / BARS < progress ? '#10B981' : 'rgba(255,255,255,0.35)' }} />
        ))}
      </span>
      <span className="num text-[11px] text-white/60">{clock(note.seconds)}</span>
    </div>
  )
}

function Bubble({ m }: { m: Message }) {
  const mine = m.role === 'user'
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className={cn('flex items-end gap-2', mine ? 'justify-end' : 'justify-start')}>
      {!mine && <Orb />}
      <div
        className={cn('max-w-[82%] whitespace-pre-wrap rounded-[22px] border px-3.5 py-2.5 text-[14px] leading-snug', mine ? 'rounded-br-md border-emerald/30' : 'rounded-bl-md border-white/[0.08]')}
        style={{ background: mine ? 'linear-gradient(140deg, rgba(16,185,129,0.3), rgba(6,182,212,0.16))' : 'linear-gradient(160deg, rgba(139,92,246,0.14), rgba(255,255,255,0.04) 60%)' }}
      >
        {m.image && <img src={m.image} alt="Foto enviada" className="mb-2 max-h-44 rounded-2xl object-cover" />}
        {m.audio && <VoicePlayer note={m.audio} />}
        {m.text && <div className={m.audio ? 'mt-2' : undefined}>{m.text}</div>}
        {m.heard && <div className="mt-2 border-t border-white/10 pt-1.5 text-[12.5px] italic text-white/70">«{m.heard}»</div>}
      </div>
    </motion.div>
  )
}

function Typing() {
  return (
    <div className="flex items-end gap-2" role="status" aria-label="Pensando">
      <Orb />
      <div className="flex items-center gap-1.5 rounded-[22px] rounded-bl-md border border-white/[0.08] bg-neon/10 px-4 py-3.5">
        {[0, 1, 2].map((i) => (
          <motion.span key={i} className="h-2 w-2 rounded-full bg-violet-300" animate={{ y: [0, -5, 0], opacity: [0.4, 1, 0.4] }} transition={{ repeat: Infinity, duration: 0.9, delay: i * 0.15 }} />
        ))}
      </div>
    </div>
  )
}

function Badge({ source }: { source: Source }) {
  const info = SOURCE_INFO[source]
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-bold" style={{ background: `${info.color}1f`, color: info.color }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: info.color }} />
      {info.label}
    </span>
  )
}

function ItemCard({ item, onChange, onRemove, onLabel }: { item: DraftItem; onChange: (patch: Partial<DraftItem>) => void; onRemove: () => void; onLabel: () => void }) {
  const [showOptions, setShowOptions] = useState(false)
  const [typed, setTyped] = useState<string | null>(null)
  const option = picked(item)
  const m = macrosFor(option.per100, item.grams)
  const matched = option.source === 'off' || option.source === 'mine' || (option.source === 'table' && option.brand)
  const setGrams = (g: number) => onChange({ grams: Math.min(5000, Math.max(0, Math.round(g))) })

  return (
    <li className="card-raised p-3">
      <div className="flex items-start gap-2.5">
        {option.image && <img src={option.image} alt="" className="h-11 w-11 shrink-0 rounded-xl bg-white object-contain p-0.5" />}
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-bold leading-tight">
            {item.name}
            {item.brand && <span className="font-semibold text-white/45"> · {item.brand}</span>}
          </div>
          {matched && (
            <div className="mt-0.5 truncate text-[11.5px] text-white/45">
              Ficha: {option.name}
              {option.brand ? ` (${option.brand})` : ''}
            </div>
          )}
          <div className="mt-1.5">
            {item.searching ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-aqua">
                <Loader2 size={12} className="animate-spin" /> Buscando la etiqueta…
              </span>
            ) : (
              <Badge source={option.source} />
            )}
          </div>
        </div>
        <div className="num shrink-0 text-right">
          <div className="text-[20px] font-bold leading-none text-fire">{m.kcal}</div>
          <div className="text-[10px] text-white/35">kcal</div>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center rounded-2xl border border-white/[0.08] bg-black/25 p-0.5">
          <button aria-label="Menos 10 gramos" className="grid h-10 w-10 place-items-center rounded-xl active:scale-90 active:bg-white/10" onClick={() => setGrams(item.grams - 10)}>
            <Minus size={15} />
          </button>
          <label className="flex items-center">
            <input
              className="num w-[50px] bg-transparent text-right text-white outline-none"
              inputMode="numeric"
              aria-label={`Gramos de ${item.name}`}
              value={typed ?? String(item.grams)}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                const v = e.target.value
                if (!/^\d{0,4}$/.test(v)) return
                setTyped(v)
                setGrams(Number(v))
              }}
              onBlur={() => setTyped(null)}
            />
            <span className="pl-1 pr-0.5 text-[12px] text-white/40">g</span>
          </label>
          <button aria-label="Más 10 gramos" className="grid h-10 w-10 place-items-center rounded-xl active:scale-90 active:bg-white/10" onClick={() => setGrams(item.grams + 10)}>
            <Plus size={15} />
          </button>
        </div>
        <div className="num flex gap-2 text-[12px] font-bold">
          <span className="text-emerald">P {m.protein}</span>
          <span className="text-aqua">C {m.carbs}</span>
          <span className="text-violet-300">G {m.fat}</span>
        </div>
      </div>

      <div className="mt-1.5 flex items-center gap-x-4 text-[12px] font-bold">
        {!item.searching && item.options.length > 1 && (
          <button className="flex min-h-[36px] items-center gap-1 text-left text-violet-300" aria-expanded={showOptions} onClick={() => setShowOptions((v) => !v)}>
            {option.source === 'ai' && item.options.some((o) => o.source === 'off' || o.source === 'mine') ? 'Hay fichas parecidas' : '¿No es este?'} <ChevronDown size={14} className={cn('transition', showOptions && 'rotate-180')} />
          </button>
        )}
        {!item.searching && (option.source === 'ai' || option.source === 'table') && (
          <button className="flex min-h-[36px] items-center gap-1 text-left text-emerald" onClick={onLabel}>
            <Camera size={13} /> Foto de la etiqueta
          </button>
        )}
        <button aria-label={`Quitar ${item.name}`} className="ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-lg text-white/35 active:text-fire" onClick={onRemove}>
          <Trash2 size={15} />
        </button>
      </div>

      {item.offline && !item.searching && (
        <button className="mt-1 flex min-h-[32px] items-center gap-1.5 text-left text-[12px] font-bold text-fire" onClick={() => onChange({ searching: true, offline: false, options: item.options.filter((o) => o.source === 'ai').slice(0, 1), pick: 0 })}>
          <RefreshCw size={13} className="shrink-0" /> La base de etiquetas no ha respondido · Reintentar
        </button>
      )}

      {showOptions && (
        <ul className="mt-1.5 space-y-1.5">
          {item.options.map((o, i) => (
            <li key={`${o.source}-${o.name}-${i}`}>
              <button
                className={cn('flex w-full items-center gap-2 rounded-2xl border p-2.5 text-left active:scale-[0.99]', i === item.pick ? 'border-emerald/50 bg-emerald/10' : 'border-white/[0.07] bg-white/[0.03]')}
                onClick={() => {
                  haptic(6)
                  onChange({ pick: i, touched: true })
                  setShowOptions(false)
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-bold">{o.name}</span>
                  <span className="block truncate text-[11px] text-white/45">
                    {SOURCE_INFO[o.source].label}
                    {o.brand ? ` · ${o.brand}` : ''}
                  </span>
                </span>
                <span className="num shrink-0 text-right text-[12px] font-bold">
                  {o.per100.kcal}
                  <span className="block text-[9.5px] text-white/35">kcal/100g</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/** Totals of the meal being logged, with how its energy splits between the three macros. */
function Totals({ draft }: { draft: DraftItem[] }) {
  const t = draft.reduce(
    (a, d) => {
      const m = macrosFor(picked(d).per100, d.grams)
      return { kcal: a.kcal + m.kcal, protein: a.protein + m.protein, carbs: a.carbs + m.carbs, fat: a.fat + m.fat }
    },
    { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  )
  const parts = [
    { l: 'Proteína', g: t.protein, e: t.protein * 4, c: '#10B981' },
    { l: 'Hidratos', g: t.carbs, e: t.carbs * 4, c: '#06B6D4' },
    { l: 'Grasas', g: t.fat, e: t.fat * 9, c: '#8B5CF6' },
  ]
  const energy = Math.max(1, parts.reduce((a, p) => a + p.e, 0))
  return (
    <div className="card p-4">
      <div className="flex items-end justify-between">
        <span className="label">Tu comida · revísala</span>
        <span className="num text-[28px] font-bold leading-none">
          {Math.round(t.kcal)}
          <span className="ml-1 text-[12px] text-white/40">kcal</span>
        </span>
      </div>
      <div className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full bg-white/[0.06]">
        {parts.map((p) => (
          <motion.span key={p.l} className="h-full" style={{ background: p.c }} initial={{ width: 0 }} animate={{ width: `${(p.e / energy) * 100}%` }} />
        ))}
      </div>
      <div className="mt-2.5 flex justify-between gap-2 text-[11.5px]">
        {parts.map((p) => (
          <span key={p.l} className="text-white/55">
            <b className="num" style={{ color: p.c }}>
              {Math.round(p.g)} g
            </b>{' '}
            {p.l}
          </span>
        ))}
      </div>
    </div>
  )
}

function ChatBody({ meal: initialMeal, date, record }: { meal: Meal; date: string; record?: boolean }) {
  const ui = useUI()
  const { state, targets, totals, addFood, saveFood } = useStore()
  const [messages, setMessages] = useState<Message[]>(memory.messages)
  const [draft, setDraft] = useState<DraftItem[]>(memory.draft)
  const [activities, setActivities] = useState<PendingActivity[]>(memory.activities)
  const [exercises, setExercises] = useState<PendingExercise[]>(memory.exercises)
  const [meal, setMeal] = useState<Meal>(memory.meal ?? initialMeal)
  const [text, setText] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [voice, setVoice] = useState<VoiceNote | null>(null)
  const [busy, setBusy] = useState(memory.busy)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState<Attempt | null>(null)
  const [mic, setMic] = useState<'off' | 'starting' | 'on' | 'preparing'>('off')
  const [seconds, setSeconds] = useState(0)
  const [levels, setLevels] = useState<number[]>([])
  const photoRef = useRef<HTMLInputElement>(null)
  const audioRef = useRef<HTMLInputElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const answerRef = useRef<HTMLDivElement>(null)
  const recording = useRef<Recording | null>(null)
  const alive = useRef(true)

  // an answer can arrive after the sheet was closed and opened again: the view on screen picks it up
  useEffect(() => {
    alive.current = true
    memory.sync = () => {
      setMessages(memory.messages)
      setDraft(memory.draft)
      setActivities(memory.activities)
      setExercises(memory.exercises)
      setBusy(memory.busy)
      if (memory.meal) setMeal(memory.meal)
    }
    return () => {
      alive.current = false
      memory.sync = undefined
      recording.current?.cancel()
      recording.current = null
    }
  }, [])

  useEffect(() => {
    memory.messages = messages
    memory.draft = draft
    memory.activities = activities
    memory.exercises = exercises
  }, [messages, draft, activities, exercises])

  useEffect(() => {
    if (!messages.length && !error) return
    // a new answer with a list is read from its beginning; everything else sticks to the bottom
    if (!busy && !error && (draft.length || activities.length || exercises.length) && messages.at(-1)?.role === 'ai') answerRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    else endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }, [messages.length, busy, error])

  // label data is looked up one food at a time (the public database limits how fast it can be asked)
  const next = draft.find((d) => d.searching)
  const nextKey = next?.key
  useEffect(() => {
    if (!next) return
    let cancelled = false
    void findData(next, state.saved)
      .catch(() => ({ options: next.options, pick: 0, offline: true }))
      .then((found) => {
        if (cancelled) return
        setDraft((list) => list.map((d) => (d.key === next.key && d.searching ? { ...d, ...found, searching: false } : d)))
      })
    return () => {
      cancelled = true
    }
    // one lookup per food: editing grams must not restart it
  }, [nextKey])

  const send = async ({ list, image, audio }: Attempt) => {
    memory.busy = true
    setBusy(true)
    setError('')
    setRetry(null)
    const t = totals(date)
    const sport = state.cardio.filter((c) => c.date === date).map((c) => `${cardioById(c.cardio).name} ${c.minutes} min`)
    const gym = state.sessions.filter((s) => s.date === date).flatMap((s) => s.exercises.map((e) => exerciseById(e.exerciseId)?.name ?? e.exerciseId))
    const context = targets
      ? `consumido ${Math.round(t.consumed)} de ${targets.kcal + t.burned} kcal; proteína ${Math.round(t.protein)} de ${targets.protein} g; hidratos ${Math.round(t.carbs)} de ${targets.carbs} g; grasa ${Math.round(t.fat)} de ${targets.fat} g; ` +
        `quemadas con actividad ${Math.round(t.burned)} kcal; deporte ya apuntado: ${sport.join(', ') || 'ninguno'}; gimnasio ya apuntado: ${gym.join(', ') || 'nada'}`
      : ''
    try {
      const history = list.slice(memory.since).map((m) => ({ role: m.role, text: [m.text, m.heard].filter(Boolean).join(' ') || '(mensaje de voz)' }))
      const pending = memory.activities.map(({ key, ...a }) => a)
      const lifting = { exercises: memory.exercises.map(({ key, fromLast, ...e }) => e), catalog: gymCatalog(), plan: gymPlan(state.routines) }
      const answer = await sendChat({ messages: history, draft: memory.draft, activities: pending, gym: lifting, context, image, audio: audio?.url })
      memory.draft = mergeDraft(memory.draft, answer.items, !!image)
      memory.activities = answer.activities.map((a, i) => ({ ...a, key: `${a.cardio}-${i}` }))
      memory.exercises = mergeExercises(memory.exercises, answer.exercises, state.sessions)
      // the transcript stays in the bubble: it is what later messages are understood with
      const said = list.map((m, i) => (i === list.length - 1 && audio ? { ...m, heard: answer.heard } : m))
      memory.messages = [...said, { role: 'ai', text: answer.reply || 'Hecho.' }]
      if (answer.meal) memory.meal = answer.meal
      haptic(12)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No he podido responder.')
      setRetry({ list, image, audio })
    } finally {
      memory.busy = false
      memory.sync?.()
    }
  }

  const submit = (value = text, note: VoiceNote | null = voice) => {
    const clean = value.trim()
    if (memory.busy || (!clean && !photo && !note)) return
    const message: Message = { role: 'user', text: clean || (note ? '' : 'Mira esta foto.'), image: photo ?? undefined, audio: note ?? undefined }
    const list = [...memory.messages, message]
    memory.messages = list
    setMessages(list)
    setText('')
    setPhoto(null)
    setVoice(null)
    void send({ list, image: message.image, audio: message.audio })
  }

  // ---------------------------------------------------------------- voice
  const startVoice = async () => {
    if (mic !== 'off' || memory.busy) return
    setError('')
    setRetry(null)
    setMic('starting')
    try {
      const started = await startRecording()
      if (!alive.current) return started.cancel()
      recording.current = started
      setSeconds(0)
      setLevels([])
      setMic('on')
      haptic(15)
    } catch (e) {
      setMic('off')
      setError(e instanceof Error ? e.message : 'No se pudo grabar.')
    }
  }

  const stopAndSend = async () => {
    const current = recording.current
    if (!current) return
    recording.current = null
    setMic('preparing')
    try {
      const note = await toVoiceNote(await current.stop())
      if (alive.current) submit(text, note)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo preparar el audio.')
    } finally {
      setMic('off')
    }
  }

  const cancelRecording = () => {
    recording.current?.cancel()
    recording.current = null
    setMic('off')
  }

  // the one-minute limit must call the current version of the function
  const stopRef = useRef(stopAndSend)
  stopRef.current = stopAndSend

  useEffect(() => {
    if (mic !== 'on') return
    const started = Date.now()
    const t = window.setInterval(() => {
      const passed = Math.floor((Date.now() - started) / 1000)
      setSeconds(passed)
      setLevels((l) => [...l.slice(1 - BARS), recording.current?.level() ?? 0])
      if (passed >= MAX_AUDIO_SECONDS) void stopRef.current()
    }, 100)
    return () => window.clearInterval(t)
  }, [mic])

  // opened from the microphone button of the home screen
  useEffect(() => {
    if (!record) return
    const t = window.setTimeout(() => void startVoice(), 250)
    return () => window.clearTimeout(t)
  }, [])

  // ---------------------------------------------------------------- attachments
  const attach = async (file: File | undefined) => {
    if (!file) return
    setError('')
    setRetry(null)
    const isAudio = file.type.startsWith('audio/') || /\.(ogg|opus|m4a|mp3|wav|aac)$/i.test(file.name)
    try {
      if (isAudio) setVoice(await toVoiceNote(file))
      // large enough to read the small print of a nutrition table
      else setPhoto(await compressImage(file, 1600, 0.85))
    } catch (e) {
      setError(isAudio && e instanceof Error ? e.message : 'No se pudo abrir esa imagen. Prueba con otra.')
    }
  }

  const askLabel = (item: DraftItem) => {
    setText(`Esta es la etiqueta de: ${item.name}${item.brand ? ` (${item.brand})` : ''}`)
    photoRef.current?.click()
  }

  const patch = (key: string, change: Partial<DraftItem>) => setDraft((list) => list.map((d) => (d.key === key ? { ...d, ...change } : d)))

  const searching = draft.some((d) => d.searching)
  const mealLabel = MEALS.find((m) => m.id === meal)?.label ?? ''
  const totalKcal = draft.reduce((a, d) => a + macrosFor(picked(d).per100, d.grams).kcal, 0)

  const save = () => {
    const ready = draft.filter((d) => d.grams > 0)
    if (!ready.length || searching) return
    haptic([14, 30, 14])
    const known = new Set(state.saved.map((s) => itemKey(s.name, s.brand ?? '')))
    let protein = 0
    for (const d of ready) {
      const o = picked(d)
      const macros = macrosFor(o.per100, d.grams)
      protein += macros.protein
      addFood({ date, meal, name: d.name, brand: d.brand || undefined, grams: d.grams, ...macros, source: LOG_SOURCE[o.source], image: o.image })
      // values read from a label or typed by hand are remembered, so next time they are used directly
      if ((o.source === 'label' || o.source === 'user') && !known.has(itemKey(d.name, d.brand))) {
        saveFood({ name: d.name, brand: d.brand || undefined, kcal100: o.per100.kcal, protein100: o.per100.protein, carbs100: o.per100.carbs, fat100: o.per100.fat, servingG: d.grams })
      }
    }
    const done: Message = { role: 'ai', text: `✅ Apuntado en ${mealLabel}: ${ready.length} ${ready.length === 1 ? 'alimento' : 'alimentos'}, ${totalKcal} kcal y ${Math.round(protein)} g de proteína.` }
    const list = [...messages, done]
    memory.since = list.length // what is already in the diary is not sent again
    memory.meal = null
    setMessages(list)
    setDraft([])
  }

  const logged = (text: string) => {
    const list = [...messages, { role: 'ai' as const, text }]
    memory.since = list.length // told and saved: sending it again could log it twice
    setMessages(list)
  }

  const reset = () => {
    memory.since = 0
    memory.meal = null
    setMessages([])
    setDraft([])
    setActivities([])
    setExercises([])
    setError('')
    setRetry(null)
    setText('')
    setPhoto(null)
    setVoice(null)
  }

  const canSend = !!text.trim() || !!photo || !!voice
  const taking = mic === 'on' || mic === 'preparing'
  const round = 'grid h-11 w-11 shrink-0 place-items-center rounded-full active:scale-90 disabled:opacity-40'

  return (
    <div className="flex h-full min-h-0 flex-col">
      <input
        ref={photoRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void attach(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <input
        ref={audioRef}
        type="file"
        accept="audio/*,.ogg,.opus,.m4a"
        className="hidden"
        onChange={(e) => {
          void attach(e.target.files?.[0])
          e.target.value = ''
        }}
      />

      <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-1 pb-3">
        {messages.length === 0 && (
          <div className={cn('flex flex-col items-center justify-center py-3 text-center', !error && 'min-h-full')}>
            <motion.div animate={{ scale: [1, 1.06, 1] }} transition={{ repeat: Infinity, duration: 3.2, ease: 'easeInOut' }}>
              <Orb size={76} />
            </motion.div>
            <h3 className="mt-4 text-[24px] font-extrabold leading-tight tracking-tight">¿Qué has comido o hecho?</h3>
            <p className="mt-1.5 max-w-[300px] text-[13px] leading-snug text-white/55">Comida, gimnasio o deporte, dímelo como quieras. Con la marca busco su etiqueta.</p>
            <div className="mt-5 grid w-full grid-cols-3 gap-2">
              {[
                { l: 'Escribir', icon: Keyboard, c: '#10B981', go: () => textRef.current?.focus() },
                { l: 'Hablar', icon: Mic, c: '#8B5CF6', go: () => void startVoice() },
                { l: 'Etiqueta', icon: Camera, c: '#06B6D4', go: () => photoRef.current?.click() },
              ].map((a) => (
                <button key={a.l} onClick={a.go} className="flex min-h-[84px] flex-col items-center justify-center gap-2 rounded-[22px] border border-white/[0.08] text-[12.5px] font-bold active:scale-95" style={{ background: `linear-gradient(160deg, ${a.c}2e, rgba(11,15,23,0.9) 75%)` }}>
                  <a.icon size={22} style={{ color: a.c }} />
                  {a.l}
                </button>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {EXAMPLES.map((e) => (
                <button key={e} className="chip !whitespace-normal !text-left !text-[12.5px]" onClick={() => submit(e, null)}>
                  {e}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} ref={i === messages.length - 1 ? answerRef : undefined}>
            <Bubble m={m} />
          </div>
        ))}

        {busy && <Typing />}

        {error && (
          <div className="flex items-center gap-3 rounded-2xl border border-fire/25 bg-fire/10 p-3" role="alert">
            <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-white/75">{error}</p>
            {retry && (
              <button className="btn-ghost shrink-0 !px-3 !py-2 text-[13px]" onClick={() => void send(retry)}>
                <RefreshCw size={14} /> Reintentar
              </button>
            )}
          </div>
        )}

        {exercises.length > 0 && (
          <ChatExercises
            list={exercises}
            date={date}
            busy={busy}
            onChange={setExercises}
            onSave={(text) => {
              logged(text)
              setExercises([])
            }}
          />
        )}

        {activities.length > 0 && (
          <ChatActivities
            list={activities}
            date={date}
            busy={busy}
            onChange={setActivities}
            onSave={(text) => {
              logged(text)
              setActivities([])
            }}
          />
        )}

        {draft.length > 0 && (
          <div className="space-y-2.5">
            <Totals draft={draft} />
            <ul className="space-y-2">
              {draft.map((d) => (
                <ItemCard key={d.key} item={d} onChange={(c) => patch(d.key, c)} onRemove={() => setDraft((l) => l.filter((x) => x.key !== d.key))} onLabel={() => askLabel(d)} />
              ))}
            </ul>
            <MealPicker
              value={meal}
              onChange={(v) => {
                memory.meal = v
                setMeal(v)
              }}
            />
            <button className="btn-primary w-full !py-3.5" disabled={searching || busy || draft.every((d) => d.grams <= 0)} onClick={save}>
              {searching ? (
                <>
                  <Loader2 size={18} className="animate-spin" /> Buscando datos…
                </>
              ) : (
                <>
                  <Check size={20} strokeWidth={3} /> Guardar {totalKcal} kcal en {mealLabel}
                </>
              )}
            </button>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="pt-2">
        <div className="mb-2 flex gap-2 overflow-x-auto">
          <button className="chip !py-1.5 !text-[12px]" onClick={() => ui.open('scan')}>
            <ScanBarcode size={14} /> Escanear
          </button>
          <button className="chip !py-1.5 !text-[12px]" onClick={() => audioRef.current?.click()} disabled={taking}>
            <AudioLines size={14} /> Adjuntar audio
          </button>
          {messages.length > 0 && (
            <button className="chip !py-1.5 !text-[12px]" onClick={reset} disabled={busy}>
              <RotateCcw size={14} /> Nuevo
            </button>
          )}
        </div>

        {(photo || voice) && (
          <div className="mb-2 flex flex-wrap items-center gap-3">
            {photo && (
              <div className="relative">
                <img src={photo} alt="Foto adjunta" className="h-20 w-20 rounded-2xl border border-white/10 object-cover" />
                <button aria-label="Quitar foto" className="absolute -right-2 -top-2 grid h-7 w-7 place-items-center rounded-full border border-white/15 bg-[#0B0F17]" onClick={() => setPhoto(null)}>
                  <X size={14} />
                </button>
              </div>
            )}
            {voice && (
              <div className="flex items-center gap-1 rounded-2xl border border-white/10 bg-white/[0.05] py-1.5 pl-2 pr-1">
                <VoicePlayer note={voice} />
                <button aria-label="Quitar audio" className="grid h-9 w-9 place-items-center text-white/50" onClick={() => setVoice(null)}>
                  <X size={15} />
                </button>
              </div>
            )}
          </div>
        )}

        {voice?.trimmed && <p className="mb-2 px-1 text-[12px] text-fire">El audio es largo: solo se envía el primer minuto.</p>}

        <div className={cn('flex items-end gap-1.5 rounded-[28px] border p-1.5 transition-colors', taking ? 'border-fire/40 bg-fire/10' : 'border-white/[0.1] bg-white/[0.045] focus-within:border-emerald/50')}>
          {taking ? (
            <>
              <button aria-label="Cancelar grabación" className={cn(round, 'text-white/60 active:text-fire')} onClick={cancelRecording} disabled={mic === 'preparing'}>
                <Trash2 size={19} />
              </button>
              <div className="flex h-11 min-w-0 flex-1 items-center gap-2.5" role="status">
                <motion.span className="h-2.5 w-2.5 shrink-0 rounded-full bg-red-500" animate={{ opacity: [1, 0.25, 1] }} transition={{ repeat: Infinity, duration: 1 }} />
                <span className="num shrink-0 text-[14px] font-bold">{mic === 'preparing' ? 'Preparando…' : clock(seconds)}</span>
                <span className="flex min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden" aria-hidden>
                  {levels.map((v, i) => (
                    <i key={i} className="w-[3px] shrink-0 rounded-full bg-white/70" style={{ height: 4 + v * 24 }} />
                  ))}
                </span>
              </div>
              <button aria-label="Enviar audio" className={cn(round, 'bg-emerald text-[#03130d]')} disabled={mic === 'preparing'} onClick={() => void stopAndSend()}>
                {mic === 'preparing' ? <Loader2 size={20} className="animate-spin" /> : <ArrowUp size={21} strokeWidth={3} />}
              </button>
            </>
          ) : (
            <>
              <button aria-label="Adjuntar foto de etiqueta o plato" className={cn(round, 'text-white/70')} onClick={() => photoRef.current?.click()}>
                <Camera size={21} />
              </button>
              <textarea
                ref={textRef}
                className="max-h-28 min-h-[44px] min-w-0 flex-1 resize-none bg-transparent py-2.5 leading-6 text-white outline-none placeholder:text-white/35"
                rows={Math.min(4, Math.max(1, Math.ceil(text.length / 28)))}
                maxLength={800}
                placeholder="Escribe o habla…"
                aria-label="Mensaje"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    submit()
                  }
                }}
                onPaste={(e) => {
                  const file = Array.from(e.clipboardData.files).find((f) => /^(image|audio)\//.test(f.type))
                  if (!file) return
                  e.preventDefault()
                  void attach(file)
                }}
                enterKeyHint="send"
              />
              {canSend ? (
                <button aria-label="Enviar" className={cn(round, 'bg-emerald text-[#03130d]')} disabled={busy} onClick={() => submit()}>
                  <ArrowUp size={21} strokeWidth={3} />
                </button>
              ) : (
                <button aria-label="Grabar audio" className={cn(round, 'text-white')} style={{ background: 'linear-gradient(135deg, #8B5CF6, #7C3AED)' }} disabled={busy || mic === 'starting'} onClick={() => void startVoice()}>
                  {mic === 'starting' ? <Loader2 size={20} className="animate-spin" /> : <Mic size={21} />}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export function ChatSheet() {
  const { sheet, close } = useUI()
  const open = sheet?.name === 'chat'
  return (
    <Sheet open={open} onClose={close} title="Chat con la IA" full>
      {open && sheet && <ChatBody meal={sheet.meal} date={sheet.date} record={sheet.record} />}
    </Sheet>
  )
}
