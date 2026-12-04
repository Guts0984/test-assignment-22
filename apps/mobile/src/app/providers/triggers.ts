// What makes the phone sync: network back, app in front, and the server saying "changed".
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { io } from 'socket.io-client';
import { abortInFlight } from '@/shared/api/http';
import type { Services } from '@/shared/model/services';
import { flushPendingLogout } from '@/features/session';
import { processUploads } from '@/features/attach-receipt';

const UPLOAD_POLL_MS = 3_000;

export const startTriggers = (services: Services, wsUrl: string): (() => void) => {
  const sync = (): void => {
    if (services.user.get()) void services.sync.request();
    else void flushPendingLogout(services);
  };

  const socket = io(wsUrl, {
    transports: ['websocket'],
    autoConnect: false,
    auth: (send) => void services.session.accessToken().then((token) => send({ token })),
  });
  socket.on('connect', sync);
  socket.on('group.changed', sync);
  socket.on('access.changed', sync);
  // An expired token is refused: get a new one and try again.
  socket.on('connect_error', () => {
    setTimeout(() => {
      if (services.user.get()) void services.session.refresh().then(() => socket.connect());
    }, 5_000);
  });

  const follow = (): void => {
    if (services.user.get()) {
      services.sync.start();
      socket.connect();
      sync();
    } else {
      socket.disconnect();
    }
  };
  const unsubscribeUser = services.user.subscribe(follow);
  let connected: boolean | null = null;
  const unsubscribeNet = NetInfo.addEventListener((state) => {
    // Back after a drop: what was sent before cannot be answered any more, so it is not awaited.
    const back = state.isConnected === true && connected === false;
    connected = state.isConnected;
    if (back) {
      abortInFlight();
      if (services.user.get()) void services.sync.networkBack();
      else void flushPendingLogout(services);
    } else if (state.isConnected) sync();
  });
  const app = AppState.addEventListener('change', (state) => {
    if (state === 'active') sync();
  });
  const uploads = setInterval(() => {
    if (services.user.get()) void processUploads(services);
  }, UPLOAD_POLL_MS);
  follow();

  return () => {
    unsubscribeUser();
    unsubscribeNet();
    app.remove();
    clearInterval(uploads);
    socket.disconnect();
  };
};
