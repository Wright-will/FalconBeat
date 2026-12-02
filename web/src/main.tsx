import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './embed.css'
import App from './App.tsx'
import Embed from './Embed.tsx'

// ?embed=1 → the compact tap-to-listen bar for iframing into another page.
const embed = new URLSearchParams(location.search).has('embed')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {embed ? <Embed /> : <App />}
  </StrictMode>,
)
