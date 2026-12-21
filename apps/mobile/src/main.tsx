import { createRoot } from 'react-dom/client'
import './index.css'
import { setupTauriLogging } from '@taurent/bridge/logging'

async function bootstrap(): Promise<void> {
  try {
    await setupTauriLogging(import.meta.env.DEV)
  } catch (error) {
    console.warn('Failed to initialize Taurent mobile logging bridge', error)
  }

  const { initializeLocalization } = await import('@taurent/shared/i18n')
  await initializeLocalization()

  const { default: App } = await import('./App.tsx')

  const rootElement = document.getElementById('root')
  if (!rootElement) {
    throw new Error('Taurent mobile root element was not found')
  }

  createRoot(rootElement).render(
    <App />
  )
}

void bootstrap()
