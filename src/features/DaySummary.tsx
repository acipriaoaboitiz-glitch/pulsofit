import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { Dumbbell, Droplets, Footprints, Scale, Sunrise, TrendingUp } from 'lucide-react'
import { Sheet } from '../components/Sheet'
import { MacroBar } from '../components/bits'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { summaryDay, useNow } from '../lib/day'
import { cardioById } from '../lib/calc'
import { WEEK_PLAN } from '../lib/exercises'
import type { AppState } from '../lib/types'
import { fmt, fmtClock, keyToDate } from '../lib/utils'
import { STEP_GOAL } from './ActivityPanel'

const SEEN = 'apex.summarySeen'

const wasSeen = (date: string) => {
  try {
    return localStorage.getItem(SEEN) === date
  } catch {
    return true // without storage it would reappear on every open
  }
}

/** Was anything written down that day? An empty day has no summary. */
export function dayHasData(state: AppState, date: string): boolean {
  return (
    state.food.some((x) => x.date === date) ||
    state.water.some((x) => x.date === date) ||
    state.steps.some((x) => x.date === date && x.steps > 0) ||
    state.cardio.some((x) => x.date === date) ||
    state.sessions.some((x) => x.date === date) ||
    state.weights.some((x) => x.date === date)
  )
}

function Row({ icon, color, title, value, note }: { icon: ReactNode; color: string; title: string; value: string; note?: string }) {
  return (
    <li className="card-raised flex items-center gap-3 p-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl" style={{ background: `${color}22`, color }}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold leading-tight">{title}</span>
        {note && <span className="mt-0.5 block text-[12px] leading-snug text-white/50">{note}</span>}
      </span>
      <span className="num shrink-0 text-right text-[15px] font-bold">{value}</span>
    </li>
  )
}

function SummaryBody({ date }: { date: string }) {
  const { state, targets, totals, waterTarget } = useStore()
  const { close } = useUI()
  const now = useNow()
  if (!targets) return null

  const t = totals(date)
  const water = waterTarget(date)
  const budget = targets.kcal + t.burned
  const diff = t.consumed - budget
  const ate = state.food.some((f) => f.date === date)
  const sessions = state.sessions.filter((s) => s.date === date)
  const cardios = state.cardio.filter((c) => c.date === date)
  const weight = state.weights.find((w) => w.date === date)

  const verdict = !ate ? 'No apuntaste ninguna comida' : Math.abs(diff) <= 150 ? 'Clavaste tu objetivo' : diff < 0 ? `Te quedaste ${fmt(-diff)} kcal por debajo` : `Te pasaste ${fmt(diff)} kcal`
  const tone = !ate ? '#94A3B8' : Math.abs(diff) <= 150 ? '#10B981' : diff < 0 ? '#06B6D4' : '#F97316'

  // what to do today, from what was missing
  const tips: string[] = []
  const plan = WEEK_PLAN.find((d) => d.day === now.getDay())
  if (plan) tips.push(`Hoy toca ${plan.focus.toLowerCase()}.`)
  if (ate && targets.protein - t.protein > 20) tips.push(`Te faltaron ${fmt(targets.protein - t.protein)} g de proteína: súmala desde el desayuno.`)
  if (t.waterMl < water * 0.8) tips.push('Empieza el día con un vaso de agua y ten la botella a mano.')
  if (ate && diff < -500) tips.push('Si comiste más de lo que apuntaste, añádelo en Nutrición para que las cuentas salgan.')
  if (ate && diff > 300) tips.push('No hace falta compensar saltándote comidas: vuelve hoy a tu objetivo.')

  return (
    <div className="space-y-3 pb-1">
      <p className="label -mt-1">{keyToDate(date).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}</p>

      <div className="card p-4">
        <div className="flex items-end justify-between gap-3">
          <div className="num text-[40px] font-bold leading-none">
            {fmt(t.consumed)}
            <span className="ml-1 text-[13px] text-white/40">kcal</span>
          </div>
          <div className="num text-right text-[12px] leading-snug text-white/45">
            objetivo {fmt(targets.kcal)}
            {t.burned > 0 && <span className="block text-fire">+{fmt(t.burned)} quemadas</span>}
          </div>
        </div>
        <p className="mt-2 text-[15px] font-extrabold" style={{ color: tone }}>
          {verdict}
        </p>
        {ate && (
          <div className="mt-3.5 space-y-3">
            <MacroBar label="Proteína" value={t.protein} target={targets.protein} color="#10B981" />
            <MacroBar label="Carbohidratos" value={t.carbs} target={targets.carbs} color="#06B6D4" />
            <MacroBar label="Grasas" value={t.fat} target={targets.fat} color="#8B5CF6" />
          </div>
        )}
      </div>

      <ul className="space-y-2">
        <Row icon={<Droplets size={19} />} color="#06B6D4" title="Agua" value={`${fmt(t.waterMl)} ml`} note={t.waterMl >= water ? 'Objetivo cumplido' : `Faltaron ${fmt(water - t.waterMl)} ml`} />
        <Row icon={<Footprints size={19} />} color="#F97316" title="Pasos" value={fmt(t.steps)} note={t.steps >= STEP_GOAL ? 'Objetivo cumplido' : t.steps > 0 ? `De ${fmt(STEP_GOAL)}` : 'No apuntaste pasos'} />
        {sessions.map((s) => (
          <Row key={s.id} icon={<Dumbbell size={19} />} color="#8B5CF6" title={s.routineName} value={`${fmt(s.kcal)} kcal`} note={`${fmtClock(s.durationSec)} · ${fmt(s.volume)} kg${s.prCount ? ` · ${s.prCount} ${s.prCount === 1 ? 'récord' : 'récords'}` : ''}`} />
        ))}
        {cardios.map((c) => (
          <Row key={c.id} icon={<TrendingUp size={19} />} color="#F97316" title={cardioById(c.cardio).name} value={`${fmt(c.kcal)} kcal`} note={`${c.minutes} min`} />
        ))}
        {weight && <Row icon={<Scale size={19} />} color="#10B981" title="Peso" value={`${weight.kg} kg`} />}
      </ul>

      {tips.length > 0 && (
        <div className="rounded-[22px] border border-emerald/25 bg-emerald/[0.08] p-4">
          <p className="label !text-emerald">Para hoy</p>
          <ul className="mt-2 space-y-1.5 text-[13.5px] leading-snug text-white/80">
            {tips.slice(0, 3).map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </div>
      )}

      <button className="btn-primary w-full !py-3.5" onClick={close}>
        Entendido
      </button>
    </div>
  )
}

/** Opens yesterday's summary by itself, once, the first time the app is in use from 8:00. */
export function DaySummary({ ready }: { ready: boolean }) {
  const { state } = useStore()
  const ui = useUI()
  const now = useNow()
  const day = summaryDay(now)
  const open = ui.sheet?.name === 'daily'
  const date = ui.sheet?.date

  // it never interrupts: only when nothing else is open and no workout is running
  const due = ready && !ui.sheet && !ui.summary && !state.active && day !== null && !wasSeen(day) && dayHasData(state, day)

  useEffect(() => {
    if (!due || !day) return
    const timer = window.setTimeout(() => {
      if (/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '')) return
      ui.open('daily', { date: day })
    }, 700)
    return () => window.clearTimeout(timer)
  }, [due, day, now])

  useEffect(() => {
    if (!open || !date) return
    try {
      localStorage.setItem(SEEN, date)
    } catch {
      /* no storage */
    }
  }, [open, date])

  return (
    <Sheet open={open} onClose={ui.close} title="Resumen de ayer">
      {open && date && <SummaryBody date={date} />}
    </Sheet>
  )
}

/** Header button to read it again during the day. */
export function SummaryButton() {
  const { state } = useStore()
  const ui = useUI()
  const day = summaryDay(useNow())
  if (!day || !dayHasData(state, day)) return null
  return (
    <button className="chip shrink-0 !border-fire/30 !bg-fire/10 !text-[12.5px] !text-white" aria-label="Ver el resumen de ayer" onClick={() => ui.open('daily', { date: day })}>
      <Sunrise size={15} className="text-fire" /> Resumen
    </button>
  )
}
