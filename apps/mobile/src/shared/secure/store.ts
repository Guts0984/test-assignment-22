// Tokens live only in the Keychain / Keystore. Nothing here ever reaches SQLite or logs.
import * as SecureStore from 'expo-secure-store';

export type SecretKey = 'refreshToken' | 'deviceId' | 'pushToken' | 'pendingLogout';

export type SecretStore = {
  readonly get: (key: SecretKey) => Promise<string | null>;
  readonly set: (key: SecretKey, value: string) => Promise<void>;
  readonly remove: (key: SecretKey) => Promise<void>;
};

export const secureStore: SecretStore = {
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) =>
    SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    }),
  remove: (key) => SecureStore.deleteItemAsync(key),
};
