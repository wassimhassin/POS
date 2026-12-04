import { useEffect, useState } from 'react';
import { api, ApiError, type Category, type Destination, type Product } from './api';
import { DESTINATIONS, formatPrice, parsePrice } from './catalog';
import { OptionRow } from './Switch';

interface Props {
  base: string; // /v1/organizations/{org}/businesses/{biz}/catalog
  product: Product | null; // null = new product
  categories: Category[];
  decimals: number;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const label = (text: string, hint?: string) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, fontSize: 12.5, fontWeight: 500, color: 'var(--ink-2)', marginBottom: 8, whiteSpace: 'nowrap' }}>
    <span>{text}</span>
    {hint && <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>{hint}</span>}
  </div>
);

/** Right-hand editor sheet of the design (name in serif, category, price TTC, description, preparation, archive). */
export function ProductEditor({ base, product, categories, decimals, onClose, onSaved }: Props) {
  const active = categories.filter((c) => c.status === 'active').sort((a, b) => a.sortOrder - b.sortOrder);
  const [name, setName] = useState(product?.name ?? '');
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? active[0]?.id ?? '');
  const [price, setPrice] = useState(product ? formatPrice(product.priceMinor, decimals) : '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [destination, setDestination] = useState<Destination>(product?.destination ?? 'cuisine');
  const [available, setAvailable] = useState(product?.available ?? true);
  const [qrEnabled, setQrEnabled] = useState(product?.qrEnabled ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const priceMinor = parsePrice(price, decimals);
  const nameError = tried && name.trim() === '' ? 'Donnez un nom au produit.' : null;
  const priceError = tried && priceMinor === null ? `Prix invalide (ex. ${formatPrice(2500, decimals)}).` : null;
  const priceChanged = product !== null && priceMinor !== null && priceMinor !== product.priceMinor;

  const save = async () => {
    setTried(true);
    if (name.trim() === '' || priceMinor === null || !categoryId) return;
    setBusy(true);
    setError(null);
    try {
      if (product) {
        await api('PATCH', `${base}/products/${product.id}`, {
          expectedVersion: product.version,
          name: name.trim(),
          categoryId,
          priceMinor,
          destination,
          description: description.trim(),
          available,
          qrEnabled,
        });
        onSaved(`« ${name.trim()} » enregistré. Les caisses le recevront à la prochaine synchronisation.`);
      } else {
        await api('POST', `${base}/products`, { categoryId, name: name.trim(), priceMinor, destination, description: description.trim() || null, available, qrEnabled });
        onSaved(`« ${name.trim()} » ajouté à la carte.`);
      }
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 409 && e.code === 'version_conflict'
          ? 'Ce produit a été modifié entre-temps. Fermez et rouvrez-le pour voir la dernière version.'
          : e instanceof Error
            ? e.message
            : String(e),
      );
    } finally {
      setBusy(false);
    }
  };

  const archive = async () => {
    if (!product) return;
    setBusy(true);
    setError(null);
    try {
      await api('POST', `${base}/products/${product.id}/archive`, { expectedVersion: product.version });
      onSaved(`« ${product.name} » archivé : il n’apparaît plus sur les caisses. L’historique des ventes est conservé.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 80 }} data-testid="product-editor">
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'rgba(34,30,26,.28)', animation: 'fadeIn .3s ease' }} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={product ? `Modifier ${product.name}` : 'Nouveau produit'}
        style={{
          position: 'absolute', top: 0, right: 0, bottom: 0, width: 'min(520px, 100%)', background: 'var(--bg)', boxShadow: 'var(--shadow-pop)',
          display: 'flex', flexDirection: 'column', animation: 'sheetIn .45s cubic-bezier(.22,1,.36,1) both',
        }}
      >
        <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '20px 24px 8px' }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 500, letterSpacing: '.09em', textTransform: 'uppercase', color: 'var(--ink-3)' }}>{product ? 'Modifier' : 'Nouveau produit'}</div>
          </div>
          <button onClick={onClose} aria-label="Fermer" className="hov" style={{ width: 38, height: 38, borderRadius: 12, display: 'grid', placeItems: 'center' }}>
            <span className="ms" style={{ fontSize: 20 }}>close</span>
          </button>
        </header>

        <div style={{ flex: 1, overflowY: 'auto', padding: '8px 24px 24px', display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ animation: 'rise .5s cubic-bezier(.22,1,.36,1) .08s both' }}>
            {label('Nom du produit')}
            <input
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 80))}
              placeholder="ex. Café Yasmine"
              data-testid="editor-name"
              style={{ width: '100%', height: 52, borderRadius: 12, border: `1px solid ${nameError ? 'var(--neg)' : 'var(--line-2)'}`, background: 'var(--surface)', padding: '0 14px', fontFamily: "'Instrument Serif', serif", fontSize: 24, outline: 0 }}
            />
            {nameError && <Err text={nameError} />}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14, animation: 'rise .5s cubic-bezier(.22,1,.36,1) .12s both' }}>
            <div>
              {label('Catégorie')}
              <select className="field" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} data-testid="editor-category" style={{ height: 46 }}>
                {active.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              {label('Prix de vente', 'TVA incluse')}
              <label style={{ display: 'flex', alignItems: 'center', height: 46, borderRadius: 12, border: `1px solid ${priceError ? 'var(--neg)' : 'var(--line-2)'}`, background: 'var(--surface)', padding: '0 14px', gap: 8 }}>
                <input
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  onBlur={() => priceMinor !== null && setPrice(formatPrice(priceMinor, decimals))}
                  inputMode="decimal"
                  placeholder={formatPrice(0, decimals)}
                  data-testid="editor-price"
                  style={{ flex: 1, minWidth: 0, border: 0, outline: 0, background: 'transparent', fontSize: 16, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}
                />
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-3)' }}>DT</span>
              </label>
              {priceError && <Err text={priceError} />}
            </div>
          </div>

          {priceChanged && (
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginTop: -8, padding: '13px 16px', borderRadius: 14, background: 'var(--accent-soft)', fontSize: 12.5, lineHeight: 1.5, animation: 'rise .35s ease both' }}>
              <span className="ms" style={{ fontSize: 18, color: 'var(--accent)' }}>history</span>
              <span>Le nouveau prix s’applique aux prochaines commandes. Les ventes déjà enregistrées gardent leur prix.</span>
            </div>
          )}

          <div style={{ animation: 'rise .5s cubic-bezier(.22,1,.36,1) .16s both' }}>
            {label('Description', 'Facultatif')}
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, 500))}
              rows={2}
              placeholder="Quelques mots affichés sur la caisse et le menu"
              style={{ width: '100%', borderRadius: 12, border: '1px solid var(--line-2)', background: 'var(--surface)', padding: '12px 14px', fontSize: 14, lineHeight: 1.5, resize: 'vertical', outline: 0 }}
            />
          </div>

          <div style={{ animation: 'rise .5s cubic-bezier(.22,1,.36,1) .2s both' }}>
            {label('Préparation', 'Où le bon est imprimé')}
            <div role="radiogroup" aria-label="Préparation" style={{ display: 'flex', padding: 4, borderRadius: 14, background: 'var(--track)' }}>
              {DESTINATIONS.map((d) => (
                <button
                  key={d.id}
                  role="radio"
                  aria-checked={destination === d.id}
                  onClick={() => setDestination(d.id)}
                  style={{
                    flex: 1, height: 38, borderRadius: 10, fontSize: 13.5, fontWeight: destination === d.id ? 600 : 500,
                    background: destination === d.id ? 'var(--surface)' : 'transparent', boxShadow: destination === d.id ? 'var(--shadow-sm)' : 'none',
                    color: destination === d.id ? 'var(--ink)' : 'var(--ink-2)', transition: 'background .2s, box-shadow .2s, color .2s',
                  }}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ animation: 'rise .5s cubic-bezier(.22,1,.36,1) .24s both' }}>
            {label('Vente', 'Sur toutes les caisses')}
            <div style={{ display: 'flex', flexDirection: 'column', margin: '0 -14px' }}>
              <OptionRow label="En vente" sub={available ? 'Proposé sur les caisses et, si activé, au menu QR.' : 'Affiché « Épuisé » sur les caisses et retiré du menu QR.'} on={available} onToggle={() => setAvailable((v) => !v)} testid="editor-available" />
              <OptionRow label="Commande QR client" sub={qrEnabled ? 'Visible sur le menu que les clients ouvrent en scannant le QR code de leur table.' : 'Non proposé aux clients qui commandent depuis leur table.'} on={qrEnabled} onToggle={() => setQrEnabled((v) => !v)} testid="editor-qr" />
            </div>
          </div>

          {product && (
            <button onClick={() => void archive()} disabled={busy} style={{ alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--neg)', height: 36 }}>
              <span className="ms" style={{ fontSize: 17 }}>inventory_2</span>Archiver ce produit
            </button>
          )}
          {error && <Err text={error} />}
        </div>

        <footer style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', padding: '14px 24px', borderTop: '1px solid var(--line)' }}>
          <button onClick={onClose} className="hov" style={{ height: 42, padding: '0 18px', borderRadius: 14, border: '1px solid var(--line-2)', fontSize: 13, fontWeight: 500 }}>
            Annuler
          </button>
          <button
            onClick={() => void save()}
            disabled={busy}
            data-testid="editor-save"
            style={{ height: 42, padding: '0 20px', borderRadius: 14, background: 'var(--solid)', color: 'var(--solid-ink)', fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}
          >
            {busy && <span className="ms" style={{ fontSize: 16, animation: 'spin 1.2s linear infinite' }}>progress_activity</span>}
            Enregistrer
          </button>
        </footer>
      </aside>
    </div>
  );
}

function Err({ text }: { text: string }) {
  return (
    <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--neg)', marginTop: 7, animation: 'rise .3s ease both' }}>
      <span className="ms" style={{ fontSize: 15 }}>error</span>
      {text}
    </div>
  );
}
