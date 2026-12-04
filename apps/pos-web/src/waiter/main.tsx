import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyTheme, readTheme } from '../lib/theme';
import { WaiterApp } from './WaiterApp';
import '../fonts.css';
import '../index.css';
import './waiter.css';

// Phase 2.4E: the waiter app (served by the branch gateway at /waiter/). The theme is remembered per phone.
applyTheme(readTheme());

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
// The offline shell (waiter/public/sw.js): the app reopens during an interruption; data always comes from the gateway.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('/waiter/sw.js', { scope: '/waiter/' }).catch(() => undefined);
}

createRoot(root).render(
  <StrictMode>
    <WaiterApp />
  </StrictMode>,
);
