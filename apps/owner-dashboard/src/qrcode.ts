import qrcode from 'qrcode-generator';

/**
 * Phase 2.4F: QR matrices for the printable table codes, drawn as one SVG path (no HTML injection). Error correction
 * "M" (15 %): readable on a printed, slightly worn card while keeping the modules large.
 */
export interface QrMatrix {
  size: number;
  dark: (row: number, col: number) => boolean;
}

export function qrMatrix(text: string): QrMatrix {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  return { size: qr.getModuleCount(), dark: (r, c) => qr.isDark(r, c) };
}

/** The dark modules as an SVG path in module units (viewBox 0 0 size+2q size+2q, q = quiet zone). */
export function qrPath(m: QrMatrix, quiet = 4): string {
  let d = '';
  for (let r = 0; r < m.size; r++) {
    for (let c = 0; c < m.size; c++) {
      if (!m.dark(r, c)) continue;
      let w = 1;
      while (c + w < m.size && m.dark(r, c + w)) w++;
      d += `M${c + quiet} ${r + quiet}h${w}v1h-${w}z`;
      c += w - 1;
    }
  }
  return d;
}
