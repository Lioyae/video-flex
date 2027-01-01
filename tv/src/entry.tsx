import { createRoot } from 'react-dom/client'
import { TvApp } from './main'
import { MobileApp } from './mobile/MobileApp'

const isPhone =
  navigator.userAgent.includes('VideoFlexPhone') ||
  new URLSearchParams(window.location.search).get('mode') === 'phone'

document.documentElement.dataset.device = isPhone ? 'phone' : 'tv'

createRoot(document.getElementById('root')!).render(isPhone ? <MobileApp /> : <TvApp />)
