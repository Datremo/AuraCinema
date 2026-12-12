import { createRoot } from 'react-dom/client'
import App from './App'
import '@fontsource-variable/inter'
import '@fontsource/cormorant-garamond/latin-500.css'
import '@fontsource/cormorant-garamond/latin-600.css'
import '@fontsource/cormorant-garamond/latin-600-italic.css'
import '@fontsource/cormorant-garamond/latin-700-italic.css'
import './index.css'

// StrictMode is intentionally omitted: its dev-only double effect would open
// and immediately tear down the camera + P2P room on every mount.
createRoot(document.getElementById('root')!).render(<App />)
