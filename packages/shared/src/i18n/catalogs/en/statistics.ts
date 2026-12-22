export const englishStatistics = {
  title: 'Statistics', subtitle: 'qBittorrent server statistics',
  notConnected: 'Not connected', connectMessage: 'Connect to a qBittorrent server to view statistics.',
  loading: 'Loading statistics', loadingMessage: 'Fetching the latest statistics from your qBittorrent server.',
  unavailable: 'Statistics unavailable', unavailableMessage: 'Statistics data is not available at this time.',
  user: 'User statistics', allTimeUpload: 'All-time upload', allTimeDownload: 'All-time download',
  allTimeRatio: 'All-time share ratio', sessionWaste: 'Session waste', connectedPeers: 'Connected peers',
  cache: 'Cache statistics', readCacheHits: 'Read cache hits', totalBufferSize: 'Total buffer size',
  performance: 'Performance statistics', writeCacheOverload: 'Write cache overload',
  readCacheOverload: 'Read cache overload', queuedIoJobs: 'Queued I/O jobs',
  queuedTrackerAnnounces: 'Queued tracker announces', requestLatency: 'Request latency', microseconds: '{{value}} µs',
  averageQueueTime: 'Average time in queue', totalQueuedSize: 'Total queued size', seconds: '{{value}}s',
} as const;
