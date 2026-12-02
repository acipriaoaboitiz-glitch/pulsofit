import { Check, Dumbbell, Trash2 } from 'lucide-react'
import { DayPills } from './ChatActivities'
import { DEFAULT_WEIGHT_KG, exerciseSetsKcal } from '../lib/calc'
import { findExercise } from '../lib/chatGym'
import type { PendingExercise } from '../lib/chatGym'
import { exerciseById, exerciseMet, GROUP_COLOR, groupOf } from '../lib/exercises'
import { normalize } from '../lib/foodSearch'
import { useStore } from '../lib/store'
import { doneExercises, loggedSession } from '../lib/workout'
import { addDays, fmt, haptic, todayKey } from '../lib/utils'

const kilos = (kg: number) => String(kg).replace('.', ',')

/** «3 × 10 · 60 kg», or set by set when they differ */
function setsText(sets: PendingExercise['sets']): string {
  const [first] = sets
  if (!first) return ''
  if (sets.every((s) => s.kg === first.kg && s.reps === first.reps)) return `${sets.length} × ${first.reps}${first.kg ? ` · ${kilos(first.kg)} kg` : ' repeticiones'}`
  return sets.map((s) => (s.kg ? `${s.reps} × ${kilos(s.kg)} kg` : `${s.reps} rep.`)).join(' · ')
}

/** Gym work told in the chat, to be checked before it goes into the Gimnasio history. */
export function ChatExercises({ list, date, busy, onChange, onSave }: { list: PendingExercise[]; date: string; busy: boolean; onChange: (list: PendingExercise[]) => void; onSave: (done: string) => void }) {
  const { state, addSession, addCustomExercise, setActive } = useStore()
  const weight = state.profile?.weightKg ?? DEFAULT_WEIGHT_KG
  const today = todayKey()
  const dayOf = (a: PendingExercise) => (date === today && a.yesterday ? addDays(today, -1) : date)
  const kcalOf = (a: PendingExercise) => exerciseSetsKcal(exerciseMet(a.exerciseId), weight, a.sets.map((s) => ({ ...s, done: true })))
  const total = list.reduce((sum, a) => sum + kcalOf(a), 0)
  const toRunning = !!state.active && list.some((a) => dayOf(a) === today)

  const save = () => {
    haptic([14, 30, 14])
    // exercises the app does not have yet are created now, once each
    const created = new Map<string, string>()
    const idOf = (a: PendingExercise) => {
      if (exerciseById(a.exerciseId)) return a.exerciseId
      const name = normalize(a.name)
      const id = created.get(name) ?? findExercise(a.name)?.id ?? addCustomExercise(a.name, a.muscle).id
      created.set(name, id)
      return id
    }
    let running = false
    for (const day of new Set(list.map(dayOf))) {
      const done = doneExercises(state.sessions, list.filter((a) => dayOf(a) === day).map((a) => ({ exerciseId: idOf(a), sets: a.sets })))
      if (state.active && day === today) {
        setActive({ ...state.active, exercises: [...state.active.exercises, ...done] })
        running = true
      } else addSession(loggedSession(done, weight, day, 'Entreno del chat'))
    }
    const sets = list.reduce((n, a) => n + a.sets.length, 0)
    const what = `${list.length} ${list.length === 1 ? 'ejercicio' : 'ejercicios'}, ${sets} ${sets === 1 ? 'serie' : 'series'}, ${fmt(total)} kcal quemadas`
    const when = list.every((a) => dayOf(a) === addDays(today, -1)) ? ' (ayer)' : ''
    onSave(running ? `✅ Añadido a tu entreno en marcha: ${what}. Termínalo en Gimnasio para guardarlo.` : `✅ Apuntado en Gimnasio: ${what}${when}.`)
  }

  return (
    <div className="space-y-2.5">
      <p className="label !text-violet-300">Tu gimnasio · revísalo</p>
      <ul className="card-raised divide-y divide-line px-3">
        {list.map((a) => {
          const color = GROUP_COLOR[groupOf(exerciseById(a.exerciseId)?.muscle ?? a.muscle)]
          const name = exerciseById(a.exerciseId)?.name ?? a.name
          return (
            <li key={a.key} className="flex items-center gap-2.5 py-2.5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl" style={{ background: `${color}22`, color }}>
                <Dumbbell size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-bold leading-tight">{name}</span>
                <span className="num mt-0.5 block text-[12px] leading-snug text-white/60">{setsText(a.sets)}</span>
                {a.sets.every((s) => !s.kg) && exerciseById(a.exerciseId)?.equipment !== 'Peso corporal' && <span className="mt-0.5 block text-[11px] text-fire">Sin peso: dime los kilos</span>}
                {a.fromLast && <span className="mt-0.5 block text-[11px] text-aqua">Peso de la última vez</span>}
                {!exerciseById(a.exerciseId) && <span className="mt-0.5 block text-[11px] text-fire">Nuevo: se añadirá a tus ejercicios</span>}
              </span>
              <span className="num shrink-0 text-right">
                <span className="block text-[15px] font-bold leading-none text-fire">{fmt(kcalOf(a))}</span>
                <span className="text-[10px] text-white/35">kcal</span>
              </span>
              <button aria-label={`Quitar ${name}`} className="-mr-1.5 grid h-11 w-9 shrink-0 place-items-center rounded-xl text-white/35 active:text-fire" onClick={() => onChange(list.filter((x) => x.key !== a.key))}>
                <Trash2 size={15} />
              </button>
            </li>
          )
        })}
      </ul>
      {date === today && <DayPills yesterday={list.every((a) => a.yesterday)} onChange={(yesterday) => onChange(list.map((a) => ({ ...a, yesterday })))} />}
      <button className="btn-primary w-full !py-3.5" disabled={busy} onClick={save}>
        <Check size={20} strokeWidth={3} /> Apuntar gimnasio · {fmt(total)} kcal
      </button>
      <p className="px-1 text-[11.5px] leading-snug text-white/45">
        {toRunning ? 'Se añadirá al entreno que tienes en marcha. ' : ''}Para cambiar algo, dímelo: «el press eran 70 kilos».
      </p>
    </div>
  )
}
