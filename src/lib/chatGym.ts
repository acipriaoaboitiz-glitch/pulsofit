/** Gym told in the chat: what the AI needs to know, and how its answer becomes exercises the app understands. */
import { allExercises, exerciseById } from './exercises'
import { normalize } from './foodSearch'
import { lastSetsFor } from './workout'
import type { ChatExercise } from './nutriChat'
import type { Routine, WorkoutSession } from './types'

/** `fromLast` = no weight was said, so the one used last time was filled in */
export type PendingExercise = ChatExercise & { key: string; fromLast?: boolean }

export const gymCatalog = () => allExercises().map(({ id, name }) => ({ id, name }))

/** The user's routines, so «he hecho la rutina de hoy» is enough. */
export function gymPlan(routines: Routine[]): string {
  const list = routines.map((r) => `${r.name}: ${r.exercises.map((e) => `${e.exerciseId} x${e.sets}${e.bonus ? ' (extra)' : ''}`).join(', ') || 'libre'}`)
  return `${list.join(' | ')}. Hoy es ${new Date().toLocaleDateString('es-ES', { weekday: 'long' })}.`
}

export const findExercise = (name: string) => allExercises().find((e) => normalize(e.name) === normalize(name))

export function mergeExercises(previous: PendingExercise[], answer: ChatExercise[], sessions: WorkoutSession[]): PendingExercise[] {
  return answer.map((a, i) => {
    const exerciseId = a.exerciseId || findExercise(a.name)?.id || ''
    const old = previous.find((p) => (exerciseId ? p.exerciseId === exerciseId : p.name === a.name))
    const def = exerciseById(exerciseId)
    let sets = a.sets
    let fromLast = !!old?.fromLast && old.sets.map((s) => s.kg).join() === sets.map((s) => s.kg).join()
    const last = def && def.equipment !== 'Peso corporal' && sets.every((s) => s.kg === 0) ? lastSetsFor(sessions, exerciseId) : null
    if (last?.some((s) => s.kg > 0)) {
      sets = sets.map((s, n) => ({ reps: s.reps, kg: (last[n] ?? last[last.length - 1]!).kg }))
      fromLast = true
    }
    return { ...a, exerciseId, sets, fromLast, key: `${exerciseId || a.name}-${i}` }
  })
}
