export type ColorVariant = 'lighter' | 'light' | 'default' | 'dark' | 'darker';

/**
 * Type-safe theme color helper for dynamic color access
 *
 * Returns CSS variable references that work with NativeWind.
 *
 * @example
 * ```tsx
 * // Get color string for style prop
 * const backgroundColor = getColor('primary');
 * // Returns: 'var(--color-primary)'
 *
 * // Get color with opacity suffix
 * const overlayColor = getColor('primary', 0.2);
 * // Returns: 'var(--color-primary-20)'
 *
 * // For components that require dynamic colors
 * <View style={{ backgroundColor: getColor('primary') }} />
 * ```
 */
export function getColor(
  key: string,
  opacity?: number
): string {
  const cssVar = `--color-${key}`;
  
  if (opacity === undefined) {
    return `var(${cssVar})`;
  }

  // Add opacity suffix for common alpha values
  const alphaPercent = Math.round(opacity * 100);
  return `var(${cssVar}-${alphaPercent})`;
}
