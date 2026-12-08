import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { applyDocumentLanguage, getSavedLanguage } from './i18n/translations';
import { installFirebaseDiagnosticDevHook } from './lib/firebaseDiagnostic';
import { applySavedAccentBeforeBoot } from './utils/accentBootstrap';
import './index.css';

applySavedAccentBeforeBoot();
applyDocumentLanguage(getSavedLanguage());
installFirebaseDiagnosticDevHook();
createRoot(document.getElementById('root')!).render(<App />);
