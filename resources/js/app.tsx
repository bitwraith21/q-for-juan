import { createInertiaApp } from '@inertiajs/react'
import { createRoot } from 'react-dom/client'
import type { ComponentType } from 'react'
import '../css/queue.css'

const pages = import.meta.glob<{ default: ComponentType }>('./pages/*.tsx')

void createInertiaApp({
  title: title => title ? title + ' · Q for Juan' : 'Q for Juan',
  resolve: async name => (await pages['./pages/' + name + '.tsx']()).default,
  setup({ el, App, props }) {
    createRoot(el).render(<App {...props} />)
  },
})
