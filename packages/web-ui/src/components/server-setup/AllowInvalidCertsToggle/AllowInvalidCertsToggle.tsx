import { cn } from '@taurent/shared';
import { useTaurentTranslation } from '@taurent/shared/i18n';
import { ToggleSwitch } from '../../primitives/ToggleSwitch';

export interface AllowInvalidCertsToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}

export function AllowInvalidCertsToggle({
  checked,
  onChange,
  disabled,
  className,
}: AllowInvalidCertsToggleProps) {
  const { t } = useTaurentTranslation('auth');

  return (
    <label
      className={cn(
        'flex items-center justify-between gap-3 rounded-sm border border-border bg-surface p-3 cursor-pointer select-none transition-colors hover:border-border-focus',
        className,
      )}
    >
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium text-text-primary">{t('form.allowInvalidCerts')}</span>
        <span className="text-xs text-text-secondary">{t('form.allowInvalidCertsDescription')}</span>
      </div>
      <ToggleSwitch checked={checked} onChange={onChange} disabled={disabled} />
    </label>
  );
}
