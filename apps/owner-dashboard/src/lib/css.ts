import type { CSSProperties } from 'react';

/**
 * Phase 2.4B (copied for the Owner Dashboard in Phase 2.4G): turns a design style string ("height:70px;background:var(--canvas);") into a React style object, so screens
 * generated from the approved design export (scripts/design-to-jsx.mjs) keep their inline styles verbatim. Parsed objects
 * are cached by string; values containing ';' inside url()/quotes are not used by the design.
 */
const cache = new Map<string, CSSProperties>();
const MAX = 4000;

export function css(text: string): CSSProperties {
  const hit = cache.get(text);
  if (hit) return hit;
  const out: Record<string, string> = {};
  for (const decl of text.split(';')) {
    const at = decl.indexOf(':');
    if (at < 0) continue;
    const prop = decl.slice(0, at).trim();
    const value = decl.slice(at + 1).trim();
    if (!prop || !value) continue;
    out[prop.startsWith('--') ? prop : prop.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = value;
  }
  if (cache.size > MAX) cache.clear();
  cache.set(text, out as CSSProperties);
  return out as CSSProperties;
}
