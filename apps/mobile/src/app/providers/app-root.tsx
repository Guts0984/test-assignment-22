import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { Stack, usePathname, useRouter } from 'expo-router';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { env } from '@/shared/config/env';
import { openAppDb } from '@/shared/db/open';
import { newId } from '@/shared/lib/ids';
import { logger } from '@/shared/lib/logger';
import { ServicesProvider, useUser, type Services } from '@/shared/model/services';
import { perf } from '@/shared/perf';
import { secureStore } from '@/shared/secure/store';
import { Screen, Txt, useColors } from '@/shared/ui/kit';
import { backgroundUpload } from '../../../modules/background-upload';
import { perfCommands } from '../perf';
import { askPermission, listenForTaps, pushRegistration } from '../push/notifications';
import { createRefresher } from './refresh';
import { createServices } from './create-services';
import { files } from './files';
import { rememberLink, takeLink } from './pending-link';
import { startTriggers } from './triggers';

const queryClient = new QueryClient({
  defaultOptions: {
    // Local reads: they work without a network and are refreshed by database changes.
    queries: { networkMode: 'always', staleTime: Infinity, retry: false },
  },
});

const boot = (): Promise<Services> =>
  createServices({
    db: openAppDb(),
    secrets: secureStore,
    uploads: backgroundUpload,
    files,
    push: pushRegistration,
    now: () => new Date(),
    newId,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    apiUrl: env.apiUrl,
    batchSize: env.syncPushBatch,
  });

let booted: Promise<Services> | undefined;

function Navigation({ services }: { services: Services }) {
  const router = useRouter();
  const path = usePathname();
  const user = useUser();
  const client = useQueryClient();
  const colors = useColors();

  useEffect(
    () => services.db.subscribe(createRefresher(client, services.sync.refreshed)),
    [services, client],
  );
  useEffect(() => startTriggers(services, env.wsUrl), [services]);
  useEffect(
    () =>
      listenForTaps({
        open: (target) => router.push(target),
        signedIn: () => Boolean(services.user.get()),
      }),
    [services, router],
  );

  useEffect(() => {
    if (!user) {
      client.clear();
      if (path !== '/sign-in') {
        void (path === '/' ? Promise.resolve() : rememberLink(services.db, path)).then(() =>
          router.replace('/sign-in'),
        );
      }
    } else if (path === '/sign-in') {
      void takeLink(services.db).then((link) => router.replace(link ?? '/'));
    }
  }, [user, path, router, services, client]);

  useEffect(() => {
    if (user) void askPermission();
  }, [user]);

  return (
    <Stack
      screenOptions={{
        title: '',
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.text,
        contentStyle: { backgroundColor: colors.background },
      }}
    />
  );
}

export function AppRoot() {
  const [services, setServices] = useState<Services>();
  const [failed, setFailed] = useState(false);

  // Perf builds: JS frames per second in the device log; nothing elsewhere.
  useEffect(() => perf.startFrameCounter(), []);

  useEffect(() => {
    booted ??= boot();
    booted.then(
      (ready) => {
        perfCommands.attach(ready);
        setServices(ready);
      },
      (error: unknown) => {
        logger.warn('boot failed', { reason: String(error) });
        setFailed(true);
      },
    );
  }, []);

  return (
    <SafeAreaProvider>
      {services ? (
        <QueryClientProvider client={queryClient}>
          <ServicesProvider value={services}>
            <Navigation services={services} />
          </ServicesProvider>
        </QueryClientProvider>
      ) : (
        <Screen>{failed ? <Txt tone="danger">The app could not start.</Txt> : null}</Screen>
      )}
    </SafeAreaProvider>
  );
}
