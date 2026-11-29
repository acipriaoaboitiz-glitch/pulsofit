import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Camera, Check, ChevronDown, Loader2, Minus, Plus, RefreshCw, RotateCcw, ScanBarcode, Sparkles, Trash2, X } from 'lucide-react'
import { Sheet } from '../components/Sheet'
import { MealPicker } from './ProductSheet'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { compressImage } from '../lib/ai'
import { SOURCE_INFO, findData, itemKey, mergeDraft, picked, sendChat } from '../lib/nutriChat'
import type { DraftItem, Source } from '../lib/nutriChat'
import { macrosFor } from '../lib/off'
import type { FoodLog, Meal } from '../lib/types'
import { MEALS, cn, haptic } from '../lib/utils'

interface Message {
  role: 'user' | 'ai'
  text: string
  image?: string
}

/** The conversation survives closing the sheet (to scan a code, for example) while the app stays open. */
const memory: { messages: Message[]; draft: DraftItem[]; since: number; meal: Meal | null; busy: boolean; sync?: () => void } = { messages: [], draft: [], since: 0, meal: null, busy: false }

const EXAMPLES = ['He comido 200 g de arroz cocido, pechuga a la plancha y un yogur Hacendado', 'Un café con leche y dos tostadas con aceite de oliva', '¿Qué puedo cenar para llegar a mi proteína?']

const LOG_SOURCE: Record<Source, FoodLog['source']> = { label: 'custom', user: 'custom', mine: 'custom', table: 'custom', off: 'search', ai: 'ai' }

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
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {item.searching ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-aqua">
                <Loader2 size={12} className="animate-spin" /> Buscando la etiqueta…
              </span>
            ) : (
              <Badge source={option.source} />
            )}
          </div>
        </div>
        <button aria-label={`Quitar ${item.name}`} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-white/35 active:text-fire" onClick={onRemove}>
          <Trash2 size={15} />
        </button>
      </div>

      <div className="mt-2.5 flex items-center gap-2">
        <button aria-label="Menos 10 gramos" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/[0.07] active:scale-90" onClick={() => setGrams(item.grams - 10)}>
          <Minus size={16} />
        </button>
        <label className="relative flex-1">
          <input
            className="input num !py-2 pr-8 text-center"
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
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] text-white/40">g</span>
        </label>
        <button aria-label="Más 10 gramos" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/[0.07] active:scale-90" onClick={() => setGrams(item.grams + 10)}>
          <Plus size={16} />
        </button>
      </div>

      <div className="num mt-2 flex items-baseline justify-between text-[12px] font-bold">
        <span className="text-[15px] text-fire">{m.kcal} kcal</span>
        <span className="flex gap-2.5">
          <span className="text-emerald">P {m.protein}</span>
          <span className="text-aqua">C {m.carbs}</span>
          <span className="text-violet-300">G {m.fat}</span>
        </span>
      </div>

      {!item.searching && (item.options.length > 1 || option.source === 'ai' || option.source === 'table') && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-white/[0.06] pt-2 text-[12px] font-bold">
          {item.options.length > 1 && (
            <button className="flex min-h-[32px] items-center gap-1 text-violet-300" aria-expanded={showOptions} onClick={() => setShowOptions((v) => !v)}>
              {option.source === 'ai' && item.options.some((o) => o.source === 'off' || o.source === 'mine') ? 'Hay fichas parecidas' : '¿No es este?'} <ChevronDown size={14} className={cn('transition', showOptions && 'rotate-180')} />
            </button>
          )}
          {(option.source === 'ai' || option.source === 'table') && (
            <button className="flex min-h-[32px] items-center gap-1 text-emerald" onClick={onLabel}>
              <Camera size={13} /> Foto de la etiqueta
            </button>
          )}
        </div>
      )}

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

function ChatBody({ meal: initialMeal, date }: { meal: Meal; date: string }) {
  const ui = useUI()
  const { state, targets, totals, addFood, saveFood } = useStore()
  const [messages, setMessages] = useState<Message[]>(memory.messages)
  const [draft, setDraft] = useState<DraftItem[]>(memory.draft)
  const [meal, setMeal] = useState<Meal>(memory.meal ?? initialMeal)
  const [text, setText] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [busy, setBusy] = useState(memory.busy)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState<{ list: Message[]; image?: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const endRef = useRef<HTMLDivElement>(null)

  // an answer can arrive after the sheet was closed and opened again: the view on screen picks it up
  useEffect(() => {
    memory.sync = () => {
      setMessages(memory.messages)
      setDraft(memory.draft)
      setBusy(memory.busy)
      if (memory.meal) setMeal(memory.meal)
    }
    return () => {
      memory.sync = undefined
    }
  }, [])

  useEffect(() => {
    memory.messages = messages
    memory.draft = draft
  }, [messages, draft])

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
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

  const send = async (list: Message[], image?: string) => {
    memory.busy = true
    setBusy(true)
    setError('')
    setRetry(null)
    const t = totals(date)
    const context = targets
      ? `consumido ${Math.round(t.consumed)} de ${targets.kcal + t.burned} kcal; proteína ${Math.round(t.protein)} de ${targets.protein} g; hidratos ${Math.round(t.carbs)} de ${targets.carbs} g; grasa ${Math.round(t.fat)} de ${targets.fat} g`
      : ''
    try {
      const answer = await sendChat({ messages: list.slice(memory.since).map((m) => ({ role: m.role, text: m.text })), draft: memory.draft, context, image })
      memory.draft = mergeDraft(memory.draft, answer.items, !!image)
      memory.messages = [...list, { role: 'ai', text: answer.reply || 'Hecho.' }]
      if (answer.meal) memory.meal = answer.meal
      haptic(12)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No he podido responder.')
      setRetry({ list, image })
    } finally {
      memory.busy = false
      memory.sync?.()
    }
  }

  const submit = (value = text) => {
    const clean = value.trim()
    if (busy || (!clean && !photo)) return
    const message: Message = { role: 'user', text: clean || 'Mira esta foto.', image: photo ?? undefined }
    const list = [...messages, message]
    memory.messages = list
    setMessages(list)
    setText('')
    setPhoto(null)
    void send(list, message.image)
  }

  const attach = async (file: File | undefined) => {
    if (!file) return
    try {
      // large enough to read the small print of a nutrition table
      setPhoto(await compressImage(file, 1600, 0.85))
      setError('')
    } catch {
      setError('No se pudo abrir esa imagen. Prueba con otra.')
    }
  }

  const askLabel = (item: DraftItem) => {
    setText(`Esta es la etiqueta de: ${item.name}${item.brand ? ` (${item.brand})` : ''}`)
    fileRef.current?.click()
  }

  const patch = (key: string, change: Partial<DraftItem>) => setDraft((list) => list.map((d) => (d.key === key ? { ...d, ...change } : d)))

  const total = draft.reduce(
    (a, d) => {
      const m = macrosFor(picked(d).per100, d.grams)
      return { kcal: a.kcal + m.kcal, protein: a.protein + m.protein }
    },
    { kcal: 0, protein: 0 },
  )
  const searching = draft.some((d) => d.searching)
  const mealLabel = MEALS.find((m) => m.id === meal)?.label ?? ''

  const save = () => {
    const ready = draft.filter((d) => d.grams > 0)
    if (!ready.length || searching) return
    haptic([14, 30, 14])
    const known = new Set(state.saved.map((s) => itemKey(s.name, s.brand ?? '')))
    for (const d of ready) {
      const o = picked(d)
      addFood({ date, meal, name: d.name, brand: d.brand || undefined, grams: d.grams, ...macrosFor(o.per100, d.grams), source: LOG_SOURCE[o.source], image: o.image })
      // values read from a label or typed by hand are remembered, so next time they are used directly
      if ((o.source === 'label' || o.source === 'user') && !known.has(itemKey(d.name, d.brand))) {
        saveFood({ name: d.name, brand: d.brand || undefined, kcal100: o.per100.kcal, protein100: o.per100.protein, carbs100: o.per100.carbs, fat100: o.per100.fat, servingG: d.grams })
      }
    }
    const done: Message = { role: 'ai', text: `Apuntado en ${mealLabel}: ${ready.length} ${ready.length === 1 ? 'alimento' : 'alimentos'}, ${Math.round(total.kcal)} kcal y ${Math.round(total.protein)} g de proteína.` }
    const list = [...messages, done]
    memory.since = list.length // what is already in the diary is not sent again
    memory.meal = null
    setMessages(list)
    setDraft([])
  }

  const reset = () => {
    memory.since = 0
    memory.meal = null
    setMessages([])
    setDraft([])
    setError('')
    setRetry(null)
    setText('')
    setPhoto(null)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-1 pb-3">
        {messages.length === 0 && (
          <div className="space-y-3">
            <div className="rounded-3xl border border-neon/25 bg-neon/10 p-4">
              <p className="flex items-center gap-2 text-[14px] font-extrabold">
                <Sparkles size={17} className="text-neon" /> Cuéntame qué has comido
              </p>
              <p className="mt-1.5 text-[13px] leading-snug text-white/65">
                Di la marca si la tiene y busco su etiqueta. Si no aparece, haz una foto a la tabla nutricional y copio los valores. Antes de guardar, revisa la lista.
              </p>
            </div>
            {EXAMPLES.map((e) => (
              <button key={e} className="card-raised block w-full p-3 text-left text-[13px] text-white/75 active:scale-[0.99]" onClick={() => submit(e)}>
                {e}
              </button>
            ))}
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
            <div className={cn('max-w-[85%] whitespace-pre-wrap rounded-3xl border px-4 py-2.5 text-[14px] leading-snug', m.role === 'user' ? 'rounded-br-lg border-emerald/30 bg-emerald/15' : 'rounded-bl-lg border-white/[0.08] bg-white/[0.05]')}>
              {m.image && <img src={m.image} alt="Foto enviada" className="mb-2 max-h-44 rounded-2xl object-cover" />}
              {m.text}
            </div>
          </div>
        ))}

        {busy && (
          <div className="flex items-center gap-2 text-[13px] font-bold text-violet-300" role="status">
            <Loader2 size={16} className="animate-spin" /> Pensando…
          </div>
        )}

        {error && (
          <div className="flex items-center gap-3 rounded-2xl border border-fire/25 bg-fire/10 p-3" role="alert">
            <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-white/75">{error}</p>
            {retry && (
              <button className="btn-ghost shrink-0 !px-3 !py-2 text-[13px]" onClick={() => void send(retry.list, retry.image)}>
                <RefreshCw size={14} /> Reintentar
              </button>
            )}
          </div>
        )}

        {draft.length > 0 && (
          <div className="space-y-2.5">
            <p className="label">Tu comida · revísala antes de guardar</p>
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
            <button className="btn-primary w-full" disabled={searching || busy || draft.every((d) => d.grams <= 0)} onClick={save}>
              {searching ? (
                <>
                  <Loader2 size={18} className="animate-spin" /> Buscando datos…
                </>
              ) : (
                <>
                  <Check size={20} strokeWidth={3} /> Guardar {Math.round(total.kcal)} kcal en {mealLabel}
                </>
              )}
            </button>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="border-t border-white/[0.07] pt-3">
        <div className="mb-2 flex gap-2 overflow-x-auto">
          <button className="chip" onClick={() => ui.open('scan')}>
            <ScanBarcode size={14} /> Escanear código
          </button>
          {messages.length > 0 && (
            <button className="chip" onClick={reset} disabled={busy}>
              <RotateCcw size={14} /> Empezar de nuevo
            </button>
          )}
        </div>
        {photo && (
          <div className="relative mb-2 inline-block">
            <img src={photo} alt="Foto adjunta" className="h-20 w-20 rounded-2xl object-cover" />
            <button aria-label="Quitar foto" className="absolute -right-2 -top-2 grid h-7 w-7 place-items-center rounded-full border border-white/15 bg-[#0B0F17]" onClick={() => setPhoto(null)}>
              <X size={14} />
            </button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              void attach(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <button aria-label="Adjuntar foto de etiqueta o plato" className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.05] active:scale-90" onClick={() => fileRef.current?.click()}>
            <Camera size={20} />
          </button>
          <textarea
            className="input max-h-28 min-h-[48px] flex-1 resize-none"
            rows={Math.min(4, Math.max(1, Math.ceil(text.length / 30)))}
            maxLength={800}
            placeholder="¿Qué has comido?"
            aria-label="Mensaje"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                submit()
              }
            }}
            enterKeyHint="send"
          />
          <button aria-label="Enviar" className="btn-violet !h-12 !w-12 shrink-0 !p-0" disabled={busy || (!text.trim() && !photo)} onClick={() => submit()}>
            <ArrowUp size={20} strokeWidth={3} />
          </button>
        </div>
      </div>
    </div>
  )
}

export function ChatSheet() {
  const { sheet, close } = useUI()
  const open = sheet?.name === 'chat'
  return (
    <Sheet open={open} onClose={close} title="Chat de nutrición" full>
      {open && sheet && <ChatBody meal={sheet.meal} date={sheet.date} />}
    </Sheet>
  )
}
