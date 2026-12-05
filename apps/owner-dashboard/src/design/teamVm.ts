import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { api, ApiError } from '../api';
import type { Ctx } from './context';
import { clock, dShort, iniOf, nf0, norm, plu, popOf, seg } from './dash';

/**
 * Phase 2.4H (doc 29): the "Équipe" view model — the design's teamVals on two real sources: till staff (PIN, roles
 * caissier/serveur/manager, per-member permissions, branch assignments; /businesses/{b}/staff) and dashboard accounts
 * (memberships and e-mail invitations, roles owner/admin/manager/viewer and their scope). A person who needs both has two
 * entries (deviation: the design merges them). Pending: changes made after an offline branch's last contact.
 */

interface Staff {
  id: string;
  displayName: string;
  role: 'caissier' | 'serveur' | 'manager';
  permissions: string[];
  branchIds: string[];
  pinSet: boolean;
  pinSetAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string | null;
  status: string;
  deactivatedAt: string | null;
}
interface Scope {
  kind: 'organization' | 'business' | 'branch';
  businessId: string | null;
  branchId: string | null;
}
interface Member {
  userId: string;
  email: string;
  role: 'owner' | 'admin' | 'manager' | 'viewer';
  scope: Scope;
  version: number;
  createdAt: string;
  updatedAt: string | null;
}
interface Invitation {
  id: string;
  email: string;
  role: Member['role'];
  scope: Scope;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
}
type Person =
  | { kind: 'staff'; id: string; s: Staff }
  | { kind: 'member'; id: string; m: Member }
  | { kind: 'invite'; id: string; i: Invitation };

/** Till roles (the design's POSR) mapped to the gateway roles. */
const POSR: Record<Staff['role'], [string, string]> = {
  caissier: ['Caissier', 'Encaisse les commandes au comptoir et rend la monnaie.'],
  serveur: ['Serveur', 'Prend les commandes en salle et en terrasse, envoie en cuisine.'],
  manager: ['Manager', 'Supervise le service : remises, annulations, remboursements et clôture.'],
};
/** Dashboard roles (the design's WEBR). */
const WEBR: Record<Member['role'], [number, string, string]> = {
  owner: [4, 'Propriétaire', 'Tout gérer, y compris l’abonnement et les autres propriétaires.'],
  admin: [3, 'Administrateur', 'Tout gérer, sauf l’abonnement et les propriétaires.'],
  manager: [2, 'Manager', 'Suivre ses établissements : ventes, stocks et équipe de caisse.'],
  viewer: [1, 'Lecture seule', 'Consulter les chiffres, sans rien modifier.'],
};
/** Till permissions (the design's PERMS, on the gateway's permission set); third value: touches the cash. */
const PERMS: [string, string, boolean][] = [
  ['orders', 'Prendre les commandes', false],
  ['payments', 'Encaisser les commandes', false],
  ['discount', 'Appliquer une remise', false],
  ['orders.cancel', 'Annuler une commande ou un article envoyé', true],
  ['refunds', 'Rembourser une commande', true],
  ['reports', 'Clôturer la caisse et voir les rapports', false],
  ['terminals', 'Ajouter une caisse', true],
  ['stock.adjust', 'Ajuster le stock', true],
];
const DEFAULTS: Record<Staff['role'], string[]> = {
  caissier: ['orders', 'payments'],
  serveur: ['orders'],
  manager: PERMS.map((p) => p[0]),
};

type Draft = { name: string; email: string; pos: boolean; posRole: Staff['role']; web: boolean; webRole: Member['role']; br: Record<string, boolean> };
type MD = { mode: 'new' | 'edit'; kind: 'staff' | 'web'; id?: string; d: Draft; orig: string; errs: Record<string, string>; confirm: boolean; saving: boolean; adv: boolean };

export function useTeamVm(ctx: Ctx, meId: string) {
  const { business, status, ui, open, setOpen, access, branchId } = ctx;
  const org = `/v1/organizations/${ctx.orgId}`;
  const base = `${org}/businesses/${business.id}/staff`;
  const lvl = WEBR[access.role]?.[0] ?? 1;
  const canStaff = ctx.can('staff.manage');
  const canInvite = ctx.can('members.invite');
  const canMembers = ctx.can('members.manage');
  const readMembers = ctx.can('members.read');
  const [staff, setStaff] = useState<Staff[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [tf, setTf] = useState<{ q: string; role: string; st: string }>({ q: '', role: 'all', st: 'all' });
  const [tab, setTab] = useState<'members' | 'roles'>('members');
  const [rlAdv, setRlAdv] = useState(false);
  const [md, setMd] = useState<MD | null>(null);
  const [mdOpen, setMdOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, m, i] = await Promise.all([
        api<Staff[]>('GET', `${base}?includeDeactivated=true`),
        readMembers ? api<Member[]>('GET', `${org}/members`) : Promise.resolve([] as Member[]),
        readMembers ? api<Invitation[]>('GET', `${org}/invitations`).catch(() => [] as Invitation[]) : Promise.resolve([] as Invitation[]),
      ]);
      setStaff(s);
      setMembers(m);
      setInvites(i);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [base, org, readMembers]);
  useEffect(() => void load(), [load]);
  const fail = (e: unknown) => {
    ctx.toast(e instanceof ApiError && e.status === 409 && e.code === 'version_conflict' ? 'Modifié entre-temps — la liste a été rechargée' : e instanceof Error ? e.message : 'Action impossible', 'error');
    void load();
  };

  const branches = status?.branches.filter((b) => !b.archived) ?? [];
  const bn = (id: string) => branches.find((b) => b.id === id)?.name ?? status?.branches.find((b) => b.id === id)?.name ?? '—';
  const offline = branches.filter((b) => b.gatewayActive && !b.online);
  const pendOf = (s: Staff) => offline.filter((b) => s.branchIds.includes(b.id) && !!s.updatedAt && s.updatedAt > (b.lastContactAt ?? ''));
  const offNames = (ids: string[]) => ids.map(bn).join(', ');

  // ------------------------------------------------------------ people in scope
  const scopeLabel = (sc: Scope) => (sc.kind === 'organization' ? 'Toute l’organisation' : sc.kind === 'business' ? 'Tous les établissements' : bn(sc.branchId ?? ''));
  const inBiz = (sc: Scope) => sc.kind === 'organization' || sc.businessId === business.id;
  const inBranch = (sc: Scope) => !branchId || sc.kind !== 'branch' || sc.branchId === branchId;
  const people: Person[] = [
    ...staff.filter((s) => !branchId || s.branchIds.includes(branchId)).map((s) => ({ kind: 'staff' as const, id: 's:' + s.id, s })),
    ...members.filter((m) => inBiz(m.scope) && inBranch(m.scope)).map((m) => ({ kind: 'member' as const, id: 'm:' + m.userId, m })),
    ...invites.filter((i) => inBiz(i.scope) && inBranch(i.scope)).map((i) => ({ kind: 'invite' as const, id: 'i:' + i.id, i })),
  ];
  const nameOf = (p: Person) => (p.kind === 'staff' ? p.s.displayName : p.kind === 'member' ? p.m.email : p.i.email);
  const stOf = (p: Person) => (p.kind === 'staff' ? (p.s.status === 'active' ? 'on' : 'off') : p.kind === 'invite' ? (p.i.expiresAt < new Date().toISOString() ? 'exp' : 'inv') : 'on');
  const STM: Record<string, [string, string, number]> = { on: ['Actif', 'var(--pos)', 0], inv: ['Invitation envoyée', 'var(--warn)', 1], exp: ['Invitation expirée', 'var(--neg)', 1], off: ['Désactivé', 'var(--ink-3)', 2] };
  const rw = (p: Person) => {
    const r = p.kind === 'staff' ? p.s.role : p.kind === 'member' ? p.m.role : p.i.role;
    return { owner: 0, admin: 1, manager: 2, caissier: 3, serveur: 4, viewer: 5 }[r] ?? 6;
  };
  const roleOk = (p: Person, r: string) =>
    r === 'all' || (r === 'manager' ? (p.kind === 'staff' ? p.s.role === 'manager' : (p.kind === 'member' ? p.m.role : p.i.role) === 'manager') : r === 'web' ? p.kind !== 'staff' : p.kind === 'staff' && p.s.role === r);
  const stOk = (p: Person, st: string) => st === 'all' || (st === 'inv' ? ['inv', 'exp'].includes(stOf(p)) : stOf(p) === st);
  const qq = norm(tf.q);
  const qOk = (p: Person) => !qq || norm(nameOf(p)).includes(qq);
  const vis = people
    .filter((p) => roleOk(p, tf.role) && stOk(p, tf.st) && qOk(p))
    .sort((a, b) => STM[stOf(a)]![2] - STM[stOf(b)]![2] || rw(a) - rw(b) || nameOf(a).localeCompare(nameOf(b), 'fr'));

  const openMember = (p: Person) => {
    const br: Record<string, boolean> = {};
    branches.forEach((b) => (br[b.id] = p.kind === 'staff' ? p.s.branchIds.includes(b.id) : (() => {
      const sc = p.kind === 'member' ? p.m.scope : p.i.scope;
      return sc.kind === 'branch' ? sc.branchId === b.id : true;
    })()));
    const d: Draft =
      p.kind === 'staff'
        ? { name: p.s.displayName, email: '', pos: true, posRole: p.s.role, web: false, webRole: 'viewer', br }
        : { name: nameOf(p), email: nameOf(p), pos: false, posRole: 'serveur', web: true, webRole: p.kind === 'member' ? p.m.role : p.i.role, br };
    setMd({ mode: 'edit', kind: p.kind === 'staff' ? 'staff' : 'web', id: p.id, d, orig: JSON.stringify(d), errs: {}, confirm: false, saving: false, adv: false });
    setMdOpen(true);
    setOpen(null);
  };
  const newMember = (kind: 'staff' | 'web') => {
    if (kind === 'web' && !canInvite) return ctx.toast('Les invitations sont réservées au propriétaire et aux administrateurs', 'lock');
    if (kind === 'staff' && !canStaff) return ctx.toast('La gestion de l’équipe de caisse est réservée aux gérants', 'lock');
    const br: Record<string, boolean> = {};
    branches.forEach((b) => (br[b.id] = branchId ? b.id === branchId : branches.length === 1 || kind === 'web'));
    const d: Draft = { name: '', email: '', pos: kind === 'staff', posRole: 'serveur', web: kind === 'web', webRole: 'manager', br };
    setMd({ mode: 'new', kind, d, orig: JSON.stringify(d), errs: {}, confirm: false, saving: false, adv: false });
    setMdOpen(true);
    setOpen(null);
  };
  const closeMember = (force = false) => {
    if (!force && md && !md.saving && JSON.stringify(md.d) !== md.orig && !md.confirm) return setMd({ ...md, confirm: true });
    setMdOpen(false);
    setTimeout(() => setMdOpen((o) => (o ? o : (setMd(null), false))), 650);
  };
  const setMD = (patch: Partial<Draft>) =>
    setMd((M) => {
      if (!M) return M;
      const errs = { ...M.errs };
      Object.keys(patch).forEach((k) => delete errs[k]);
      if (patch.br || patch.webRole) delete errs.br;
      return { ...M, d: { ...M.d, ...patch }, errs, confirm: false };
    });
  const pinDialog = (name: string, pin: string, off: string[]) =>
    ctx.dialog({
      icon: 'dialpad', title: 'Code PIN de ' + name.split(' ')[0] + ' : ' + pin.split('').join(' '),
      body: 'Communiquez-le en personne. Pour votre sécurité, il ne sera plus affiché ensuite.' + (off.length ? ' ' + offNames(off) + ' est déconnecté : le code y sera actif dès son retour en ligne.' : ''),
      actions: [{ label: 'C’est noté', kind: 'solid', run: ctx.closeDialog }],
    });

  const cur = md?.id ? people.find((p) => p.id === md.id) : undefined;
  const matrixOf = (role: Staff['role']) => {
    const of = staff.filter((s) => s.status === 'active' && s.role === role);
    return (k: string) => (role === 'manager' ? true : of.length ? of.every((s) => s.permissions.includes(k)) : DEFAULTS[role].includes(k));
  };

  const saveMember = async () => {
    if (!md || md.saving) return;
    const d = md.d;
    const errs: Record<string, string> = {};
    const name = d.name.trim().replace(/\s+/g, ' ');
    const email = d.email.trim().toLowerCase();
    const brs = Object.keys(d.br).filter((k) => d.br[k]);
    if (md.kind === 'staff') {
      if (name.length < 2) errs.name = 'Indiquez le nom et le prénom.';
      else if (name.length > 80) errs.name = '80 caractères maximum.';
      if (!brs.length) errs.br = 'Choisissez au moins un établissement.';
    } else if (md.mode === 'new') {
      if (!email) errs.email = 'L’e-mail est nécessaire pour envoyer l’invitation.';
      else if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) errs.email = 'Adresse e-mail invalide.';
      else if (members.some((m) => m.email.toLowerCase() === email) || invites.some((i) => i.email.toLowerCase() === email)) errs.email = 'Cette adresse est déjà utilisée dans l’organisation.';
    }
    if (md.kind === 'web' && (d.webRole === 'manager' || d.webRole === 'viewer') && brs.length > 1 && brs.length < branches.length) errs.br = 'Choisissez un seul établissement, ou tous.';
    if (md.kind === 'web' && (d.webRole === 'manager' || d.webRole === 'viewer') && !brs.length) errs.br = 'Choisissez au moins un établissement.';
    if (Object.keys(errs).length) {
      setMd({ ...md, errs });
      return ctx.toast('Vérifiez les champs signalés en rouge', 'error');
    }
    const prev = cur;
    const sens: string[] = [];
    const fn = (name || email).split(/[ @]/)[0];
    if (md.kind === 'web' && WEBR[d.webRole][0] >= 3 && !(prev?.kind === 'member' && prev.m.role === d.webRole)) sens.push('Donner le rôle ' + WEBR[d.webRole][1] + ' à ' + fn + ' : accès à toute l’organisation.');
    else if (prev?.kind === 'member' && prev.m.role !== d.webRole) sens.push('Rôle sur le tableau de bord : ' + WEBR[prev.m.role][1] + ' → ' + WEBR[d.webRole][1] + '.');
    if (md.kind === 'staff' && d.posRole === 'manager' && !(prev?.kind === 'staff' && prev.s.role === 'manager')) sens.push('Donner le rôle Manager sur la caisse : remboursements, annulations et clôture.');
    const go = () => void commit(name, email, brs);
    if (sens.length)
      return ctx.dialog({
        icon: 'shield_person', tone: 'warn', title: 'Confirmer ces changements sensibles', body: sens.join(' '),
        actions: [
          { label: 'Revenir', run: ctx.closeDialog },
          { label: 'Confirmer', kind: 'solid', run: () => (ctx.closeDialog(), go()) },
        ],
      });
    go();
  };
  const scopeBody = (d: Draft, brs: string[]) =>
    d.webRole === 'owner' || d.webRole === 'admin' ? {} : brs.length === 1 && branches.length > 1 ? { businessId: business.id, branchId: brs[0] } : { businessId: business.id };
  const commit = async (name: string, email: string, brs: string[]) => {
    if (!md) return;
    const d = md.d;
    setMd({ ...md, saving: true });
    try {
      if (md.kind === 'staff') {
        const prev = cur?.kind === 'staff' ? cur.s : null;
        if (!prev) {
          const r = await api<{ member: Staff; pin: string }>('POST', base, { displayName: name, role: d.posRole, branchIds: brs, permissions: PERMS.map((p) => p[0]).filter(matrixOf(d.posRole)) });
          closeMember(true);
          await load();
          const off = offline.filter((b) => brs.includes(b.id)).map((b) => b.id);
          setTimeout(() => pinDialog(name, r.pin, off), 450);
          ctx.toast(name.split(' ')[0] + ' ajouté à l’équipe', 'check_circle');
        } else {
          const roleChanged = prev.role !== d.posRole;
          await api('PATCH', `${base}/${prev.id}`, {
            expectedVersion: prev.version, displayName: name, role: d.posRole, branchIds: brs, ...(roleChanged ? { permissions: PERMS.map((p) => p[0]).filter(matrixOf(d.posRole)) } : {}),
          });
          closeMember(true);
          await load();
          const off = offline.filter((b) => brs.includes(b.id));
          ctx.toast('Modifications enregistrées · ' + name.split(' ')[0] + (off.length ? ' · ' + off.map((b) => b.name).join(', ') + ' à la reconnexion' : ''), 'check_circle');
        }
      } else if (md.mode === 'new') {
        await api('POST', `${org}/invitations`, { email, role: d.webRole, ...scopeBody(d, brs) });
        closeMember(true);
        await load();
        ctx.toast('Invitation envoyée à ' + email, 'forward_to_inbox');
      } else if (cur?.kind === 'member') {
        await api('PATCH', `${org}/members/${cur.m.userId}`, { role: d.webRole, expectedVersion: cur.m.version, ...scopeBody(d, brs) });
        closeMember(true);
        await load();
        ctx.toast('Accès de ' + cur.m.email + ' mis à jour', 'check_circle');
      } else if (cur?.kind === 'invite') {
        // an invitation cannot be edited: it is replaced (the previous link stops working)
        await api('DELETE', `${org}/invitations/${cur.i.id}`);
        await api('POST', `${org}/invitations`, { email: cur.i.email, role: d.webRole, ...scopeBody(d, brs) });
        closeMember(true);
        await load();
        ctx.toast('Nouvelle invitation envoyée à ' + cur.i.email, 'forward_to_inbox');
      }
    } catch (e) {
      setMd((M) => (M ? { ...M, saving: false } : M));
      if (e instanceof ApiError && (e.status === 400 || e.status === 409) && md.kind === 'web' && md.mode === 'new') setMd((M) => (M ? { ...M, saving: false, errs: { email: e.message } } : M));
      else fail(e);
    }
  };
  const resetPin = (s: Staff) => {
    const off = offline.filter((b) => s.branchIds.includes(b.id));
    ctx.dialog({
      icon: 'lock_reset', tone: 'warn', title: 'Réinitialiser le code PIN de ' + s.displayName.split(' ')[0] + ' ?',
      body: 'L’ancien code ne fonctionnera plus. Un nouveau code vous sera affiché une seule fois.' + (off.length ? ' ' + off.map((b) => b.name).join(', ') + ' est déconnecté : l’ancien code y reste valable jusqu’à son retour en ligne.' : ''),
      actions: [
        { label: 'Annuler', run: ctx.closeDialog },
        {
          label: 'Réinitialiser', kind: 'solid',
          run: () => {
            ctx.closeDialog();
            api<{ member: Staff; pin: string }>('POST', `${base}/${s.id}/reset-pin`, { expectedVersion: s.version })
              .then((r) => (void load(), setTimeout(() => pinDialog(s.displayName, r.pin, off.map((b) => b.id)), 380)))
              .catch(fail);
          },
        },
      ],
    });
  };
  const toggleActive = (p: Person) => {
    if (p.kind === 'staff') {
      const s = p.s;
      const fn = s.displayName.split(' ')[0];
      const off = offline.filter((b) => s.branchIds.includes(b.id));
      if (s.status === 'active')
        return ctx.dialog({
          icon: 'person_off', tone: 'neg', title: 'Désactiver l’accès de ' + fn + ' ?',
          body: fn + ' ne pourra plus se connecter à la caisse. Son historique de ventes et d’actions est conservé.' + (off.length ? ' ' + off.map((b) => b.name).join(', ') + ' est déconnecté : le blocage y sera appliqué à son retour en ligne.' : ''),
          actions: [
            { label: 'Annuler', run: ctx.closeDialog },
            {
              label: 'Désactiver', kind: 'neg',
              run: () => {
                ctx.closeDialog();
                api('POST', `${base}/${s.id}/deactivate`, { expectedVersion: s.version })
                  .then(() => (closeMember(true), ctx.toast('Accès de ' + fn + ' désactivé' + (off.length ? ' · ' + off.map((b) => b.name).join(', ') + ' à la reconnexion' : ''), 'person_off'), load()))
                  .catch(fail);
              },
            },
          ],
        });
      return void api('POST', `${base}/${s.id}/reactivate`, { expectedVersion: s.version })
        .then(() => (closeMember(true), ctx.toast('Accès de ' + fn + ' réactivé · même code PIN qu’avant', 'how_to_reg'), load()))
        .catch(fail);
    }
    if (p.kind === 'member')
      ctx.dialog({
        icon: 'person_off', tone: 'neg', title: 'Retirer l’accès de ' + p.m.email + ' ?',
        body: 'Ce compte ne pourra plus ouvrir le tableau de bord de l’organisation. Une nouvelle invitation sera nécessaire pour lui rendre l’accès.',
        actions: [
          { label: 'Annuler', run: ctx.closeDialog },
          {
            label: 'Retirer l’accès', kind: 'neg',
            run: () => {
              ctx.closeDialog();
              api('DELETE', `${org}/members/${p.m.userId}`)
                .then(() => (closeMember(true), ctx.toast('Accès de ' + p.m.email + ' retiré', 'person_off'), load()))
                .catch(fail);
            },
          },
        ],
      });
  };
  const togglePerm = (role: Staff['role'], key: string, on: boolean) => {
    if (!canStaff || role === 'manager') return ctx.toast('Réservé aux gérants de l’équipe', 'lock');
    const P0 = PERMS.find((p) => p[0] === key)!;
    const lbl = POSR[role][0];
    const targets = staff.filter((s) => s.status === 'active' && s.role === role);
    const go = async () => {
      try {
        for (const s of targets) {
          const next = on ? [...new Set([...s.permissions, key])] : s.permissions.filter((k) => k !== key);
          if (next.length !== s.permissions.length || next.some((k) => !s.permissions.includes(k))) await api('PATCH', `${base}/${s.id}`, { expectedVersion: s.version, permissions: next });
        }
        await load();
        ctx.toast(lbl + ' · ' + P0[1] + (on ? ' autorisé' : ' retiré') + (targets.length ? ' · envoi aux caisses' : ''), 'shield_person');
      } catch (e) {
        fail(e);
      }
    };
    if (!targets.length) return ctx.toast('Aucun ' + lbl.toLowerCase() + ' actif : les nouveaux membres reçoivent les autorisations standard', 'info');
    if (on && P0[2])
      return ctx.dialog({
        icon: 'gpp_maybe', tone: 'warn', title: 'Autoriser « ' + P0[1].toLowerCase() + ' » pour le rôle ' + lbl + ' ?',
        body: 'Cette autorisation touche directement à l’argent de la caisse. Elle s’appliquera aux ' + plu(targets.length, lbl.toLowerCase()) + ' actifs de ' + business.name + '.',
        actions: [
          { label: 'Annuler', run: ctx.closeDialog },
          { label: 'Autoriser', kind: 'solid', run: () => (ctx.closeDialog(), void go()) },
        ],
      });
    void go();
  };

  // ------------------------------------------------------------ values
  const isErr = error && !staff.length && !members.length;
  const rows = vis.map((p) => {
    const st = STM[stOf(p)]!;
    const name = nameOf(p);
    const isStaff = p.kind === 'staff';
    const pend = isStaff ? pendOf(p.s) : [];
    const brT = isStaff ? p.s.branchIds.map(bn).join(', ') || '—' : scopeLabel(p.kind === 'member' ? p.m.scope : p.i.scope);
    const role = isStaff ? POSR[p.s.role][0] : WEBR[p.kind === 'member' ? p.m.role : p.i.role][1];
    const active = stOf(p) !== 'off';
    return {
      name, ini: iniOf(isStaff ? name : name.split('@')[0]!.replace(/[._-]+/g, ' ')), me: p.kind === 'member' && p.m.userId === meId,
      avBg: !active ? 'var(--hover)' : isStaff ? 'var(--accent-soft)' : 'var(--solid)', avC: !active ? 'var(--ink-3)' : isStaff ? 'var(--accent)' : 'var(--solid-ink)',
      sub: ui.mobile ? role + ' · ' + brT : isStaff ? (p.s.pinSet ? 'Code PIN actif' : 'Code PIN à créer') : p.kind === 'invite' ? 'Invitation · expire le ' + dShort(p.i.expiresAt.slice(0, 10)) : 'Compte du tableau de bord',
      role, role2: isStaff ? 'Sur la caisse · code PIN' : 'Tableau de bord', br: brT,
      tags: [isStaff ? { icon: 'dialpad', label: 'Caisse' } : { icon: 'laptop_mac', label: 'Tableau de bord' }], st: st[0], stC: st[1], op: active ? 1 : 0.62,
      pend: pend.length > 0, pendT: 'Modification en attente (' + pend.map((b) => b.name).join(', ') + ')', open: () => openMember(p),
    };
  });
  const ch = (label: string, n: number, a: boolean, pick: () => void) => ({ label, n: nf0.format(n), bg: a ? 'var(--solid)' : 'transparent', color: a ? 'var(--solid-ink)' : 'var(--ink-2)', border: a ? 'var(--solid)' : 'var(--line-2)', pick });
  const setF = (patch: Partial<typeof tf>) => () => (setTf({ ...tf, ...patch }), setOpen(null));
  const base1 = people.filter((p) => stOk(p, tf.st) && qOk(p));
  const chips = (
    [
      ['all', 'Tous'],
      ['caissier', 'Caissiers'],
      ['serveur', 'Serveurs'],
      ['manager', 'Managers'],
      ['web', 'Tableau de bord'],
    ] as const
  ).map(([r, l]) => ch(l, base1.filter((p) => roleOk(p, r)).length, tf.role === r, setF({ role: r })));
  const base2 = people.filter((p) => roleOk(p, tf.role) && qOk(p));
  const stOpts = (
    [
      ['all', 'Tous', 'var(--ink-2)'],
      ['on', 'Actifs', 'var(--pos)'],
      ['inv', 'Invitations en attente', 'var(--warn)'],
      ['off', 'Désactivés', 'var(--ink-3)'],
    ] as const
  ).map(([k, l, col]) => ({ name: l, c: col, n: String(base2.filter((p) => stOk(p, k)).length), check: tf.st === k ? 1 : 0, bg: tf.st === k ? 'var(--hover)' : 'transparent', pick: setF({ st: k }) }));
  const nAct = people.filter((p) => stOf(p) === 'on').length;
  const nPos = people.filter((p) => p.kind === 'staff' && stOf(p) === 'on').length;
  const nWeb = people.filter((p) => p.kind === 'member').length;
  const nInv = people.filter((p) => p.kind === 'invite').length;
  const emp = (icon: string, title: string, body: string, cta?: string, run?: () => void) => ({ show: true, icon, title, body, cta: cta ?? '', hasCta: !!cta, run: run ?? (() => undefined) });
  const curB = branchId ? branches.find((b) => b.id === branchId) : undefined;
  const state = isErr
    ? emp('cloud_off', 'Équipe indisponible', 'Impossible de charger les membres pour le moment. Les caisses continuent de fonctionner normalement.', retrying ? 'Nouvelle tentative…' : 'Réessayer', () => {
        if (retrying) return;
        setRetrying(true);
        void load().finally(() => setRetrying(false));
      })
    : loading || vis.length
      ? { show: false, icon: '', title: '', body: '', cta: '', hasCta: false, run: () => undefined }
      : people.length
        ? emp('person_search', 'Personne ne correspond', qq ? 'Aucun membre ne correspond à « ' + tf.q.trim() + ' ».' : 'Aucun membre pour ces filtres.', 'Effacer les filtres', setF({ q: '', role: 'all', st: 'all' }))
        : emp('group_add', 'Aucun membre ici', (curB ? curB.name : business.name) + ' n’a pas encore d’équipe. Ajoutez un employé pour lui créer un code PIN.', canStaff ? 'Ajouter un employé' : undefined, () => newMember('staff'));
  const pendStaff = staff.filter((s) => pendOf(s).length);
  const tm = {
    eyebrow: 'Équipe · ' + business.name + (curB ? ' · ' + curB.name : ''),
    sub: loading ? 'Chargement de l’équipe…' : plu(nAct, 'personne') + ' active' + (nAct > 1 ? 's' : '') + ' · ' + nf0.format(nPos) + ' sur la caisse, ' + nf0.format(nWeb) + ' sur le tableau de bord' + (nInv ? ' · ' + plu(nInv, 'invitation') + ' en attente' : '') + '.',
    canAct: canStaff || canInvite, locked: !canStaff && !canInvite, open: canStaff || canInvite, invOp: canInvite ? 1 : 0.5, invIcon: canInvite ? 'forward_to_inbox' : 'lock',
    invite: () => newMember('web'), add: () => newMember('staff'), preview: false, previewTxt: '',
    pend: {
      show: pendStaff.length > 0 && canStaff,
      title: offline.map((b) => b.name).join(', ') + ' n’a pas encore reçu ' + (pendStaff.length > 1 ? plu(pendStaff.length, 'changement') + ' d’accès.' : '1 changement d’accès.'),
      body: 'La caisse est déconnectée : ils s’appliqueront automatiquement à son retour en ligne. D’ici là, les anciens codes y restent valables.',
      items: pendStaff.slice(0, 3).map((s) => s.displayName + ' · ' + clock(s.updatedAt)).join('   ·   '), open: () => ctx.go('places'),
    },
    tabs: (
      [
        ['members', 'Membres'],
        ['roles', 'Rôles et autorisations'],
      ] as const
    ).map(([id, label]) => ({ label, ...seg(tab === id), pick: () => setTab(id) })),
    tMembers: tab === 'members', tRoles: tab === 'roles',
    q: tf.q, qOn: !!tf.q, setQ: (e: ChangeEvent<HTMLInputElement>) => setTf({ ...tf, q: e.target.value }), clearQ: setF({ q: '' }), chips, stOpts, stPop: popOf(open, 'tm-st'), toggleSt: () => setOpen(open === 'tm-st' ? null : 'tm-st'),
    stBtn: { label: stOpts.find((o) => o.check)?.name ?? 'Tous', bg: tf.st === 'all' ? 'var(--surface)' : 'var(--accent-soft)', bd: tf.st === 'all' ? 'var(--line-2)' : 'transparent' },
    rows, showList: !loading && !isErr && vis.length > 0, state, foot: pendStaff.length ? plu(pendStaff.length, 'changement') + ' en attente' : 'Accès à jour sur toutes les caisses connectées',
  };

  const posN = (r: Staff['role']) => staff.filter((s) => s.status === 'active' && s.role === r && (!branchId || s.branchIds.includes(branchId))).length;
  const webN = (r: Member['role']) => members.filter((m) => m.role === r).length;
  const rl = {
    pos: (Object.keys(POSR) as Staff['role'][]).map((r, i) => {
      const can = matrixOf(r);
      return {
        label: POSR[r][0], desc: POSR[r][1], n: plu(posN(r), 'personne'), pl: ui.mobile || i === 0 ? '0' : '24px', pr: ui.mobile ? '0' : '24px', bl: ui.mobile || i === 0 ? 'none' : '1px solid var(--line)', bt: ui.mobile && i ? '1px solid var(--line)' : 'none',
        keys: (
          [
            ['discount', 'Remises'],
            ['refunds', 'Remboursements'],
            ['reports', 'Clôture de caisse'],
          ] as const
        ).map(([k, l]) => ({ label: l, icon: can(k) ? 'check' : 'close', c: can(k) ? 'var(--ink)' : 'var(--ink-3)' })),
      };
    }),
    adv: rlAdv, advRot: rlAdv ? 180 : 0, advLabel: rlAdv ? 'Masquer les autorisations détaillées' : 'Voir les autorisations détaillées', toggleAdv: () => setRlAdv((v) => !v), readOnly: !canStaff,
    matrix: PERMS.map(([k, l, sens]) => ({
      label: l, sens,
      cells: (['caissier', 'serveur', 'manager'] as const).map((r) => {
        const lock = r === 'manager';
        const on = matrixOf(r)(k);
        return {
          lock, sw: !lock, track: on ? 'var(--accent)' : 'var(--line-2)', x: on ? 14 : 2, cur: canStaff && !lock ? 'pointer' : 'default', op: canStaff || lock ? 1 : 0.55, aria: POSR[r][0] + ' · ' + l,
          toggle: lock ? () => undefined : () => togglePerm(r, k, !on),
        };
      }),
    })),
    web: (Object.keys(WEBR) as Member['role'][]).map((r) => ({
      label: WEBR[r][1], desc: WEBR[r][2], n: plu(webN(r), 'personne'), icon: r === 'owner' || r === 'admin' ? 'workspace_premium' : 'how_to_reg',
      who: r === 'owner' ? 'Attribué uniquement par un propriétaire' : 'Attribué par un propriétaire ou un administrateur',
    })),
  };

  // ------------------------------------------------------------ drawer
  const EMPTY: MD = { mode: 'new', kind: 'staff', d: { name: '', email: '', pos: false, posRole: 'serveur', web: false, webRole: 'viewer', br: {} }, orig: '', errs: {}, confirm: false, saving: false, adv: false };
  const build = (M: MD) => {
    const d = M.d;
    const er = M.errs;
    const p = M === EMPTY ? undefined : cur;
    const isNew = M.mode === 'new';
    const isStaff = M.kind === 'staff';
    const me = p?.kind === 'member' && p.m.userId === meId;
    const owners = members.filter((m) => m.role === 'owner').length;
    const lastOwner = p?.kind === 'member' && p.m.role === 'owner' && owners <= 1;
    const edit = isStaff ? canStaff : isNew ? canInvite : p?.kind === 'invite' ? canInvite : canMembers && !me && !lastOwner;
    const st = p ? STM[stOf(p)]! : (['Nouveau membre', 'var(--accent)', 0] as [string, string, number]);
    const fn = (isStaff ? d.name.trim().split(' ')[0] : d.email.split('@')[0]) || 'ce membre';
    const lockTxt = !edit
      ? isStaff
        ? 'Vous pouvez consulter ce membre, mais seuls les gérants de l’équipe peuvent le modifier.'
        : lastOwner
          ? 'Dernier propriétaire de l’organisation : désignez un autre propriétaire avant de modifier son rôle ou de retirer son accès.'
          : me
            ? 'Vous ne pouvez pas modifier votre propre rôle ni retirer votre accès.'
            : 'Vous pouvez consulter ce compte, mais seuls le propriétaire et les administrateurs peuvent le modifier.'
      : '';
    const orgWide = !isStaff && (d.webRole === 'owner' || d.webRole === 'admin');
    const sPerm = p?.kind === 'staff' ? p.s.permissions : PERMS.map((x) => x[0]).filter(matrixOf(d.posRole));
    return {
      d: { name: d.name, email: d.email, pos: d.pos, web: d.web }, emailOn: !isStaff, nameOn: isStaff,
      kicker: isNew ? (isStaff ? 'Nouvel employé' : 'Inviter au tableau de bord') : isStaff ? 'Membre de l’équipe' : 'Compte du tableau de bord',
      title: (isStaff ? d.name.trim() : d.email.trim()) || (isStaff ? 'Nouvel employé' : 'Nouvelle invitation'),
      ini: iniOf((isStaff ? d.name.trim() : d.email.split('@')[0]!.replace(/[._-]+/g, ' ')) || '?'),
      avBg: isStaff ? 'var(--accent-soft)' : 'var(--solid)', avC: isStaff ? 'var(--accent)' : 'var(--solid-ink)', st: st[0], stC: st[1],
      since: p ? '· depuis le ' + dShort((p.kind === 'staff' ? p.s.createdAt : p.kind === 'member' ? p.m.createdAt : p.i.createdAt).slice(0, 10)) : '',
      isEdit: !isNew, ro: !edit || (!isStaff && !isNew), roOp: edit ? 1 : 0.6, first: fn, lockMsg: { show: !!lockTxt, text: lockTxt },
      setName: (e: ChangeEvent<HTMLInputElement>) => setMD({ name: e.target.value }), setEmail: (e: ChangeEvent<HTMLInputElement>) => setMD({ email: e.target.value }),
      nameBd: er.name ? 'var(--neg)' : 'var(--line-2)', hasNameErr: !!er.name, nameErr: er.name ?? '',
      emailBd: er.email ? 'var(--neg)' : 'var(--line-2)', hasEmailErr: !!er.email, emailErr: er.email ?? '', emailHint: 'Pour l’invitation',
      posTrack: d.pos ? 'var(--accent)' : 'var(--line-2)', posX: d.pos ? 14 : 2, posCur: 'default',
      togPos: () => ctx.toast(isStaff ? 'L’accès caisse se retire avec « Désactiver »' : 'Les accès caisse se créent avec « Ajouter un employé »', 'info'),
      posSum: d.pos ? POSR[d.posRole][0] + ' · code PIN à 4 chiffres' : 'Pas d’accès aux caisses', posDesc: POSR[d.posRole][1],
      posRoles: (Object.keys(POSR) as Staff['role'][]).map((r) => ({
        label: POSR[r][0], lock: false, op: !edit ? 0.5 : 1, title: '', ...seg(d.posRole === r), pick: () => edit && setMD({ posRole: r }),
      })),
      pinTxt: p?.kind === 'staff' && p.s.pinSetAt ? 'Modifié le ' + dShort(p.s.pinSetAt.slice(0, 10)) + ' à ' + clock(p.s.pinSetAt) : 'Créé à l’enregistrement', pinC: 'var(--ink-3)',
      pinOp: edit && p?.kind === 'staff' && p.s.status === 'active' ? 1 : 0.45, resetPin: () => edit && p?.kind === 'staff' && p.s.status === 'active' && resetPin(p.s),
      webLocked: isStaff || !edit, webSwitch: false, webTrack: d.web ? 'var(--accent)' : 'var(--line-2)', webX: d.web ? 14 : 2, webCur: 'default',
      togWeb: () => ctx.toast(isStaff ? 'Les comptes du tableau de bord se créent par invitation e-mail' : 'L’accès se retire avec « Retirer l’accès »', 'info'),
      webSum: d.web ? WEBR[d.webRole][1] + (p?.kind === 'member' ? ' · compte actif' : ' · sur invitation par e-mail') : 'Pas de compte web',
      webRoles: (Object.keys(WEBR) as Member['role'][]).map((r) => {
        const tooHigh = WEBR[r][0] > lvl || (r === 'admin' && lvl < 4);
        const lock = !edit || tooHigh;
        const a = d.webRole === r;
        return {
          label: WEBR[r][1], desc: WEBR[r][2], lock: lock && !a, why: tooHigh ? 'Rôle supérieur au vôtre' : '', op: lock && !a ? 0.5 : 1, cur: lock ? 'default' : 'pointer',
          bd: a ? 'var(--accent)' : 'var(--line)', bg: a ? 'var(--accent-soft)' : 'transparent', rb: a ? 'var(--accent)' : 'var(--line-2)', dot: a ? 1 : 0,
          pick: () => (lock ? !a && ctx.toast(tooHigh ? 'Vous ne pouvez pas attribuer un rôle supérieur au vôtre' : lockTxt || 'Modification impossible', 'lock') : setMD({ webRole: r })),
        };
      }),
      inv:
        p?.kind === 'invite' && canInvite
          ? {
              show: true, icon: stOf(p) === 'exp' ? 'schedule' : 'forward_to_inbox', c: stOf(p) === 'exp' ? 'var(--neg)' : 'var(--warn)', bg: stOf(p) === 'exp' ? 'var(--neg-soft)' : 'var(--warn-soft)',
              text: (stOf(p) === 'exp' ? 'Invitation expirée, envoyée le ' : 'Invitation envoyée le ') + dShort(p.i.createdAt.slice(0, 10)) + ' à ' + p.i.email + '.',
              resend: () =>
                api('DELETE', `${org}/invitations/${p.i.id}`)
                  .then(() => api('POST', `${org}/invitations`, { email: p.i.email, role: p.i.role, ...(p.i.scope.businessId ? { businessId: p.i.scope.businessId } : {}), ...(p.i.scope.branchId ? { branchId: p.i.scope.branchId } : {}) }))
                  .then(() => (closeMember(true), ctx.toast('Invitation renvoyée à ' + p.i.email, 'forward_to_inbox'), load()))
                  .catch(fail),
              cancel: () =>
                ctx.dialog({
                  icon: 'cancel_schedule_send', tone: 'neg', title: 'Annuler l’invitation de ' + p.i.email + ' ?', body: 'Le lien reçu par e-mail ne fonctionnera plus.',
                  actions: [
                    { label: 'Garder', run: ctx.closeDialog },
                    {
                      label: 'Annuler l’invitation', kind: 'neg',
                      run: () => {
                        ctx.closeDialog();
                        api('DELETE', `${org}/invitations/${p.i.id}`)
                          .then(() => (closeMember(true), ctx.toast('Invitation annulée', 'cancel_schedule_send'), load()))
                          .catch(fail);
                      },
                    },
                  ],
                }),
            }
          : { show: false, icon: '', c: '', bg: '', text: '', resend: () => undefined, cancel: () => undefined },
      brAll: orgWide, brList: !orgWide, brHint: isStaff ? 'Où son code PIN fonctionne' : 'Ce qu’il peut consulter',
      brs: branches.map((b) => {
        const on = !!d.br[b.id];
        return {
          name: b.name, sub: !b.gatewayActive ? 'Aucune caisse activée' : b.online ? plu(b.terminals.filter((t) => t.status === 'active').length, 'caisse') : 'Caisse déconnectée · mise à jour à son retour en ligne',
          subC: b.gatewayActive && !b.online ? 'var(--warn)' : 'var(--ink-3)', track: on ? 'var(--accent)' : 'var(--line-2)', x: on ? 14 : 2, toggle: () => edit && setMD({ br: { ...d.br, [b.id]: !on } }),
        };
      }),
      hasBrErr: !!er.br, brErr: er.br ?? '',
      adv: M.adv, advRot: M.adv ? 180 : 0, toggleAdv: () => setMd({ ...M, adv: !M.adv }), advSum: isStaff ? POSR[d.posRole][0] : WEBR[d.webRole][1],
      perms: isStaff ? PERMS.map(([k, l]) => ({ label: l, icon: sPerm.includes(k) ? 'check' : 'close', c: sPerm.includes(k) ? 'var(--ink)' : 'var(--ink-3)' })) : [{ label: WEBR[d.webRole][2], icon: 'info', c: 'var(--ink-2)' }],
      toRoles: () => (closeMember(true), setTab('roles'), setRlAdv(true)),
      activity: p ? (p.kind === 'staff' && p.s.deactivatedAt ? 'Désactivé le ' + dShort(p.s.deactivatedAt.slice(0, 10)) + '. ' : '') + 'Son historique de ventes et d’actions reste consultable, même après désactivation.' : '',
      canSales: p?.kind === 'staff' && ctx.can('sales.read'), toSales: () => p?.kind === 'staff' && (closeMember(true), ctx.go('sales', { salesFilter: { operator: p.s.displayName } })),
      canToggleActive: !!p && edit && p.kind !== 'invite', toggleActive: () => p && toggleActive(p),
      actLabel: p?.kind === 'member' ? 'Retirer l’accès' : p?.kind === 'staff' && p.s.status !== 'active' ? 'Réactiver' : 'Désactiver',
      actIcon: p?.kind === 'staff' && p.s.status !== 'active' ? 'how_to_reg' : 'person_off', actC: p?.kind === 'staff' && p.s.status !== 'active' ? 'var(--pos)' : 'var(--neg)',
      canSave: edit, cancelLbl: edit ? 'Annuler' : 'Fermer', save: () => void saveMember(),
      saveLabel: M.saving ? 'Enregistrement…' : isNew ? (isStaff ? 'Ajouter' : 'Envoyer l’invitation') : p?.kind === 'invite' ? 'Renvoyer avec ce rôle' : 'Enregistrer',
      saveIcon: M.saving ? 'progress_activity' : isNew && !isStaff ? 'send' : 'check', saveSpin: M.saving ? 'spin 1s linear infinite' : 'none',
      keep: () => setMd({ ...M, confirm: false }), discard: () => closeMember(true),
    };
  };
  const mdv = { ...build(md ?? EMPTY), op: mdOpen ? 1 : 0, pe: mdOpen ? 'auto' : 'none', tf: mdOpen ? 'translateX(0)' : 'translateX(104%)', has: !!md, confirm: !!md?.confirm, noConfirm: !md?.confirm };

  return {
    ui, biz: { name: business.name }, loading, tm, rl, md: mdv, closeMember: () => closeMember(),
    pRole: popOf(open, 'role'), toggleRole: () => setOpen(open === 'role' ? null : 'role'),
    sales: {
      roleHead: 'Vos droits', roleHint: 'Ce que votre rôle permet dans Équipe.', roleLabel: WEBR[access.role]?.[1] ?? access.role, exitPreview: () => undefined, skel: [70, 52, 64, 58, 72, 48, 66, 55].map((w) => ({ w })), tb: { op: 1, y: 0, tr: 'none' },
      roles: [
        { label: WEBR[access.role]?.[1] ?? access.role, desc: WEBR[access.role]?.[2] ?? '', icon: 'shield_person', bg: 'var(--hover)', check: 1, pick: () => setOpen(null) },
        { label: 'Équipe de caisse', desc: canStaff ? 'Ajouter, modifier, désactiver, réinitialiser les codes PIN.' : 'Consultation uniquement.', icon: canStaff ? 'dialpad' : 'lock', bg: 'transparent', check: canStaff ? 1 : 0, pick: () => setOpen(null) },
        { label: 'Comptes du tableau de bord', desc: canInvite ? 'Inviter, modifier les rôles et retirer les accès.' : 'Réservé au propriétaire et aux administrateurs.', icon: canInvite ? 'forward_to_inbox' : 'lock', bg: 'transparent', check: canInvite ? 1 : 0, pick: () => setOpen(null) },
      ],
    },
    escape: () => (mdOpen ? (closeMember(), true) : false),
  };
}
export type TeamVM = ReturnType<typeof useTeamVm>;
