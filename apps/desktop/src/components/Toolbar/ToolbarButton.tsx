import { useId, useRef, type CSSProperties, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { LucideIcon } from 'lucide-react';
import { getColor } from '@taurent/shared/theme/helpers';
import { cn, ICON_SIZES } from '@taurent/shared';
import { Tooltip } from '@taurent/web-ui';

interface ToolbarButtonProps {
  icon: LucideIcon;
  tooltip: string;
  activeTooltip: string | null;
  tabDown: RefObject<boolean>;
  setActiveTooltip: Dispatch<SetStateAction<string | null>>;
  shortcut?: string;
  onClick?: () => void;
  disabled?: boolean;
  variant?: 'default' | 'primary';
  ariaLabel?: string;
  dataTestId?: string;
}

function getTooltipLabel(tooltip: string, shortcut?: string): string {
  return shortcut ? `${tooltip} (${shortcut})` : tooltip;
}

export function ToolbarButton({
  icon: Icon,
  tooltip,
  activeTooltip,
  tabDown,
  setActiveTooltip,
  shortcut,
  onClick,
  disabled = false,
  variant = 'default',
  ariaLabel,
  dataTestId,
}: ToolbarButtonProps) {
  const tooltipLabel = getTooltipLabel(tooltip, shortcut);
  const anchorRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const dismiss = () => setActiveTooltip((active) => active === id ? null : active);

  const iconStyle: CSSProperties = {
    color: getColor(disabled ? 'text-muted' : variant === 'primary' ? 'text-on-primary' : 'text-secondary'),
  };

  return (
    <div
      ref={anchorRef}
      className="group relative inline-flex"
      onMouseEnter={() => setActiveTooltip(id)}
      onMouseLeave={dismiss}
    >
      <button
        type="button"
        aria-label={ariaLabel ?? tooltipLabel}
        data-testid={dataTestId}
        onBlur={dismiss}
        onKeyUp={(event) => {
          if (event.key === 'Tab' && !event.altKey && tabDown.current) setActiveTooltip(id);
        }}
        onClick={() => {
          setActiveTooltip(null);
          onClick?.();
        }}
        disabled={disabled}
        className={cn(
          'flex h-8 w-8 items-center justify-center rounded-sm p-1',
          'outline-none focus-visible:ring-1 focus-visible:ring-border-focus',
          variant === 'primary'
            ? 'bg-primary text-text-on-primary enabled:hover:bg-primary-hover disabled:bg-bg-disabled disabled:text-text-disabled disabled:border-border-disabled'
            : 'enabled:hover:bg-surface-interactive enabled:active:bg-surface-elevated disabled:text-text-disabled'
        )}
      >
        <Icon aria-hidden="true" size={ICON_SIZES.md} style={iconStyle} />
      </button>

      <Tooltip anchorRef={anchorRef} visible={activeTooltip === id} shortcut={shortcut}>
        {tooltip}
      </Tooltip>
    </div>
  );
}
