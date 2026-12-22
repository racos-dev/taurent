import { useQBClient, useMaindataState } from '../../connection';
import { createServerStatisticsHook } from '@taurent/web-core/hooks';
import { StatisticsScreenBody } from '@taurent/web-ui/screens/StatisticsScreen/StatisticsScreenBody';

const useServerStatistics = createServerStatisticsHook(useMaindataState);

export function StatisticsLayout() {
  const { isConnected, capabilities } = useQBClient();
  const { statistics, isLoading } = useServerStatistics();

  return (
    <StatisticsScreenBody
      statistics={statistics}
      isLoading={isLoading}
      isConnected={isConnected}
      supportsLatencyStatistics={capabilities.supportsLatencyStatistics}
    />
  );
}
