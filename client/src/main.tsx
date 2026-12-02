import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';

// Handle Vite stale-chunk preload errors after new Railway deployments (at most 1 controlled reload)
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  const lastReload = Number(sessionStorage.getItem('examseat_chunk_reload') || '0');
  if (Date.now() - lastReload > 15_000) {
    sessionStorage.setItem('examseat_chunk_reload', String(Date.now()));
    window.location.reload();
  }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>
);
