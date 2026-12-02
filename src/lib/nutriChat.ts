/**
 * Nutrition chat, client side: talks to `/api/chat` and then replaces the AI's estimates with real data whenever
 * it finds it (the user's own foods, a label, Open Food Facts or the built-in table). Every value keeps its source,
 * so an estimate is never shown as if it were exact.
 */
import { supabase } from './supabase'
import { matchScore, normalize, searchGeneric, searchLibrary, searchStaples } from './foodSearch'
import { savedToProduct, searchFoods } from './off'
import { detectStore } from './supermarket'
import { AiLimitError, AiUnavailableError } from './ai'
import type { CardioKind, FoodProduct, Muscle, Per100, SavedFood } from './types'

/** Sport told in the chat and not saved yet. The calories are worked out by the app, not by the AI. */
export interface ChatActivity {
  cardio: CardioKind
  minutes: number
  yesterday: boolean
  /** treadmill only, when the user says them */
  speedKmh?: number
  inclinePct?: number
}

/** Gym exercise told in the chat and not saved yet. */
export interface ChatExercise {
  /** "" when the app does not have this exercise yet */
  exerciseId: string
  name: string
  muscle: Muscle
  sets: { kg: number; reps: number }[]
  yesterday: boolean
}

/** what the AI needs to know about the gym part of the app */
export interface GymInput {
  exercises: ChatExercise[]
  catalog: { id: string; name: string }[]
  plan: string
}

export interface ChatAiItem {
  name: string
  brand: string
  query: string
  grams: number
  kcal100: number
  protein100: number
  carbs100: number
  fat100: number
  exact: '' | 'label' | 'user'
}

export interface ChatAnswer {
  reply: string
  /** transcript of the voice note, "" without audio */
  heard: string
  meal: '' | 'desayuno' | 'comida' | 'cena' | 'snack'
  items: ChatAiItem[]
  activities: ChatActivity[]
  exercises: ChatExercise[]
}

export type Source = 'label' | 'user' | 'mine' | 'off' | 'table' | 'ai'

export const SOURCE_INFO: Record<Source, { label: string; color: string }> = {
  label: { label: 'Leído de tu etiqueta', color: '#10B981' },
  user: { label: 'Tus datos', color: '#10B981' },
  mine: { label: 'Mis alimentos', color: '#10B981' },
  off: { label: 'Etiqueta · Open Food Facts', color: '#06B6D4' },
  table: { label: 'Tabla orientativa', color: '#A78BFA' },
  ai: { label: 'Estimación IA', color: '#F97316' },
}

/** One possible set of values for a food; the user can switch between them. */
export interface Option {
  source: Source
  name: string
  brand?: string
  image?: string
  per100: Per100
}

export interface DraftItem {
  key: string
  name: string
  brand: string
  query: string
  grams: number
  options: Option[]
  pick: number
  /** still looking for label data */
  searching: boolean
  /** the user chose an option by hand: a late search result must not override it */
  touched?: boolean
  /** the public label database did not answer */
  offline?: boolean
}

export const picked = (d: DraftItem): Option => d.options[d.pick] ?? d.options[0]!

export const itemKey = (name: string, brand: string) => `${normalize(name)}|${normalize(brand)}`

export async function sendChat(input: {
  messages: { role: 'user' | 'ai'; text: string }[]
  draft: DraftItem[]
  activities: ChatActivity[]
  gym: GymInput
  context: string
  image?: string
  /** WAV data URL */
  audio?: string
}): Promise<ChatAnswer> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const token = (await supabase?.auth.getSession())?.data.session?.access_token
  if (token) headers.Authorization = `Bearer ${token}`

  const [meta, base64] = input.image?.split(',') ?? []
  const draft = input.draft.map((d) => {
    const o = picked(d)
    return {
      name: d.name,
      brand: d.brand,
      query: d.query,
      grams: d.grams,
      kcal100: o.per100.kcal,
      protein100: o.per100.protein,
      carbs100: o.per100.carbs,
      fat100: o.per100.fat,
      exact: o.source === 'label' || o.source === 'user' ? o.source : '',
    }
  })

  let res: Response
  try {
    res = await fetch('/api/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({ messages: input.messages, draft, activities: input.activities, ...input.gym, context: input.context, image: base64, mimeType: meta ? /data:(.*?);/.exec(meta)?.[1] : undefined, audio: input.audio?.split(',')[1] }),
    })
  } catch {
    throw new Error('Sin conexión. Revisa internet e inténtalo de nuevo.')
  }
  if (res.status === 429) throw new AiLimitError('Has llegado al límite de mensajes de hoy.')
  const isJson = (res.headers.get('content-type') ?? '').includes('json')
  if (res.status === 404 || res.status === 405 || (res.ok && !isJson)) throw new AiUnavailableError()
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
    if (j.code === 'ai_off') throw new AiUnavailableError()
    throw new Error(j.error ?? 'No he podido responder. Inténtalo de nuevo.')
  }
  const data = (await res.json()) as Partial<ChatAnswer>
  return { reply: data.reply ?? '', heard: data.heard ?? '', meal: data.meal ?? '', items: Array.isArray(data.items) ? data.items : [], activities: Array.isArray(data.activities) ? data.activities : [], exercises: Array.isArray(data.exercises) ? data.exercises : [] }
}

// ------------------------------------------------------------------ from the AI's list to the draft

const per100Of = (i: ChatAiItem): Per100 => ({ kcal: i.kcal100, protein: i.protein100, carbs: i.carbs100, fat: i.fat100 })
const samePer100 = (a: Per100, b: Per100) => a.kcal === b.kcal && a.protein === b.protein && a.carbs === b.carbs && a.fat === b.fat

/** Merges the AI's new list with what was on screen, keeping the data already found for unchanged foods. */
export function mergeDraft(previous: DraftItem[], items: ChatAiItem[], withPhoto: boolean): DraftItem[] {
  const used = new Set<string>()
  return items.map((i, n) => {
    const key = itemKey(i.name, i.brand)
    const old = previous.find((p) => p.key === key && !used.has(p.key))
    if (old) used.add(key)
    const fresh: DraftItem = { key, name: i.name, brand: i.brand, query: i.query, grams: i.grams, options: [], pick: 0, searching: false }
    const newLabel = i.exact === 'label' && withPhoto
    const newUser = i.exact === 'user' && !(old && samePer100(picked(old).per100, per100Of(i)))
    // a label photo may name the product better than the user did: it replaces the entry in the same position
    if (newLabel || newUser) {
      return { ...fresh, options: [{ source: i.exact as Source, name: i.name, brand: i.brand || undefined, per100: per100Of(i) }], touched: true }
    }
    if (old) return { ...old, grams: i.grams }
    const estimate: Option = { source: 'ai', name: i.name, brand: i.brand || undefined, per100: per100Of(i) }
    return { ...fresh, key: previous.some((p) => p.key === key) ? `${key}#${n}` : key, options: [estimate], searching: true }
  })
}

const asOption = (p: FoodProduct, source: Source): Option => ({ source, name: p.name, brand: p.brand, image: p.image, per100: p.per100 })

/** values that cannot be right (typos in the public database) */
const plausible = (p: Per100) => p.kcal > 0 && p.kcal <= 910 && p.protein + p.carbs + p.fat <= 105

/** true when `found` is close enough to the estimate to be the same food (e.g. rejects raw rice for cooked rice) */
const close = (found: Per100, estimate: Per100, slack: number) =>
  estimate.kcal < 25 ? found.kcal < 60 : found.kcal >= estimate.kcal / slack && found.kcal <= estimate.kcal * slack

function brandMatches(p: FoodProduct, brand: string): boolean {
  const b = normalize(brand)
  const hay = normalize(`${p.brand ?? ''} ${p.name}`)
  if (` ${hay} `.includes(` ${b} `)) return true
  // «ColaCao» and «Cola Cao» are the same brand
  if (b.length >= 5 && hay.replace(/ /g, '').includes(b.replace(/ /g, ''))) return true
  const store = detectStore(brand, brand)
  return !!store && p.store === store
}

/** the search words without the brand, which is checked separately */
const withoutBrand = (query: string, brand: string) => {
  const q = normalize(query)
  return (brand ? ` ${q} `.replace(` ${normalize(brand)} `, ' ').trim() : q) || q
}

/** words that turn a product into a different one: both names must agree on them */
const FLAGS = ['proteina', 'light', 'zero', '0', 'desnatad', 'semidesnatad', 'enter', 'integral', 'sin', 'azucar', 'edulcorad', 'lactosa', 'gluten', 'vegan', 'soja', 'avena', 'almendra', 'griego', 'cremoso', 'bebible', 'fresa', 'vainilla', 'chocolate', 'limon', 'coco', 'platano', 'natural']
const FILLER = new Set(['de', 'del', 'con', 'y', 'en', 'el', 'la', 'los', 'las', 'al', 'a', 'sabor', 'original', 'clasico', 'clasica', 'estilo', 'tipo'])

const words = (s: string) => normalize(s.replace(/0\s*%/g, ' 0 ')).split(' ').filter((w) => w && !FILLER.has(w))
const flagOf = (w: string) => (w === '0' ? '0' : FLAGS.find((f) => f !== '0' && w.startsWith(f)))
const flags = (list: string[]) => [...new Set(list.flatMap((w) => flagOf(w) ?? []))].sort().join()

/** Is `p` this very product, and not a sibling («natural» vs «+proteínas», «con azúcar» vs «sin»)? */
function sameProduct(item: DraftItem, p: FoodProduct): boolean {
  const brand = new Set(words(`${item.brand} ${p.brand ?? ''}`))
  const wanted = words(`${item.name} ${item.query}`).filter((w) => !brand.has(w))
  const found = words(p.name).filter((w) => !brand.has(w))
  if (flags(wanted) !== flags(found)) return false
  const extra = found.filter((w) => !flagOf(w) && !/^\d+/.test(w) && !wanted.some((x) => x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5))))
  return extra.length <= 1
}

const byScore = (query: string, list: FoodProduct[]) =>
  list
    .map((p) => ({ p, s: matchScore(query, p.name, [`${p.name} ${p.brand ?? ''}`]) }))
    .filter((x) => x.s > 0 && plausible(x.p.per100))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.p)

const SEARCH_MS = 12_000

/**
 * Looks for better data than the estimate. Returns the options in order of preference and which one to use.
 * Branded food: the user's foods, then Open Food Facts. Plain food: the user's foods, then the table on exact name.
 */
export async function findData(item: DraftItem, saved: SavedFood[]): Promise<{ options: Option[]; pick: number; offline: boolean }> {
  const estimate = item.options[0]!
  const query = withoutBrand(item.query || item.name, item.brand)
  const good: Option[] = []
  const sibling: Option[] = [] // same brand, not certainly the same product
  const other: Option[] = []
  let offline = false

  const mine = byScore(query, saved.map(savedToProduct)).filter((p) => !item.brand || brandMatches(p, item.brand))
  for (const p of mine.slice(0, 2)) (close(p.per100, estimate.per100, 2) ? good : other).push(asOption(p, 'mine'))

  if (item.brand) {
    let found = [...searchLibrary(query, null, 40), ...searchStaples(query, null)]
    if (!byScore(query, found).some((p) => !p.id.startsWith('staple-') && brandMatches(p, item.brand))) {
      const ctl = new AbortController()
      const timer = window.setTimeout(() => ctl.abort(), SEARCH_MS)
      try {
        const text = normalize(query) === normalize(item.brand) ? item.brand : `${query} ${item.brand}`
        let online = await searchFoods(text, ctl.signal)
        // nothing with those words: list what the brand has, so the user can still pick theirs
        if (!online.length && text !== item.brand) {
          online = await searchFoods(item.brand, ctl.signal)
          other.push(...online.filter((p) => brandMatches(p, item.brand) && plausible(p.per100) && close(p.per100, estimate.per100, 1.5)).slice(0, 3).map((p) => asOption(p, 'off')))
        }
        found = [...online, ...found]
      } catch {
        offline = true // Open Food Facts down or slow: keep the estimate and say so
      } finally {
        window.clearTimeout(timer)
      }
    }
    const seen = new Set<string>()
    for (const p of byScore(query, found)) {
      const id = `${normalize(p.name)}|${Math.round(p.per100.kcal)}`
      if (seen.has(id)) continue
      seen.add(id)
      // the built-in supermarket values are approximate: never shown as label data
      const source: Source = p.id.startsWith('staple-') ? 'table' : 'off'
      if (source === 'off' && brandMatches(p, item.brand) && sameProduct(item, p) && close(p.per100, estimate.per100, 2)) good.push(asOption(p, source))
      else if (brandMatches(p, item.brand)) sibling.push(asOption(p, source))
      else other.push(asOption(p, source))
    }
  } else {
    for (const p of searchGeneric(item.name, 3)) {
      const option = asOption({ ...p, brand: undefined }, 'table')
      const exactName = matchScore(item.name, p.name) === 100
      if (exactName && close(p.per100, estimate.per100, 1.35)) good.push(option)
      else other.push(option)
    }
  }

  const options = [...good.slice(0, 3), estimate, ...[...sibling, ...other].slice(0, 4)]
  return { options, pick: good.length ? 0 : options.indexOf(estimate), offline: offline && !good.length }
}
