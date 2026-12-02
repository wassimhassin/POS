import type { BranchStatus, GatewaySnapshot } from '../bridge/contracts';

/** Phase 2.3 (doc 21): pure helpers of the setup wizard (unit-tested). */

export type Role = 'main' | 'secondary';

export const STEPS = [
  { kicker: 'Bienvenue', title: 'Installons votre caisse.', desc: 'Quelques minutes suffisent. Vos réglages sont enregistrés à chaque étape.' },
  { kicker: 'Activation', title: 'Activez ce poste.', desc: '' },
  { kicker: 'Établissement', title: 'Votre établissement.', desc: 'Vérifiez que ce poste est rattaché au bon point de vente.' },
  { kicker: 'Caisse', title: 'Nommez cette caisse.', desc: 'Le nom apparaît sur les tickets et dans le tableau de bord.' },
  { kicker: 'Périphériques', title: 'Imprimantes.', desc: 'Associez une imprimante à chaque destination, puis imprimez un ticket de test.' },
  { kicker: 'Finalisation', title: 'Dernières vérifications.', desc: 'La caisse récupère la carte et l’équipe depuis le cloud.' },
] as const;

export function activationDescription(role: Role): string {
  return role === 'main'
    ? 'Saisissez le code d’activation généré dans le tableau de bord (Établissements › Activer une caisse). Il est valable 60 minutes et à usage unique.'
    : 'Trouvez la caisse principale sur le réseau, puis saisissez le code d’appairage affiché sur celle-ci (Passerelle › Ajouter une caisse).';
}

const CODE_ALPHABET = /[^ABCDEFGHJKMNPQRSTVWXYZ23456789]/g;

/** Keeps the code's alphabet only (no I/L/O/U/0/1), upper case, at most 20 characters. */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(CODE_ALPHABET, '').slice(0, 20);
}

/** Groups of five for display and typing: ABCDE-FGHJK-MNPQR-STVWX. */
export function formatCode(input: string): string {
  return (normalizeCode(input).match(/.{1,5}/g) ?? []).join('-');
}

export function isCompleteCode(input: string): boolean {
  return normalizeCode(input).length === 20;
}

/** "192.168.1.20", "192.168.1.20:7443" or "https://host:port" → https URL with the gateway port by default; null if invalid. */
export function gatewayUrl(input: string, defaultPort = 7443): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const withScheme = /^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'https:' || url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return null;
    if (!url.port) url.port = String(defaultPort);
    return `https://${url.host}/`;
  } catch {
    return null;
  }
}

/** A terminal name the gateway accepts (1 to 40 characters). */
export function validTerminalName(name: string): boolean {
  const n = name.trim();
  return n.length >= 1 && n.length <= 40;
}

export type ItemState = 'wait' | 'run' | 'done' | 'warn';

export interface SyncItem {
  key: 'gateway' | 'cloud' | 'catalog' | 'staff';
  label: string;
  detail: string;
  state: ItemState;
}

/**
 * The final step's checklist from real state: gateway connection, cloud link, catalog adopted, staff received.
 * Staff may legitimately be empty (no PIN then): shown as a warning, not a blocker.
 */
export function syncItems(snapshot: GatewaySnapshot | null, status: BranchStatus | null): SyncItem[] {
  const connected = snapshot?.status.state === 'connected';
  const cloudOk = !!status?.cloudLinked && !!status.cloudLastSuccessAt;
  const catalogOk = status?.catalogMode === 'cloud' && (status.catalogRevision ?? 0) > 0;
  const staffOk = status?.staffRevision != null;
  return [
    {
      key: 'gateway',
      label: 'Passerelle de l’établissement',
      detail: connected ? `Connectée · ${snapshot?.status.branchName ?? ''}` : 'Connexion en cours…',
      state: connected ? 'done' : 'run',
    },
    {
      key: 'cloud',
      label: 'Liaison au cloud',
      detail: !status ? 'En attente de la passerelle' : cloudOk ? 'Synchronisée' : status.cloudLastError ? `Nouvel essai : ${status.cloudLastError}` : 'Première synchronisation…',
      state: !status ? 'wait' : cloudOk ? 'done' : 'run',
    },
    {
      key: 'catalog',
      label: 'Carte et produits',
      detail: !status ? 'En attente' : catalogOk ? `${status.activeProducts} produits · révision ${status.catalogRevision}` : 'Réception de la carte…',
      state: !status ? 'wait' : catalogOk ? 'done' : 'run',
    },
    {
      key: 'staff',
      label: 'Équipe et codes PIN',
      detail: !status
        ? 'En attente'
        : !staffOk
          ? 'Réception de l’équipe…'
          : status.staffMembers === 0
            ? 'Aucun membre : ajoutez l’équipe dans le tableau de bord (la caisse ne demandera pas de code PIN).'
            : `${status.staffMembers} membre(s)`,
      state: !status ? 'wait' : !staffOk ? 'run' : status.staffMembers === 0 ? 'warn' : 'done',
    },
  ];
}

/** Percentage shown on the sync card. */
export function syncPercent(items: SyncItem[]): number {
  const done = items.filter((i) => i.state === 'done' || i.state === 'warn').length;
  return Math.round((done / items.length) * 100);
}

/**
 * The wizard can finish once the till is connected, the catalog arrived and the staff list was received (it may be
 * empty). The cloud item is informative: a catalog from the cloud already proves the link worked.
 */
export function canFinish(items: SyncItem[]): boolean {
  const state = (key: SyncItem['key']) => items.find((i) => i.key === key)?.state;
  const staff = state('staff');
  return state('gateway') === 'done' && state('catalog') === 'done' && (staff === 'done' || staff === 'warn');
}
