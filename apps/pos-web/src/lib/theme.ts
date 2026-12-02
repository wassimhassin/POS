import { useCallback, useEffect, useState } from 'react';

/**
 * Phase 2.4B: the approved Light/Dark switch of the POS design. The theme is set on <html data-pos-theme> (index.css
 * scopes the dark tokens under it) and remembered on this till; storage may be unavailable, which is harmless.
 */
export type Theme = 'light' | 'dark';
const KEY = 'pos.theme';

export function readTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.posTheme = theme;
}

export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      // per-till convenience only
    }
  }, [theme]);
  // Another screen may toggle it: follow the attribute.
  useEffect(() => {
    const observer = new MutationObserver(() => {
      const t = document.documentElement.dataset.posTheme === 'dark' ? 'dark' : 'light';
      setTheme((cur) => (cur === t ? cur : t));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-pos-theme'] });
    return () => observer.disconnect();
  }, []);
  const toggle = useCallback(() => setTheme((t) => (t === 'light' ? 'dark' : 'light')), []);
  return { theme, toggle };
}
