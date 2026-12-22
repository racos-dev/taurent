import { useId, type KeyboardEvent } from 'react';
import type { SpeedLimits } from '@taurent/shared';
import { useTaurentTranslation } from '@taurent/shared/i18n';
import { NumberInput } from '../../primitives/NumberInput';

const GROUPS = [
  { titleKey: 'speedLimits.normal', fields: [['dl_limit', 'speedLimits.download'], ['up_limit', 'speedLimits.upload']] },
  { titleKey: 'speedLimits.alternative', fields: [['alt_dl_limit', 'speedLimits.download'], ['alt_up_limit', 'speedLimits.upload']] },
] as const;

export interface SpeedLimitFieldsProps {
  limits: SpeedLimits;
  onChange: (key: keyof SpeedLimits, value: number) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
}

/** Normal and alternative global limits, in bytes per second. */
export function SpeedLimitFields({ limits, onChange, onKeyDown }: SpeedLimitFieldsProps) {
  const { t } = useTaurentTranslation('dialogs');
  const id = useId();

  return (
    <>
      {GROUPS.map((group) => (
        <fieldset key={group.titleKey}>
          <legend className="mb-1 text-sm font-medium text-text-primary">{t(group.titleKey)}</legend>
          {/* Two columns where they fit, one on a phone. */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3">
            {group.fields.map(([key, label]) => (
              <div key={key} className="min-w-0">
                <label htmlFor={`${id}${key}`} className="mb-1 block text-xs text-text-secondary">{t(label)}</label>
                <NumberInput
                  id={`${id}${key}`}
                  autoFocus={key === 'dl_limit'}
                  min={0}
                  value={limits[key]}
                  unitMode="bytes-per-second"
                  unitDefault="kb"
                  onValueChange={(value) => onChange(key, value)}
                  onKeyDown={onKeyDown}
                  className="w-full"
                />
              </div>
            ))}
          </div>
        </fieldset>
      ))}
    </>
  );
}
