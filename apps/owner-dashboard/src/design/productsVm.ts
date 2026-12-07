import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { api, ApiError, type Category, type Destination, type Product, type ProductPage } from '../api';
import type { Ctx } from './context';
import { clock, nf0, norm, parseP, plu, popOf, seg, tnd } from './dash';

/**
 * Phase 2.4H (doc 29): the "Produits" view model — the design's prodVals on the catalog API (doc 18): products, categories
 * (add, rename, reorder, archive, restore), availability and QR-menu visibility. Delivery to the tills: a branch whose
 * gateway is offline has not received the changes made after its last contact (shown as pending, like the design).
 */

const destOf = (c: string) => (/Caf|Thé|Jus|Boisson/i.test(c) ? 'bar' : /Pâtiss|Viennois|Dessert/i.test(c) ? 'comptoir' : 'cuisine') as Destination;
type Draft = { name: string; cat: string; price: string; desc: string; dest: Destination; available: boolean; qr: boolean };
type Editor = { mode: 'new' | 'edit'; dup?: boolean; id?: string; orig: string; origPrice?: number; d: Draft; errs: Record<string, string>; confirm: boolean; saving: boolean };

export function useProductsVm(ctx: Ctx) {
  const { business, status, ui, open, setOpen } = ctx;
  const base = `/v1/organizations/${ctx.orgId}/businesses/${business.id}/catalog`;
  const canEdit = ctx.can('catalog.manage');
  const [cats, setCats] = useState<Category[]>([]);
  const [prods, setProds] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [pf, setPf] = useState<{ q: string; cat: string; unavail: boolean; archived: boolean }>({ q: '', cat: 'all', unavail: false, archived: false });
  const [ed, setEd] = useState<Editor | null>(null);
  const [edOpen, setEdOpen] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  const [catEdit, setCatEdit] = useState<string | null>(null);
  const [catName, setCatName] = useState('');
  const [newCat, setNewCat] = useState('');
  const [catErr, setCatErr] = useState('');
  const [catErrNew, setCatErrNew] = useState(false);
  const [catFlash, setCatFlash] = useState<string | null>(null);
  const [syncAt, setSyncAt] = useState<string | null>(null);
  const edt = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async () => {
    try {
      const c = await api<Category[]>('GET', `${base}/categories?includeArchived=true`);
      const list: Product[] = [];
      for (let offset: number | null = 0; offset !== null; ) {
        const page: ProductPage = await api<ProductPage>('GET', `${base}/products?includeArchived=true&limit=500&offset=${offset}`);
        list.push(...page.items);
        offset = page.nextOffset;
      }
      setCats(c);
      setProds(list);
      setError(false);
      setSyncAt(new Date().toISOString());
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [base]);
  useEffect(() => void load(), [load]);

  const fail = (e: unknown) => {
    ctx.toast(e instanceof ApiError && e.status === 409 ? 'Modifié entre-temps par quelqu’un d’autre — la carte a été rechargée' : e instanceof Error ? e.message : 'Action impossible', 'error');
    void load();
  };
  const retry = () => {
    if (retrying) return;
    setRetrying(true);
    void load().finally(() => setRetrying(false));
  };

  // ------------------------------------------------------------ delivery to the tills
  const live = status?.branches.filter((b) => !b.archived && b.gatewayActive) ?? [];
  const offline = live.filter((b) => !b.online);
  const offN = offline.map((b) => b.name).join(', ');
  const since = offline.length ? offline.map((b) => b.lastContactAt ?? b.gatewayRegisteredAt ?? '').sort()[0]! : null;
  const waitingOf = (p: Product) => !!since && !!p.updatedAt && p.updatedAt > since;

  // ------------------------------------------------------------ actions
  const flash = (id: string) => {
    setCatFlash(id);
    setTimeout(() => setCatFlash((c) => (c === id ? null : c)), 700);
  };
  const toggleAvail = async (p: Product) => {
    if (!canEdit) return ctx.toast('Modification réservée aux gérants de la carte', 'lock');
    const on = !p.available;
    setProds((l) => l.map((x) => (x.id === p.id ? { ...x, available: on } : x)));
    try {
      const u = await api<Product>('PATCH', `${base}/products/${p.id}`, { expectedVersion: p.version, available: on });
      setProds((l) => l.map((x) => (x.id === p.id ? u : x)));
      ctx.toast('« ' + p.name + ' » ' + (on ? 'remis en vente' : 'indisponible') + (offline.length ? ' · ' + offline[0]!.name + ' le recevra à sa reconnexion' : ' sur toutes les caisses'), on ? 'check_circle' : 'do_not_disturb_on');
    } catch (e) {
      fail(e);
    }
  };
  const draftOf = (p: Product): Draft => ({ name: p.name, cat: p.categoryId, price: tnd(p.priceMinor / 1000), desc: p.description ?? '', dest: p.destination, available: p.available, qr: p.qrEnabled });
  const openEd = (e: Omit<Editor, 'orig' | 'errs' | 'confirm' | 'saving'>) => {
    clearTimeout(edt.current);
    setEd({ ...e, orig: JSON.stringify(e.d), errs: {}, confirm: false, saving: false });
    setEdOpen(true);
    setOpen(null);
    setCatOpen(false);
  };
  const activeCats = cats.filter((c) => c.status === 'active').sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'fr'));
  const openNew = (catId?: string) => {
    if (!canEdit) return ctx.toast('Modification réservée aux gérants de la carte', 'lock');
    const c = activeCats.find((x) => x.id === catId) ?? activeCats[0];
    if (!c) return ctx.toast('Créez d’abord une catégorie', 'category'), setCatOpen(true);
    openEd({ mode: 'new', d: { name: '', cat: c.id, price: '', desc: '', dest: destOf(c.name), available: true, qr: true } });
  };
  const openEdit = (p: Product) => openEd({ mode: 'edit', id: p.id, origPrice: p.priceMinor, d: draftOf(p) });
  const dupProduct = (p: Product) => {
    if (!canEdit) return;
    const d = draftOf(p);
    d.name = p.name + ' (copie)';
    openEd({ mode: 'new', dup: true, d });
    ctx.toast('Copie prête — vérifiez puis enregistrez', 'content_copy');
  };
  const setD = (patch: Partial<Draft>) =>
    setEd((E) => {
      if (!E) return E;
      const errs = { ...E.errs };
      Object.keys(patch).forEach((k) => delete errs[k]);
      return { ...E, d: { ...E.d, ...patch }, errs, confirm: false };
    });
  const closeEditor = (force = false) => {
    if (!force && ed && !ed.saving && JSON.stringify(ed.d) !== ed.orig && !ed.confirm) return setEd({ ...ed, confirm: true });
    setEdOpen(false);
    setOpen(null);
    clearTimeout(edt.current);
    edt.current = setTimeout(() => setEd(null), 650);
  };
  const saveEd = async () => {
    if (!ed || ed.saving) return;
    const d = ed.d;
    const errs: Record<string, string> = {};
    const name = d.name.trim().replace(/\s+/g, ' ');
    if (!name) errs.name = 'Indiquez le nom du produit.';
    else if (name.length > 120) errs.name = '120 caractères maximum.';
    else if (prods.some((p) => p.status === 'active' && p.id !== ed.id && norm(p.name) === norm(name))) errs.name = 'Un produit porte déjà ce nom.';
    const price = parseP(d.price);
    if (!(price > 0)) errs.price = 'Indiquez un prix supérieur à 0, ex. 4,500.';
    else if (price > 9999000) errs.price = 'Ce prix semble trop élevé.';
    if (Object.keys(errs).length) {
      setEd({ ...ed, errs });
      return ctx.toast('Vérifiez les champs signalés en rouge', 'error');
    }
    setEd({ ...ed, saving: true });
    try {
      if (ed.mode === 'edit') {
        const p0 = prods.find((p) => p.id === ed.id)!;
        await api('PATCH', `${base}/products/${ed.id}`, { expectedVersion: p0.version, name, categoryId: d.cat, priceMinor: price, destination: d.dest, description: d.desc.trim(), available: d.available, qrEnabled: d.qr });
      } else {
        await api('POST', `${base}/products`, { categoryId: d.cat, name, priceMinor: price, destination: d.dest, description: d.desc.trim() || null, available: d.available, qrEnabled: d.qr });
      }
      await load();
      closeEditor(true);
      if (ed.mode === 'new') setPf((s) => ({ ...s, unavail: false }));
      ctx.toast('« ' + name + ' » ' + (ed.mode === 'new' ? 'ajouté' : 'enregistré') + ' · envoi aux caisses', 'cloud_upload');
    } catch (e) {
      setEd((E) => (E ? { ...E, saving: false } : E));
      if (e instanceof ApiError && e.status === 409 && /name/i.test(e.code)) setEd((E) => (E ? { ...E, errs: { name: e.message } } : E));
      else fail(e);
    }
  };
  const askArchive = (p: Product) =>
    ctx.dialog({
      icon: 'archive', tone: 'neg', title: 'Archiver « ' + p.name + ' » ?', body: 'Le produit sera retiré de toutes les caisses. Les commandes passées restent inchangées et vous pourrez le restaurer à tout moment.',
      actions: [
        { label: 'Annuler', run: ctx.closeDialog },
        {
          label: 'Archiver', kind: 'neg',
          run: () => {
            ctx.closeDialog();
            api('POST', `${base}/products/${p.id}/archive`, { expectedVersion: p.version })
              .then(() => {
                if (edOpen) closeEditor(true);
                ctx.toast('« ' + p.name + ' » archivé · retiré des caisses', 'archive');
                return load();
              })
              .catch(fail);
          },
        },
      ],
    });
  const restoreProd = (p: Product) =>
    api('POST', `${base}/products/${p.id}/restore`, { expectedVersion: p.version })
      .then(async () => {
        const c = cats.find((x) => x.id === p.categoryId);
        if (c && c.status === 'archived') await api('POST', `${base}/categories/${c.id}/restore`, { expectedVersion: c.version });
        ctx.toast('« ' + p.name + ' » restauré · envoi aux caisses', 'unarchive');
        return load();
      })
      .catch(fail);

  const catNameErr = (name: string, except?: string) => {
    if (!name) return 'Indiquez un nom.';
    if (name.length > 32) return '32 caractères maximum.';
    const dup = cats.find((c) => c.id !== except && norm(c.name) === norm(name));
    return dup ? 'Cette catégorie existe déjà' + (dup.status === 'archived' ? ' (archivée).' : '.') : '';
  };
  const moveCat = async (id: string, dir: number) => {
    const i = activeCats.findIndex((c) => c.id === id);
    const j = i + dir;
    if (!canEdit || i < 0 || j < 0 || j >= activeCats.length) return;
    // renumber the active categories in their new order (stable, gap-free sort orders)
    const order = [...activeCats];
    [order[i], order[j]] = [order[j]!, order[i]!];
    flash(id);
    setCats((l) => l.map((c) => ({ ...c, sortOrder: order.findIndex((x) => x.id === c.id) >= 0 ? order.findIndex((x) => x.id === c.id) : c.sortOrder })));
    try {
      for (let k = 0; k < order.length; k++) if (order[k]!.sortOrder !== k) await api('PATCH', `${base}/categories/${order[k]!.id}`, { expectedVersion: order[k]!.version, sortOrder: k });
      await load();
    } catch (e) {
      fail(e);
    }
  };
  const commitRename = async () => {
    const c = cats.find((x) => x.id === catEdit);
    const name = catName.trim().replace(/\s+/g, ' ');
    if (!c) return;
    if (name === c.name) return setCatEdit(null), setCatErr('');
    const err = catNameErr(name, c.id);
    if (err) return setCatErr(err);
    try {
      await api('PATCH', `${base}/categories/${c.id}`, { expectedVersion: c.version, name });
      setCatEdit(null);
      setCatErr('');
      flash(c.id);
      ctx.toast('Catégorie renommée « ' + name + ' »', 'edit');
      await load();
    } catch (e) {
      fail(e);
    }
  };
  const addCat = async () => {
    const name = newCat.trim().replace(/\s+/g, ' ');
    const err = catNameErr(name);
    if (err) return setCatErr(err), setCatErrNew(true);
    try {
      const c = await api<Category>('POST', `${base}/categories`, { name, sortOrder: activeCats.length });
      setNewCat('');
      setCatErr('');
      setCatErrNew(false);
      flash(c.id);
      ctx.toast('Catégorie « ' + name + ' » ajoutée', 'add');
      await load();
    } catch (e) {
      fail(e);
    }
  };
  const askArchiveCat = (c: Category, n: number) => {
    if (n > 0)
      return ctx.dialog({
        icon: 'block', tone: 'warn', title: '« ' + c.name + ' » contient encore ' + plu(n, 'produit'),
        body: 'Pour éviter qu’un produit disparaisse des caisses par erreur, déplacez ces produits vers une autre catégorie ou archivez-les d’abord.',
        actions: [
          { label: 'Compris', run: ctx.closeDialog },
          { label: 'Voir ces produits', kind: 'solid', run: () => (ctx.closeDialog(), setCatOpen(false), setPf((s) => ({ ...s, q: '', cat: c.id, unavail: false }))) },
        ],
      });
    ctx.dialog({
      icon: 'archive', tone: 'neg', title: 'Archiver « ' + c.name + ' » ?', body: 'La catégorie disparaîtra des caisses. Vous pourrez la restaurer à tout moment.',
      actions: [
        { label: 'Annuler', run: ctx.closeDialog },
        {
          label: 'Archiver', kind: 'neg',
          run: () => {
            ctx.closeDialog();
            api('POST', `${base}/categories/${c.id}/archive`, { expectedVersion: c.version })
              .then(() => {
                setPf((s) => (s.cat === c.id ? { ...s, cat: 'all' } : s));
                ctx.toast('Catégorie « ' + c.name + ' » archivée', 'archive');
                return load();
              })
              .catch(fail);
          },
        },
      ],
    });
  };
  const restoreCat = (c: Category) =>
    api('POST', `${base}/categories/${c.id}/restore`, { expectedVersion: c.version })
      .then(() => (flash(c.id), ctx.toast('Catégorie « ' + c.name + ' » restaurée', 'unarchive'), load()))
      .catch(fail);

  // ------------------------------------------------------------ values
  const isErr = error && !prods.length;
  const catNameOf = (id: string) => cats.find((x) => x.id === id)?.name ?? '—';
  const act = prods.filter((p) => p.status === 'active');
  const arch = prods.filter((p) => p.status === 'archived');
  const cnt: Record<string, number> = {};
  act.forEach((p) => (cnt[p.categoryId] = (cnt[p.categoryId] ?? 0) + 1));
  const q = norm(pf.q);
  const unav = act.filter((p) => !p.available).length;
  const vis = act
    .filter((p) => (!q || norm(p.name).includes(q) || norm(catNameOf(p.categoryId)).includes(q)) && (pf.cat === 'all' || p.categoryId === pf.cat) && (!pf.unavail || !p.available))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'fr'));
  const row = (p: Product) => {
    const w = waitingOf(p);
    const pk = 'pm-' + p.id;
    const sub = ui.mobile
      ? [tnd(p.priceMinor / 1000) + ' DT', catNameOf(p.categoryId), p.available ? '' : 'indisponible'].filter(Boolean).join(' · ')
      : [ui.prCatD === 'none' ? catNameOf(p.categoryId) : '', p.qrEnabled ? '' : 'Hors menu QR', p.description ?? ''].filter(Boolean).join(' · ');
    return {
      avail: p.available ? '1' : '0', name: p.name, nc: p.available ? 'var(--ink)' : 'var(--ink-3)', thOp: p.available ? 1 : 0.45, letter: (p.name.trim()[0] ?? '?').toUpperCase(), hasPhoto: false, noPhoto: true, img: null,
      sub, hasSub: !!sub, subC: 'var(--ink-3)', cat: catNameOf(p.categoryId), price: tnd(p.priceMinor / 1000),
      swTrack: p.available ? 'var(--accent)' : 'var(--line-2)', swX: p.available ? 14 : 2, swLabel: p.available ? 'En vente' : 'Indisponible', swC: p.available ? 'var(--ink-2)' : 'var(--warn)', swAria: p.available ? 'Rendre indisponible' : 'Remettre en vente',
      syncShow: w, syncIcon: 'cloud_off', syncC: 'var(--warn)', syncAnim: 'none', syncTitle: 'En attente : ' + offN,
      pk, p: popOf(open, pk), edit: () => openEdit(p), toggle: (e: MouseEvent) => (e.stopPropagation(), void toggleAvail(p)), stop: (e: MouseEvent) => e.stopPropagation(),
      menu: (e: MouseEvent) => (e.stopPropagation(), setOpen(open === pk ? null : pk)),
      acts: [
        { label: 'Modifier', icon: 'edit', c: 'var(--ink)', run: () => openEdit(p) },
        { label: 'Dupliquer', icon: 'content_copy', c: 'var(--ink)', run: () => dupProduct(p) },
        { label: 'Archiver', icon: 'archive', c: 'var(--neg)', run: () => (canEdit ? askArchive(p) : undefined) },
      ].filter((a) => canEdit || a.label === 'Modifier'),
    };
  };
  const groups = activeCats
    .filter((x) => pf.cat === 'all' || pf.cat === x.id)
    .map((x) => {
      const r = vis.filter((p) => p.categoryId === x.id);
      return { name: x.name, n: plu(r.length, 'produit'), rows: r.map(row) };
    })
    .filter((g) => g.rows.length);
  const chip = (label: string, n: number, a: boolean, pick: () => void, warn = false) => ({
    label, n: nf0.format(n), bg: a ? (warn ? 'var(--warn-soft)' : 'var(--solid)') : 'transparent', color: a ? (warn ? 'var(--warn)' : 'var(--solid-ink)') : 'var(--ink-2)', border: a ? (warn ? 'transparent' : 'var(--solid)') : 'var(--line-2)', pick,
  });
  const chips = [chip('Toutes', act.length, pf.cat === 'all' && !pf.unavail, () => setPf({ ...pf, cat: 'all', unavail: false }))]
    .concat(activeCats.map((x) => chip(x.name, cnt[x.id] ?? 0, pf.cat === x.id, () => setPf({ ...pf, cat: x.id }))))
    .concat(unav || pf.unavail ? [chip('Indisponibles', unav, pf.unavail, () => setPf({ ...pf, unavail: !pf.unavail }), true)] : []);
  const filtered = !!(q || pf.unavail || pf.cat !== 'all');
  const state = isErr
    ? { show: true, icon: 'cloud_off', title: 'Carte indisponible', body: 'Impossible de charger vos produits pour le moment. Vos caisses continuent de fonctionner normalement.', cta: retrying ? 'Nouvelle tentative…' : 'Réessayer', run: retry }
    : loading || vis.length
      ? { show: false, icon: '', title: '', body: '', cta: '', run: () => undefined }
      : filtered
        ? {
            show: true, icon: 'search_off', title: q ? 'Aucun produit trouvé' : pf.unavail ? 'Tout est en vente' : 'Catégorie vide',
            body: q ? 'Aucun produit ne correspond à « ' + pf.q.trim() + ' ».' : pf.unavail ? 'Aucun produit n’est indisponible en ce moment.' : 'Aucun produit dans « ' + catNameOf(pf.cat) + ' » pour le moment.',
            cta: q || pf.unavail ? 'Voir toute la carte' : 'Ajouter un produit', run: q || pf.unavail ? () => setPf({ ...pf, q: '', cat: 'all', unavail: false }) : () => openNew(pf.cat),
          }
        : { show: true, icon: 'restaurant_menu', title: 'Votre carte est vide', body: 'Ajoutez votre premier produit : il sera envoyé automatiquement à toutes vos caisses.', cta: 'Ajouter un produit', run: () => openNew() };
  const waiting = since ? prods.filter(waitingOf).sort((a, b) => (a.updatedAt! < b.updatedAt! ? -1 : 1)) : [];
  const st = waiting.length
    ? { spin: false, dot: true, c: 'var(--warn)', txt: plu(waiting.length, 'modification') + ' en attente' }
    : { spin: false, dot: true, c: 'var(--pos)', txt: live.length ? 'Toutes les caisses sont à jour' : 'Aucune caisse activée' };
  const nB = status?.branches.filter((b) => !b.archived).length ?? 1;
  const pr = {
    sub: loading
      ? 'Chargement de la carte…'
      : plu(act.length - unav, 'produit') + ' en vente' + (unav ? ' · ' + unav + ' indisponible' + (unav > 1 ? 's' : '') : '') + '. Carte commune ' + (nB > 1 ? 'à vos ' + nB + ' établissements' : 'à votre établissement') + ', envoyée automatiquement aux caisses.',
    q: pf.q, qOn: !!pf.q, setQ: (e: ChangeEvent<HTMLInputElement>) => setPf({ ...pf, q: e.target.value }), clearQ: () => setPf({ ...pf, q: '' }),
    chips, groups, st, state, showList: !loading && !isErr && vis.length > 0,
    wait: {
      show: waiting.length > 0 && !loading,
      title: offN + ' n’a pas encore reçu ' + (waiting.length > 1 ? 'les ' + waiting.length + ' dernières modifications.' : 'la dernière modification.'),
      body: 'Sa caisse est déconnectée : les changements s’appliqueront automatiquement dès son retour en ligne. Les autres caisses sont à jour.',
      items: waiting.slice(-3).reverse().map((p) => p.name + ' · ' + clock(p.updatedAt)).join('   ·   '),
      open: () => ctx.go('places'),
    },
    archOpen: pf.archived && arch.length > 0 && !loading && !isErr,
    archRows: arch.map((p) => ({ name: p.name, letter: (p.name.trim()[0] ?? '?').toUpperCase(), sub: catNameOf(p.categoryId) + ' · ' + tnd(p.priceMinor / 1000) + ' DT', restore: () => (canEdit ? void restoreProd(p) : undefined) })),
    archLink: { show: arch.length > 0 && !loading && !isErr, label: pf.archived ? 'Masquer les produits archivés' : 'Produits archivés (' + arch.length + ')', run: () => setPf({ ...pf, archived: !pf.archived }) },
    foot: st.txt + (waiting.length ? '' : ' · ' + clock(syncAt)),
  };

  // editor
  const E = ed;
  const pv = E ? parseP(E.d.price) : NaN;
  const p0 = E?.id ? prods.find((p) => p.id === E.id) : undefined;
  const er = E?.errs ?? {};
  const opt = (name: string, sub: string, on: boolean, toggle: () => void) => ({ name, sub, subC: 'var(--ink-3)', track: on ? 'var(--accent)' : 'var(--line-2)', x: on ? 14 : 2, toggle });
  const pe = {
    op: edOpen ? 1 : 0, pe: edOpen ? 'auto' : 'none', tf: edOpen ? 'translateX(0)' : 'translateX(104%)', has: !!E, confirm: !!E?.confirm, noConfirm: !E?.confirm, isEdit: E?.mode === 'edit',
    kicker: E?.mode === 'edit' ? 'Modifier le produit' : E?.dup ? 'Copie de produit' : 'Nouveau produit',
    d: E?.d ?? { name: '', cat: '', price: '', desc: '', dest: 'cuisine', available: true, qr: true },
    setName: (e: ChangeEvent<HTMLInputElement>) => setD({ name: e.target.value }), setDesc: (e: ChangeEvent<HTMLTextAreaElement>) => setD({ desc: e.target.value }),
    setPrice: (e: ChangeEvent<HTMLInputElement>) => setD({ price: e.target.value }), fmtPrice: () => E && pv > 0 && tnd(pv / 1000) !== E.d.price && setD({ price: tnd(pv / 1000) }),
    nameBd: er.name ? 'var(--neg)' : 'var(--line-2)', hasNameErr: !!er.name, nameErr: er.name ?? '', priceBd: er.price ? 'var(--neg)' : 'var(--line-2)', hasPriceErr: !!er.price, priceErr: er.price ?? '',
    hasBrErr: false, brErr: '', brTitle: 'Vente', brCount: '',
    catLabel: E ? catNameOf(E.d.cat) : '', catPop: popOf(open, 'ed-cat'), toggleCat: () => setOpen(open === 'ed-cat' ? null : 'ed-cat'),
    catOpts: activeCats.map((x) => ({
      name: x.name, check: x.id === E?.d.cat ? 1 : 0, bg: x.id === E?.d.cat ? 'var(--hover)' : 'transparent',
      pick: () => (setD(E?.mode === 'new' && !E.dup ? { cat: x.id, dest: destOf(x.name) } : { cat: x.id }), setOpen(null)),
    })),
    pNote: { show: E?.mode === 'edit' && pv > 0 && pv !== E.origPrice, text: 'Le nouveau prix s’appliquera aux prochaines commandes. Les commandes passées gardent leur prix d’origine (' + tnd((E?.origPrice ?? 0) / 1000) + ' DT).' },
    dests: (
      [
        ['cuisine', 'Cuisine', 'skillet'],
        ['bar', 'Bar', 'local_cafe'],
        ['comptoir', 'Comptoir', 'room_service'],
      ] as const
    ).map(([id, label, icon]) => {
      const on = E?.d.dest === id;
      // The chosen preparation stands out in the accent colour (soft fill, accent text and outline).
      return { label, icon, ...seg(on), ...(on ? { bg: 'var(--accent-soft)', color: 'var(--accent)', fw: 600, shadow: 'inset 0 0 0 1.5px var(--accent)' } : null), pick: () => setD({ dest: id }) };
    }),
    brs: E
      ? [
          opt('En vente', E.d.available ? 'Proposé sur toutes les caisses' : 'Affiché « Épuisé » sur les caisses, retiré du menu QR', E.d.available, () => setD({ available: !E.d.available })),
          opt('Menu QR', E.d.qr ? 'Visible par les clients sur le menu QR' : 'Masqué du menu QR (caisses uniquement)', E.d.qr, () => setD({ qr: !E.d.qr })),
        ]
      : [],
    sync:
      E?.mode === 'edit' && p0 && waitingOf(p0)
        ? { icon: 'cloud_off', c: 'var(--warn)', anim: 'none', text: 'Dernière modification (' + clock(p0.updatedAt) + ') en attente pour ' + offN + ' — appliquée automatiquement au retour en ligne. Les autres caisses sont à jour.' }
        : { icon: 'cloud_done', c: 'var(--pos)', anim: 'none', text: live.length ? 'À jour sur toutes les caisses connectées' + (p0?.updatedAt ? ' depuis ' + clock(p0.updatedAt) : '') + '.' : 'Aucune caisse activée pour le moment.' },
    save: () => void saveEd(), saveLabel: E?.saving ? 'Enregistrement…' : E?.mode === 'new' ? 'Ajouter à la carte' : 'Enregistrer', saveIcon: E?.saving ? 'progress_activity' : 'check', saveSpin: E?.saving ? 'spin 1s linear infinite' : 'none',
    keep: () => E && setEd({ ...E, confirm: false }), discard: () => closeEditor(true), archive: () => p0 && askArchive(p0), duplicate: () => p0 && dupProduct(p0),
  };

  const pc = {
    op: catOpen ? 1 : 0, pe: catOpen ? 'auto' : 'none', tf: catOpen ? 'translateX(0)' : 'translateX(104%)', name: catName, newName: newCat,
    rows: activeCats.map((x, i) => ({
      idx: String(i + 1).padStart(2, '0'), name: x.name, count: cnt[x.id] ? plu(cnt[x.id]!, 'produit') : 'Aucun produit', editing: catEdit === x.id, idle: catEdit !== x.id,
      bg: catFlash === x.id ? 'var(--accent-soft)' : 'transparent', upOp: i ? 1 : 0.3, downOp: i < activeCats.length - 1 ? 1 : 0.3,
      up: () => void moveCat(x.id, -1), down: () => void moveCat(x.id, 1), rename: () => canEdit && (setCatEdit(x.id), setCatName(x.name), setCatErr(''), setCatErrNew(false)),
      archive: () => canEdit && askArchiveCat(x, cnt[x.id] ?? 0),
    })),
    setName: (e: ChangeEvent<HTMLInputElement>) => (setCatName(e.target.value), setCatErr('')),
    key: (e: KeyboardEvent) => {
      if (e.key === 'Enter') void commitRename();
      if (e.key === 'Escape') (e.stopPropagation(), setCatEdit(null), setCatErr(''));
    },
    commit: () => void commitRename(), cancel: () => (setCatEdit(null), setCatErr('')),
    setNew: (e: ChangeEvent<HTMLInputElement>) => (setNewCat(e.target.value), setCatErr('')), newKey: (e: KeyboardEvent) => e.key === 'Enter' && void addCat(), add: () => void addCat(),
    newBd: catErr && catErrNew ? 'var(--neg)' : 'var(--line-2)', hasErr: !!catErr, err: catErr,
    hasArch: cats.some((x) => x.status === 'archived'), arch: cats.filter((x) => x.status === 'archived').map((x) => ({ name: x.name, restore: () => canEdit && void restoreCat(x) })),
  };

  return {
    ui, biz: { name: business.name }, loading, pr, pe, pc,
    sales: { skel: [70, 52, 64, 58, 72, 48, 66, 55].map((w) => ({ w })), tb: { op: 1, y: 0, tr: 'none' } },
    newProduct: () => openNew(pf.cat), openCats: () => (setCatOpen(true), setOpen(null), setCatErr('')), closeCats: () => (setCatOpen(false), setCatEdit(null), setCatErr('')),
    closeEditor: () => closeEditor(),
    escape: () => (edOpen ? (closeEditor(), true) : catOpen ? (setCatOpen(false), true) : false),
  };
}
export type ProductsVM = ReturnType<typeof useProductsVm>;
