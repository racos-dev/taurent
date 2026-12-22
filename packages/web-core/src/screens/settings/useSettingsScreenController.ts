import { useMemo } from 'react';
import { useTaurentTranslation } from '@taurent/shared/i18n';
import { getThemeMetadata } from '@taurent/shared/theme/registry';
import type { ThemePalette, ThemeVariant, AccentPreference } from '@taurent/shared/theme/types';
import type { RemoteSettingsSectionKey } from '@taurent/shared/settings';

interface SettingsScreenControllerConfig {
  mode: 'system' | 'manual';
  systemPalette: ThemePalette;
  manualPalette: ThemePalette;
  manualVariant: ThemeVariant;
  accent: AccentPreference;
}

export function useSettingsScreenController(config: SettingsScreenControllerConfig) {
  const { t } = useTaurentTranslation('settings');
  const themeSummary = useMemo(() => {
    const palette = config.mode === 'system' ? config.systemPalette : config.manualPalette;
    const paletteMeta = getThemeMetadata(palette);
    const paletteLabel = paletteMeta ? t(paletteMeta.labelKey) : t('theme');

    let summary: string;
    if (config.mode === 'system') {
      summary = t('themeSettings.summarySystem', { palette: paletteLabel });
    } else {
      const resolvedPalette = paletteMeta?.darkOnly
        ? paletteLabel
        : t('themeSettings.summaryVariant', {
            palette: paletteLabel,
            variant: t(config.manualVariant === 'light' ? 'themeSettings.light' : 'themeSettings.dark'),
          });
      summary = t('themeSettings.summaryManual', { palette: resolvedPalette });
    }

    if (palette === 'midnight' && config.accent) {
      summary += ` · ${t('themeSettings.customAccent')}`;
    }

    return summary;
  }, [config.mode, config.systemPalette, config.manualPalette, config.manualVariant, config.accent, t]);

  // ─── Section summaries ────────────────────────────────────
  const sectionSummaries: Record<RemoteSettingsSectionKey, string> = {
    speed: t('screen.speedSummary'),
    connection: t('screen.connectionSummary'),
    downloads: t('screen.downloadsSummary'),
    bittorrent: t('screen.bittorrentSummary'),
    webui: t('screen.webuiSummary'),
    advanced: t('screen.advancedSummary'),
  };

  return { themeSummary, sectionSummaries };
}
