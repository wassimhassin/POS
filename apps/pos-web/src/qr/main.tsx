import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyTheme, readTheme } from '../lib/theme';
import { QrApp } from './QrApp';
import '../fonts.css';
import '../index.css';
import '../waiter/waiter.css';

// Phase 2.4F (doc 27): the customer QR ordering page (served by the cloud at /q/). The first visit follows the phone's
// theme; the customer's own choice is then remembered on this phone.
try {
  if (localStorage.getItem('pos.theme') === null) localStorage.setItem('pos.theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
} catch {
  // private mode: light
}
applyTheme(readTheme());

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
createRoot(root).render(
  <StrictMode>
    <QrApp />
  </StrictMode>,
);
