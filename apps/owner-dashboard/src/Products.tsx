import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type Business, type Category, type CurrencyInfo, type Product, type ProductPage } from './api';
import { archivedProducts, formatPrice, groupProducts, letterOf } from './catalog';
import { ProductEditor } from './ProductEditor';
import { Track } from './Switch';

interface Props {
  organizationId: string;
  business: Business;
  notify: (text: string) => void;
}

type Load = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; categories: Category[]; products: Product[]; decimals: number };

/** Products module of the design ("Votre carte"), on the real catalog API (doc 18). */
export function Products({ organizationId, business, notify }: Props) {
  const base = `/v1/organizations/${organizationId}/businesses/${business.id}/catalog`;
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [query, setQuery] = useState('');
  const [chip, setChip] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ product: Product | null } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [categories, currency] = await Promise.all([
        api<Category[]>('GET', `${base}/categories?includeArchived=true`),
        api<CurrencyInfo>('GET', `/v1/organizations/${organizationId}/businesses/${business.id}/currency`),
      ]);
      const products: Product[] = [];
      for (let offset: number | null = 0; offset !== null; ) {
        const page: ProductPage = await api<ProductPage>('GET', `${base}/products?includeArchived=true&limit=500&offset=${offset}`);
        products.push(...page.items);
        offset = page.nextOffset;
      }
      setLoad({ kind: 'ready', categories, products, decimals: currency.decimals ?? 3 });
    } catch (e) {
      setLoad({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, [base, organizationId, business.id]);

  useEffect(() => {
    setLoad({ kind: 'loading' });
    void refresh();
  }, [refresh]);

  const ready = load.kind === 'ready' ? load : null;
  const groups = useMemo(() => (ready ? groupProducts(ready.categories, ready.products, query, chip) : []), [ready, query, chip]);
  const archived = useMemo(() => (ready ? archivedProducts(ready.products, query) : []), [ready, query]);
  const activeCount = ready?.products.filter((p) => p.status === 'active').length ?? 0;
  const chips = useMemo(() => {
    if (!ready) return [];
    const counts = new Map<string, number>();
    for (const p of ready.products) if (p.status === 'active') counts.set(p.categoryId, (counts.get(p.categoryId) ?? 0) + 1);
    return ready.categories
      .filter((c) => c.status === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => ({ id: c.id, label: c.name, n: counts.get(c.id) ?? 0 }));
  }, [ready]);
  const categoryName = (id: string) => ready?.categories.find((c) => c.id === id)?.name ?? '';

  // The design's row switch (toggleAvail): one tap, sent to every till; the editor stays closed.
  const toggleAvailable = async (p: Product) => {
    const on = !p.available;
    try {
      await api('PATCH', `${base}/products/${p.id}`, { expectedVersion: p.version, available: on });
      notify(`« ${p.name} » ${on ? 'remis en vente' : 'indisponible'} sur toutes les caisses`);
      await refresh();
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
      void refresh();
    }
  };

  const restore = async (p: Product) => {
    try {
      await api('POST', `${base}/products/${p.id}/restore`, { expectedVersion: p.version });
      notify(`« ${p.name} » est de nouveau à la carte.`);
      await refresh();
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    }
  };

  const noCurrency = business.currency === null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, animation: 'rise .5s cubic-bezier(.22,1,.36,1) both' }} data-testid="products-page">
      <section style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 24 }}>
        <div style={{ minWidth: 0, flex: '1 1 420px' }}>
          <div style={{ fontSize: 12, fontWeight: 500, letterSpacing: '.09em', textTransform: 'uppercase', color: 'var(--ink-3)' }}>Produits · {business.name}</div>
          <h1 style={{ margin: '12px 0 0', fontFamily: "'Instrument Serif', serif", fontWeight: 400, fontSize: 'clamp(40px, 6vw, 56px)', lineHeight: 1, letterSpacing: '-.015em' }}>
            Votre <em style={{ fontStyle: 'italic' }}>carte</em>
          </h1>
          <p style={{ margin: '14px 0 0', maxWidth: 640, fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', textWrap: 'pretty' }}>
            {ready
              ? `${activeCount} produit${activeCount > 1 ? 's' : ''} en vente dans ${chips.length} catégorie${chips.length > 1 ? 's' : ''}. Chaque modification est envoyée aux caisses de vos établissements.`
              : 'Ce que vos caisses proposent, au même prix partout.'}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            onClick={() => setEditing({ product: null })}
            disabled={!ready || chips.length === 0 || noCurrency}
            title={noCurrency ? 'Choisissez d’abord la devise de l’établissement.' : chips.length === 0 ? 'Créez d’abord une catégorie.' : undefined}
            data-testid="product-new"
            style={{ height: 42, display: 'flex', alignItems: 'center', gap: 8, padding: '0 16px', borderRadius: 14, background: 'var(--solid)', color: 'var(--solid-ink)', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap' }}
          >
            <span className="ms" style={{ fontSize: 18 }}>add</span>Ajouter un produit
          </button>
        </div>
      </section>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <label style={{ display: 'flex', alignItems: 'center', flex: '1 1 280px', maxWidth: 420, height: 42, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line-2)' }}>
            <span className="ms" style={{ fontSize: 19, color: 'var(--ink-3)', marginLeft: 13 }}>search</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher un produit"
              aria-label="Rechercher un produit"
              style={{ flex: 1, minWidth: 0, height: '100%', border: 0, outline: 0, background: 'transparent', padding: '0 10px', fontSize: 13.5 }}
            />
            {query && (
              <button onClick={() => setQuery('')} aria-label="Effacer" className="hov" style={{ width: 30, height: 30, marginRight: 6, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'var(--ink-2)' }}>
                <span className="ms" style={{ fontSize: 17 }}>close</span>
              </button>
            )}
          </label>
          <div style={{ flex: 1 }} />
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>
            {load.kind === 'loading' ? (
              <span className="ms" style={{ fontSize: 16, color: 'var(--accent)', animation: 'spin 1.2s linear infinite' }}>sync</span>
            ) : (
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: load.kind === 'error' ? 'var(--neg)' : 'var(--pos)' }} />
            )}
            {load.kind === 'loading' ? 'Chargement…' : load.kind === 'error' ? 'Carte non chargée' : 'Carte à jour'}
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '0 -2px', padding: 2 }}>
          {[{ id: null as string | null, label: 'Tout', n: activeCount }, ...chips].map((f) => {
            const on = chip === f.id;
            return (
              <button
                key={f.id ?? 'all'}
                onClick={() => setChip(f.id)}
                aria-pressed={on}
                style={{
                  flex: 'none', height: 32, padding: '0 13px', borderRadius: 999, fontSize: 12.5, fontWeight: 500, display: 'flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap',
                  background: on ? 'var(--solid)' : 'transparent', color: on ? 'var(--solid-ink)' : 'var(--ink-2)', border: `1px solid ${on ? 'var(--solid)' : 'var(--line-2)'}`,
                  transition: 'background .2s, color .2s, border-color .2s',
                }}
              >
                {f.label}
                <span style={{ opacity: 0.6, fontVariantNumeric: 'tabular-nums' }}>{f.n}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section style={{ background: 'var(--surface)', borderRadius: 24, minWidth: 0 }}>
        {load.kind === 'loading' &&
          [62, 48, 70, 55, 40, 66].map((w, i) => (
            <div key={i} style={{ height: 64, borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 14 }}>
              <div className="sk" style={{ width: 44, height: 44, borderRadius: 12, flex: 'none' }} />
              <div className="sk" style={{ width: `${w}%`, height: 12, borderRadius: 6 }} />
            </div>
          ))}
        {load.kind === 'error' && (
          <Empty icon="cloud_off" title="Carte indisponible" body={load.message} cta="Réessayer" onClick={() => void refresh()} />
        )}
        {ready && groups.length === 0 && (
          <Empty
            icon={query ? 'search_off' : 'restaurant_menu'}
            title={query ? 'Aucun produit trouvé' : 'Votre carte est vide'}
            body={query ? 'Essayez un autre mot.' : noCurrency ? 'Choisissez la devise de l’établissement, créez une catégorie, puis ajoutez vos produits.' : 'Ajoutez vos premiers produits : ils apparaîtront sur les caisses.'}
            cta={query ? 'Effacer la recherche' : undefined}
            onClick={() => setQuery('')}
          />
        )}
        {ready &&
          groups.map((g) => (
            <div key={g.category.id} style={{ paddingBottom: 8 }} data-testid="product-group">
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '14px 0 10px', borderBottom: '1px solid var(--line)' }}>
                <span style={{ fontFamily: "'Instrument Serif', serif", fontSize: 23, lineHeight: 1.1 }}>{g.category.name}</span>
                <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{g.products.length}</span>
              </div>
              {g.products.map((p) => (
                <div
                  key={p.id}
                  onClick={() => setEditing({ product: p })}
                  className="hov pr-row"
                  data-testid="product-row"
                  data-product={p.name}
                  data-available={p.available ? '1' : '0'}
                  style={{ display: 'grid', gap: 16, alignItems: 'center', padding: 10, margin: '2px -10px 0', borderRadius: 12, cursor: 'pointer', transition: 'background .2s' }}
                >
                  <span style={{ width: 44, height: 44, borderRadius: 12, background: 'var(--accent-soft)', color: 'var(--accent)', display: 'grid', placeItems: 'center', fontFamily: "'Instrument Serif', serif", fontStyle: 'italic', fontSize: 22, opacity: p.available ? 1 : 0.45, transition: 'opacity .3s' }}>
                    <span style={{ paddingBottom: 2 }}>{letterOf(p.name)}</span>
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span style={{ fontSize: 14, fontWeight: 600, color: p.available ? 'var(--ink)' : 'var(--ink-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', transition: 'color .3s' }}>{p.name}</span>
                      {p.qrEnabled && (
                        <span className="ms" title="Proposé à la commande QR" aria-label="Commande QR" data-testid="product-qr" style={{ fontSize: 16, color: 'var(--ink-3)', flex: 'none' }}>
                          qr_code_2
                        </span>
                      )}
                    </span>
                    {p.description && (
                      <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.description}</span>
                    )}
                  </span>
                  <span className="pr-cat" style={{ fontSize: 13, color: 'var(--ink-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{categoryName(p.categoryId)}</span>
                  <span className="pr-price" style={{ textAlign: 'right', fontSize: 14, fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: p.available ? 'var(--ink)' : 'var(--ink-3)' }}>
                    {formatPrice(p.priceMinor, ready.decimals)} <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--ink-3)' }}>DT</span>
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleAvailable(p);
                    }}
                    aria-label={p.available ? 'Rendre indisponible' : 'Remettre en vente'}
                    data-testid="product-available"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 9, height: 36, fontSize: 12.5, color: p.available ? 'var(--ink-2)' : 'var(--warn)', whiteSpace: 'nowrap' }}
                  >
                    <span className="pr-sw-lbl">{p.available ? 'En vente' : 'Indisponible'}</span>
                    <Track on={p.available} />
                  </button>
                </div>
              ))}
            </div>
          ))}
        {ready && archived.length > 0 && (
          <div style={{ marginTop: 18, paddingTop: 6 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '14px 0 10px', borderBottom: '1px solid var(--line)' }}>
              <span style={{ fontFamily: "'Instrument Serif', serif", fontSize: 23, lineHeight: 1.1, color: 'var(--ink-2)' }}>Archivés</span>
              <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{archived.length}</span>
            </div>
            {archived.map((p) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '10px 0', borderBottom: '1px solid var(--line)' }} data-testid="archived-row">
                <span style={{ flex: 1, minWidth: 0, fontSize: 14, color: 'var(--ink-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</span>
                <span style={{ fontSize: 13, color: 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>{formatPrice(p.priceMinor, ready.decimals)} DT</span>
                <button onClick={() => void restore(p)} className="hov" style={{ height: 32, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line-2)', fontSize: 12.5, fontWeight: 500 }}>
                  Restaurer
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <div style={{ padding: '4px 2px 8px', fontSize: 12, color: 'var(--ink-3)' }}>
        Prix en dinars (DT), TVA incluse. Un nouveau prix s’applique aux prochaines commandes ; les ventes déjà enregistrées ne changent pas.
      </div>

      {editing && ready && (
        <ProductEditor
          base={base}
          product={editing.product}
          categories={ready.categories}
          decimals={ready.decimals}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null);
            notify(message);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

function Empty({ icon, title, body, cta, onClick }: { icon: string; title: string; body: string; cta?: string; onClick: () => void }) {
  return (
    <div style={{ minHeight: 300, margin: 8, borderRadius: 18, border: '1px dashed var(--line-2)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 28, gap: 10, animation: 'rise .45s ease both' }}>
      <span className="ms" style={{ fontSize: 30, color: 'var(--ink-3)' }}>{icon}</span>
      <div style={{ fontFamily: "'Instrument Serif', serif", fontSize: 28, lineHeight: 1.1 }}>{title}</div>
      <p style={{ margin: 0, maxWidth: 420, fontSize: 13.5, lineHeight: 1.55, color: 'var(--ink-2)' }}>{body}</p>
      {cta && (
        <button onClick={onClick} style={{ marginTop: 8, height: 38, padding: '0 18px', borderRadius: 999, background: 'var(--solid)', color: 'var(--solid-ink)', fontSize: 13, fontWeight: 600 }}>
          {cta}
        </button>
      )}
    </div>
  );
}
