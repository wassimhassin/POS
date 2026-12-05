import type { Me } from '../api';
import { BillingPage, ReportsPage, SettingsPage } from './AccountPages';
import type { Ctx } from './context';

/** Phase 2.4H: the "Compte" group of the navigation (Rapports, Abonnement, Paramètres). */
export function AccountPages({ nav, ctx, me, theme, setTheme, onSignedOut }: { nav: string; ctx: Ctx; me: Me; theme: 'light' | 'dark'; setTheme: (t: 'light' | 'dark') => void; onSignedOut: () => void }) {
  if (nav === 'reports') return <ReportsPage ctx={ctx} />;
  if (nav === 'billing') return <BillingPage ctx={ctx} />;
  return <SettingsPage ctx={ctx} me={me} theme={theme} setTheme={setTheme} onSignedOut={onSignedOut} />;
}
