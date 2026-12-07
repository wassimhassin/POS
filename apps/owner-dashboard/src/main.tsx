import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// The theme chosen in Paramètres (saved by the shell) also applies to the sign-in and onboarding screens.
try {
  if (localStorage.getItem('pos-owner-theme') === 'dark') document.documentElement.dataset.theme = 'dark';
} catch {
  // private mode: light theme
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
