import { useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AuthLoadingScreen } from '@taurent/web-ui';
import { useSessionBootstrap } from '@taurent/web-core/session';
import { useQBClient, useServerManager } from '../connection';

export function AuthBoundary() {
  const navigate = useNavigate();
  const location = useLocation();
  const { servers, currentServer, loading: serversLoading } = useServerManager();
  const { connect, isConnected, isConnecting, isHydrated, serverId } = useQBClient();
  const locationState = location.state as { suppressConnectedRedirect?: boolean } | null;

  const { isLoading, loadingText, redirectTarget } = useSessionBootstrap({
    serversCount: servers.length,
    serversLoading,
    currentServer,
    connectedServerId: serverId,
    isHydrated,
    isConnecting,
    isConnected,
    pathname: location.pathname,
    publicPaths: ['/login', '/add-server'],
    connect,
    serverListPath: '/login',
    suppressConnectedPublicRedirect: locationState?.suppressConnectedRedirect === true,
  });

  useEffect(() => {
    if (redirectTarget) {
      navigate(redirectTarget.path, { replace: redirectTarget.replace, state: redirectTarget.state });
    }
  }, [redirectTarget, navigate]);

  return isLoading ? <AuthLoadingScreen text={loadingText} /> : <Outlet />;
}
