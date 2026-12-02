import type { OperatorInfo } from '../bridge/contracts';
import { initials, roleLabel } from './operator';

interface Props {
  operator: OperatorInfo;
  onSwitch: () => void;
  onLock: () => void;
}

/** Phase 2.2C: who is serving on this till, with "change operator" and "lock" (design: initials avatar, name, role). */
export function OperatorChip({ operator, onSwitch, onLock }: Props) {
  return (
    <div className="pos-design flex items-center gap-2" data-testid="operator-chip" data-operator={operator.name}>
      <button
        type="button"
        onClick={onSwitch}
        aria-label={`Opérateur ${operator.name} — changer d'opérateur`}
        data-testid="operator-switch"
        className="flex h-11 items-center gap-2 rounded-full pr-1 pl-1 active:scale-[.97] xl:pr-4"
        style={{ background: 'var(--sunken)' }}
      >
        <span
          className="grid h-9 w-9 place-items-center rounded-full text-[13px] font-semibold"
          style={{ background: 'var(--ink)', color: 'var(--canvas)' }}
        >
          {initials(operator.name)}
        </span>
        <span className="hidden flex-col items-start leading-tight xl:flex">
          <span className="text-sm font-semibold">{operator.name}</span>
          <span className="text-xs" style={{ color: 'var(--ink2)' }}>
            {roleLabel(operator.role)}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={onLock}
        aria-label="Verrouiller la caisse"
        data-testid="operator-lock"
        className="grid h-11 w-11 place-items-center rounded-full active:scale-[.92]"
        style={{ background: 'var(--sunken)' }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
          <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
        </svg>
      </button>
    </div>
  );
}
