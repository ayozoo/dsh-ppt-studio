import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { GlassCapabilityProvider } from './providers/GlassCapabilityProvider'

const root = document.getElementById('root')
if (!root) throw new Error('Workbench mount is missing')
createRoot(root).render(
  <StrictMode>
    <GlassCapabilityProvider><App /></GlassCapabilityProvider>
  </StrictMode>,
)
