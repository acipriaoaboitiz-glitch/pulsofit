import { Check, Trash2 } from 'lucide-react'
import { Stepper } from '../components/bits'
import { CARDIO_ICONS } from './ActivityPanel'
import { useTreadmillMemory } from './TreadmillSheet'
import { cardioById, cardioKcal, DEFAULT_WEIGHT_KG, treadmillKcal } from '../lib/calc'
import { useStore } from '../lib/store'
import type { ChatActivity } from '../lib/nutriChat'
import { addDays, cn, fmt, haptic, todayKey } from '../lib/utils'

export type PendingActivity = ChatActivity & { key: string }

export function DayPills({ yesterday, onChange }: { yesterday: boolean; onChange: (yesterday: boolean) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {[false, true].map((v) => (
        <button
          key={String(v)}
          aria-pressed={yesterday === v}
          className={cn('min-h-[40px] rounded-xl border text-[12.5px] font-bold active:scale-95', yesterday === v ? 'border-fire/60 bg-fire/15 text-fire' : 'border-white/[0.08] bg-white/[0.03] text-white/55')}
          onClick={() => onChange(v)}
        >
          {v ? 'Ayer' : 'Hoy'}
        </button>
      ))}
    </div>
  )
}

/** Sport told in the chat, to be checked before it goes into the diary. */
export function ChatActivities({ list, date, busy, onChange, onSave }: { list: PendingActivity[]; date: string; busy: boolean; onChange: (list: PendingActivity[]) => void; onSave: (done: string) => void }) {
  const { state, addCardio } = useStore()
  const weight = state.profile?.weightKg ?? DEFAULT_WEIGHT_KG
  const today = todayKey()
  // «ayer» only makes sense while the app is on today; on another day it is saved on the day being viewed
  const dayOf = (a: PendingActivity) => (date === today && a.yesterday ? addDays(today, -1) : date)
  // speed and incline not said: the ones of the last treadmill session
  const mem = useTreadmillMemory()
  const belt = (a: PendingActivity) => ({ speedKmh: a.speedKmh ?? mem.speed, inclinePct: a.inclinePct ?? mem.incline })
  const kcalOf = (a: PendingActivity) => (a.cardio === 'treadmill' ? treadmillKcal(belt(a).speedKmh, belt(a).inclinePct, weight, a.minutes) : cardioKcal(a.cardio, weight, a.minutes))
  const total = list.reduce((sum, a) => sum + kcalOf(a), 0)
  const patch = (key: string, change: Partial<PendingActivity>) => onChange(list.map((a) => (a.key === key ? { ...a, ...change } : a)))

  const save = () => {
    haptic([14, 30, 14])
    const lines = list.map((a) => {
      const day = dayOf(a)
      addCardio({ date: day, cardio: a.cardio, minutes: a.minutes, kcal: kcalOf(a), ...(a.cardio === 'treadmill' ? belt(a) : {}) })
      const when = day === today ? '' : day === addDays(today, -1) ? ' (ayer)' : ' (en el día que estás viendo)'
      return `${cardioById(a.cardio).name}, ${a.minutes} min${when}`
    })
    onSave(`✅ Apuntado: ${lines.join(' y ')}. ${fmt(total)} kcal quemadas.`)
  }

  return (
    <div className="space-y-2.5">
      <p className="label !text-fire">Tu deporte · revísalo</p>
      <ul className="space-y-2">
        {list.map((a) => {
          const Icon = CARDIO_ICONS[a.cardio]
          const name = cardioById(a.cardio).name
          return (
            <li key={a.key} className="card-raised p-3">
              <div className="flex items-center gap-2.5">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-fire/15 text-fire">
                  <Icon size={21} />
                </span>
                <span className="min-w-0 flex-1 text-[14px] font-bold leading-tight">
                  {name}
                  {a.cardio === 'treadmill' && (
                    <span className="num mt-0.5 block text-[12px] font-semibold text-white/55">
                      {belt(a).inclinePct} % · {String(belt(a).speedKmh).replace('.', ',')} km/h
                    </span>
                  )}
                </span>
                <span className="num shrink-0 text-right">
                  <span className="block text-[20px] font-bold leading-none text-fire">{fmt(kcalOf(a))}</span>
                  <span className="text-[10px] text-white/35">kcal</span>
                </span>
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-2">
                <Stepper value={a.minutes} onChange={(minutes) => patch(a.key, { minutes })} step={5} min={5} max={600} unit="min" />
                <button aria-label={`Quitar ${name}`} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white/35 active:text-fire" onClick={() => onChange(list.filter((x) => x.key !== a.key))}>
                  <Trash2 size={16} />
                </button>
              </div>

              {date === today && (
                <div className="mt-2">
                  <DayPills yesterday={a.yesterday} onChange={(yesterday) => patch(a.key, { yesterday })} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <button className="btn-primary w-full !py-3.5" disabled={busy} onClick={save}>
        <Check size={20} strokeWidth={3} /> Apuntar {fmt(total)} kcal quemadas
      </button>
      <p className="px-1 text-[11.5px] leading-snug text-white/45">Es un cálculo aproximado según tu peso y el tiempo.</p>
    </div>
  )
}
