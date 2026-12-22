import type { ServerStatistics } from '@taurent/web-core/hooks';

export type { ServerStatistics };

export interface StatisticsScreenBodyProps {
  /** Derived statistics from server_state, or null if not connected */
  statistics: ServerStatistics | null;
  /** True when maindata is still loading on first connect */
  isLoading: boolean;
  /** True when connected to a server */
  isConnected: boolean;
  supportsLatencyStatistics: boolean;
  /** Optional override for the outer content container className (e.g. to change max-width on mobile) */
  contentClassName?: string;
}
