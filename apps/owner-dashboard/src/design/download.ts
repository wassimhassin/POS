import { ApiError } from '../api';

/** Phase 2.4H: downloads a server-generated CSV report (session cookie, same origin) and saves it under the server's name. */
export async function downloadReport(url: string): Promise<{ file: string; bytes: number }> {
  let r: Response;
  try {
    r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/csv' } });
  } catch {
    throw new ApiError(0, 'network', 'Connexion impossible. Vérifiez votre accès à Internet puis réessayez.');
  }
  if (!r.ok) {
    const e = (await r.json().catch(() => ({}))) as { code?: string; message?: string };
    throw new ApiError(r.status, e.code ?? 'error', e.message ?? (r.status === 403 ? 'Export réservé aux rôles autorisés.' : r.status === 429 ? 'Trop d’exports à la suite, réessayez dans une minute.' : `Erreur ${r.status}.`));
  }
  const blob = await r.blob();
  const cd = r.headers.get('Content-Disposition') ?? '';
  const file = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1] ?? /filename="?([^";]+)"?/i.exec(cd)?.[1] ?? 'rapport.csv';
  const name = decodeURIComponent(file);
  const a = document.createElement('a');
  const u = URL.createObjectURL(blob);
  a.href = u;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
  return { file: name, bytes: blob.size };
}
