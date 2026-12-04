import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyTheme, readTheme } from '../lib/theme';
import { KdsApp } from './KdsApp';
import '../fonts.css';
import '../index.css';
import './kds.css';

// Phase 2.4D: the kitchen display (served by the branch gateway at /kds/). The theme is remembered per screen.
applyTheme(readTheme());

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
createRoot(root).render(
  <StrictMode>
    <KdsApp />
  </StrictMode>,
);
