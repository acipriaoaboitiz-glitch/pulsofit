/** The passing of days: a screen left open overnight must move on, and each morning brings yesterday's summary. */
import { useEffect, useState } from 'react'
import { addDays, dateKey } from './utils'

/** From this hour on, the summary of the day before is ready. */
export const SUMMARY_HOUR = 8

/** The current time, refreshed every half minute and when the app comes back to the front. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = () => setNow(new Date())
    const timer = window.setInterval(tick, 30_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  return now
}

/** Day shown on a screen: follows today unless the user picked another one. */
export function useDay(): [string, (date: string) => void] {
  const today = dateKey(useNow())
  const [picked, setPicked] = useState<string | null>(null)
  return [picked ?? today, (date) => setPicked(date === dateKey() ? null : date)]
}

/** Yesterday once it is 8:00; null before that. */
export function summaryDay(now: Date): string | null {
  return now.getHours() >= SUMMARY_HOUR ? addDays(dateKey(now), -1) : null
}
