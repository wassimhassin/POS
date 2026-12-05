import type { Me } from '../api';
import { ReportsPage, SettingsPage } from './AccountPages';
import { BillingPage } from './BillingPage';
import type { Ctx } from './context';

/** Phase 2.4H: the "Compte" group of the navigation (Rapports, Abonnement, Paramètres). */
export function AccountPages({ nav, ctx, me, theme, setTheme, onSignedOut, onBillingChanged }: { nav: string; ctx: Ctx; me: Me; theme: 'light' | 'dark'; setTheme: (t: 'light' | 'dark') => void; onSignedOut: () => void; onBillingChanged?: () => void }) {
  if (nav === 'reports') return <ReportsPage ctx={ctx} />;
  if (nav === 'billing') return <BillingPage ctx={ctx} onChanged={onBillingChanged} />;
  return <SettingsPage ctx={ctx} me={me} theme={theme} setTheme={setTheme} onSignedOut={onSignedOut} />;
}
