import { Mic } from 'lucide-react'
import { Orb } from './Orb'
import { useAiOn } from '../lib/ai'
import { useUI } from '../lib/ui'
import { cn, haptic } from '../lib/utils'

/** The main way to log food: tap to write in the chat, or the microphone to say it. */
export function ChatLauncher({ date, className }: { date: string; className?: string }) {
  const ui = useUI()
  const aiOn = useAiOn()
  if (!aiOn) return null
  const open = (record: boolean) => {
    haptic(10)
    ui.open('chat', { date, record })
  }
  return (
    <div className={className}>
      <div
        className={cn('flex items-center gap-2 rounded-[26px] border border-neon/35 p-2.5 pl-3 transition-colors hover:border-neon/60')}
        style={{ background: 'linear-gradient(120deg, rgba(139,92,246,0.3), rgba(6,182,212,0.12) 55%, rgba(11,15,23,0.94))', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.14), 0 18px 40px -22px rgba(139,92,246,0.8)' }}
      >
        <button className="flex min-w-0 flex-1 items-center gap-3 text-left active:scale-[0.99]" onClick={() => open(false)}>
          <Orb size={44} />
          <span className="min-w-0">
            <span className="block text-[15.5px] font-extrabold leading-tight">¿Qué has comido o hecho?</span>
            <span className="mt-0.5 block text-[12px] leading-snug text-white/55">Comida o deporte: escríbelo o dilo</span>
          </span>
        </button>
        <button aria-label="Contarlo hablando" className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-white active:scale-90" style={{ background: 'linear-gradient(135deg, #8B5CF6, #7C3AED)', boxShadow: '0 8px 22px -8px rgba(139,92,246,0.9)' }} onClick={() => open(true)}>
          <Mic size={21} />
        </button>
      </div>
    </div>
  )
}
