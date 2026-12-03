import { useCallback, useEffect, useState } from 'react';
import { call, isHosted, logToHost } from './bridge/bridge';
import type { Product, SetupState } from './bridge/contracts';
import { FullScreenMessage } from './components/ErrorBoundary';
import { PosScreen } from './pos/PosScreen';
import { SetupWizard } from './setup/SetupWizard';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'setup'; setup: SetupState }
  | { kind: 'ready'; products: Product[]; setup: SetupState };

export function App() {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });

  const load = useCallback(() => {
    if (!isHosted()) {
      setState({ kind: 'error', message: "Ce prototype doit être lancé dans l'application Windows POS." });
      return;
    }
    setState({ kind: 'loading' });
    // Phase 2.3: a till installed by Setup.exe (business mode) runs the setup wizard until it is paired and set up.
    call('setup.state', {})
      .then(async (setup) => {
        if (setup.mode === 'business' && !setup.completed) {
          setState({ kind: 'setup', setup });
          return;
        }
        const products = await call('products.list', {});
        setState({ kind: 'ready', products, setup });
      })
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e);
        logToHost('error', 'Initial load failed', message);
        setState({ kind: 'error', message });
      });
  }, []);

  useEffect(load, [load]);

  if (state.kind === 'loading') return <FullScreenMessage title="Chargement…" body="Lecture du catalogue local." />;
  if (state.kind === 'error')
    return <FullScreenMessage title="Impossible de charger le POS" body={state.message} action={{ label: 'Réessayer', onClick: load }} />;
  if (state.kind === 'setup') return <SetupWizard initial={state.setup} onDone={load} />;
  // Phase 2.4C (doc 24): the approved POS design (menu, order view, Tables & Salle, Commandes & Historique).
  return <PosScreen products={state.products} business={state.setup.mode === 'business'} onUnpaired={load} />;
}
