import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { qrMatrix, qrPath } from './qrcode';

/** Rasterizes the matrix (4 px per module, 4-module quiet zone) and decodes it back with an independent reader. */
function decode(text: string): string | null {
  const m = qrMatrix(text);
  const scale = 4;
  const n = (m.size + 8) * scale;
  const px = new Uint8ClampedArray(n * n * 4).fill(255);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const r = Math.floor(y / scale) - 4;
      const c = Math.floor(x / scale) - 4;
      if (r >= 0 && c >= 0 && r < m.size && c < m.size && m.dark(r, c)) {
        const i = (y * n + x) * 4;
        px[i] = px[i + 1] = px[i + 2] = 0;
      }
    }
  return jsQR(px, n, n)?.data ?? null;
}

describe('table QR codes', () => {
  it('encode the table URL so that a reader gets it back exactly', () => {
    const url = 'https://app.exemple.tn/q/Ab3_dE5-fG7hI9jK1lM2nO';
    expect(decode(url)).toBe(url);
  });

  it('draw only dark modules, in module units inside the quiet zone', () => {
    const m = qrMatrix('https://x.tn/q/AAAAAAAAAAAAAAAAAAAAAA');
    const d = qrPath(m);
    expect(d.startsWith('M4 4h7v1h-7z')).toBe(true); // finder pattern: 7 dark modules on the first row
    expect(d).not.toMatch(/NaN|undefined/);
  });
});
