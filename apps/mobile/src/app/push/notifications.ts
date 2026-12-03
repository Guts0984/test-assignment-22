import * as Notifications from 'expo-notifications';
import { pathFromNotification } from '../deep-links/parse';

/** Opens the screen named by a tapped push, including the one that launched the app. */
export const listenForTaps = (deps: { open: (path: string) => void; signedIn: () => boolean }) => {
  Notifications.setNotificationHandler({
    // Nobody signed in: show nothing, even if an old registration still delivers.
    handleNotification: async () => ({
      shouldShowBanner: deps.signedIn(),
      shouldShowList: deps.signedIn(),
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
  const handle = (response: Notifications.NotificationResponse | null): void => {
    const path = pathFromNotification(response?.notification.request.content.data);
    if (path) deps.open(path);
  };
  handle(Notifications.getLastNotificationResponse());
  const subscription = Notifications.addNotificationResponseReceivedListener(handle);
  return () => subscription.remove();
};

export const askPermission = async (): Promise<void> => {
  await Notifications.requestPermissionsAsync();
};
