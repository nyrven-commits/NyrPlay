import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { RendererErrorBoundary } from './components/RendererErrorBoundary.tsx';
import { applyDocumentLanguage, getSavedLanguage } from './i18n/translations';
import { invokeDesktop, isTauri } from './lib/desktop';
import { installFirebaseDiagnosticDevHook } from './lib/firebaseDiagnostic';
import { applySavedAccentBeforeBoot } from './utils/accentBootstrap';
import './index.css';

function describeRendererError(value: unknown): string {
  if (value instanceof Error) {
    return `${value.name}: ${value.message}${value.stack ? `\n${value.stack}` : ''}`;
  }
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

if (isTauri()) {
  const report = (level: string, value: unknown) => {
    void invokeDesktop('renderer_log', { level, message: describeRendererError(value) });
  };

  window.addEventListener('error', (event) => {
    report('error', event.error ?? event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    report('unhandled-rejection', event.reason);
  });
  report(
    'boot',
    `${window.location.pathname}${window.location.search} | ${navigator.userAgent}`
  );
  window.addEventListener('load', () => {
    report('loaded', `${window.location.pathname}${window.location.search}`);
  });
}

applySavedAccentBeforeBoot();
applyDocumentLanguage(getSavedLanguage());
installFirebaseDiagnosticDevHook();
createRoot(document.getElementById('root')!).render(
  <RendererErrorBoundary>
    <App />
  </RendererErrorBoundary>
);
