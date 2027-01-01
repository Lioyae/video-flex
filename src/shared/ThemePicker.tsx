import { useState } from 'react'

const themes = [
  { id: 'sky', name: '晴空蓝', color: '#176ae8', night: '#071931' },
  { id: 'mint', name: '薄荷青', color: '#008978', night: '#071f20' },
  { id: 'iris', name: '鸢尾紫', color: '#7651dc', night: '#19142c' },
  { id: 'coral', name: '珊瑚红', color: '#dc4545', night: '#211317' }
]
const key = 'videoflex.theme'
type Theme = (typeof themes)[number]

function apply(theme: Theme) {
  const root = document.documentElement
  root.dataset.theme = theme.id
  root.style.setProperty('--primary', theme.color)
  root.style.setProperty('--night', theme.night)
}

const saved = localStorage.getItem(key)
apply(themes.find((theme) => theme.id === saved) ?? themes[0])

export function ThemePicker({ tv = false }: { tv?: boolean }) {
  const [active, setActive] = useState(document.documentElement.dataset.theme)
  return (
    <div className="theme-picker" role="group" aria-label="界面主题">
      {themes.map((theme) => (
        <button
          type="button"
          key={theme.id}
          data-tv={tv ? '' : undefined}
          aria-pressed={theme.id === active}
          onClick={() => {
            apply(theme)
            setActive(theme.id)
            localStorage.setItem(key, theme.id)
          }}
        >
          <span style={{ background: theme.color }} />
          {theme.name}
        </button>
      ))}
    </div>
  )
}
