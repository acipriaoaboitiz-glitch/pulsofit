import { Sparkles } from 'lucide-react'

/** The face of the nutrition assistant. */
export function Orb({ size = 28 }: { size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-full text-white" style={{ width: size, height: size, background: 'conic-gradient(from 200deg, #8B5CF6, #06B6D4, #10B981, #8B5CF6)', boxShadow: '0 0 18px -4px rgba(139,92,246,0.9)' }}>
      <Sparkles size={Math.round(size * 0.5)} strokeWidth={2.4} />
    </span>
  )
}
