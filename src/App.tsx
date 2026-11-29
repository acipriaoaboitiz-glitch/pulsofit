import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { StoreProvider, useStore } from './lib/store'
import { AuthProvider, useAuth } from './lib/auth'
import { UIProvider, useUI } from './lib/ui'
import { Onboarding } from './screens/Onboarding'
import { Today } from './screens/Today'
import { Nutrition } from './screens/Nutrition'
import { Gym, StartSheet, SummarySheet } from './screens/Gym'
import { ActivityScreen } from './screens/ActivityScreen'
import { TabBar } from './components/TabBar'
import { SplashScreen } from './components/SplashScreen'
import { LoginScreen } from './screens/LoginScreen'
import { SideNav } from './components/SideNav'
import { MobileHeader } from './components/MobileHeader'
import { QuickMenu } from './features/QuickMenu'
import { ScannerSheet } from './features/ScannerSheet'
import { PhotoSheet } from './features/PhotoSheet'
import { ProductSheet } from './features/ProductSheet'
import { ChatSheet } from './features/ChatSheet'
import { DaySummary } from './features/DaySummary'
import { CustomSheet, SearchSheet } from './features/SearchSheet'
import { ProfileSheet } from './features/ProfileSheet'
import { ActiveWorkout } from './features/ActiveWorkout'
import { TreadmillSheet } from './features/TreadmillSheet'
import { AddExerciseSheet, MagicSheet, QuickActivitySheet, StepSyncer } from './features/GlobalSheets'

const TAB_ORDER = ['hoy', 'nutricion', 'gimnasio', 'actividad'] as const
const TAB_TONE = { hoy: '#06B6D4', nutricion: '#10B981', gimnasio: '#8B5CF6', actividad: '#F97316' } as const

function Shell({ ready }: { ready: boolean }) {
  const { state } = useStore()
  const { tab } = useUI()
  const scroller = useRef<HTMLElement>(null)
  const prev = useRef<number>(0)
  const idx = TAB_ORDER.indexOf(tab)
  // slide direction follows the position of the tab in the dock
  const dir = idx >= prev.current ? 1 : -1
  useEffect(() => {
    prev.current = idx
  }, [idx])

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 })
  }, [tab])

  if (!state.profile) {
    return (
      <div className="h-full w-full overflow-y-auto">
        <Onboarding />
      </div>
    )
  }

  return (
    <div className="page-bg h-full min-h-screen w-full">
      <div aria-hidden className="tab-halo" style={{ backgroundColor: TAB_TONE[tab] }} />
      <SideNav />
      <div className="h-full w-full lg:pl-64">
      <main ref={scroller} className="h-full overflow-y-auto overflow-x-hidden overscroll-contain pb-[calc(120px+var(--safe-bottom))] lg:pb-0">
        <MobileHeader />
        <div className="mx-auto w-full max-w-[1440px] lg:px-8 lg:py-8">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={tab}
            className={ready ? 'rise' : undefined}
            initial={{ opacity: 0, x: dir * 28 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: dir * -20 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            {tab === 'hoy' && <Today />}
            {tab === 'nutricion' && <Nutrition />}
            {tab === 'gimnasio' && <Gym />}
            {tab === 'actividad' && <ActivityScreen />}
          </motion.div>
        </AnimatePresence>
        </div>
      </main>
      </div>

      <TabBar />
      <QuickMenu />
      <ScannerSheet />
      <PhotoSheet />
      <SearchSheet />
      <ChatSheet />
      <DaySummary ready={ready} />
      <ProductSheet />
      <CustomSheet />
      <StartSheet />
      <AddExerciseSheet />
      <MagicSheet />
      <QuickActivitySheet />
      <TreadmillSheet />
      <StepSyncer />
      <ProfileSheet />
      <SummarySheet />
      <ActiveWorkout />
    </div>
  )
}

/** Private gate: with Supabase configured the app needs a signed-in session; without it, local mode opens directly. */
function Gate({ ready }: { ready: boolean }) {
  const auth = useAuth()
  if (!auth.cloud) return <Shell ready={ready} />
  if (auth.loading) return null // splash is still covering the screen
  if (!auth.session) return <LoginScreen />
  return <Shell ready={ready} />
}

export default function App() {
  // the splash plays on every open (web and installed PWA)
  const [introDone, setIntroDone] = useState(false)
  return (
    <StoreProvider>
      <AuthProvider>
        <UIProvider>
          <div aria-hidden className="aurora">
            <i className="a1" />
            <i className="a2" />
            <i className="a3" />
          </div>
          <Gate ready={introDone} />
          {!introDone && <SplashScreen onDone={() => setIntroDone(true)} />}
        </UIProvider>
      </AuthProvider>
    </StoreProvider>
  )
}
