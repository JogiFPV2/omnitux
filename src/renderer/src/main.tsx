import React from 'react'
import ReactDOM from 'react-dom/client'
import './styles.css'
import { ThemeProvider } from './lib/theme-context'
import { ToastProvider } from './components/ui/toast'
import { PluginsProvider } from './lib/plugins'
import { PluginBarProvider } from './lib/pluginbar'
import { TasksProvider } from './lib/tasks'
import App from './App'
import { lang } from './lib/i18n'

window.omnitux.setLanguage(lang)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <ToastProvider>
        <PluginsProvider>
          <PluginBarProvider>
            <TasksProvider>
              <App />
            </TasksProvider>
          </PluginBarProvider>
        </PluginsProvider>
      </ToastProvider>
    </ThemeProvider>
  </React.StrictMode>
)
