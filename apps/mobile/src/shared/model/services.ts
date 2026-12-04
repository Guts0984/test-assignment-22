// What screens and features may use. Built once in the app layer, faked in tests.
import { createContext, useContext, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session } from '../api/session';
import type { AppDb } from '../db/port';
import type { SecretStore } from '../secure/store';
import type { SyncController } from '../sync/controller';

export type User = { readonly userId: string; readonly displayName: string };

export type BackgroundUpload = {
  readonly enqueue: (
    id: string,
    url: string,
    fields: Record<string, string>,
    path: string,
  ) => Promise<void>;
  readonly status: (id: string) => Promise<'pending' | 'succeeded' | 'failed' | 'unknown'>;
  readonly cancel: (id: string) => Promise<void>;
};

export type Files = {
  /** Moves a prepared photo into this group's cache folder and returns its path. */
  readonly keepReceipt: (uri: string, groupId: string, receiptId: string) => Promise<string>;
  readonly remove: (path: string) => Promise<void>;
  readonly removeGroup: (groupId: string) => Promise<void>;
  readonly removeAll: () => Promise<void>;
};

export type PushRegistration = {
  /** Removes this app's notifications from the shade. Works without a network. */
  readonly clearShown: () => Promise<void>;
};

export type UserStore = {
  readonly get: () => User | undefined;
  readonly set: (user: User | undefined) => void;
  readonly subscribe: (listener: () => void) => () => void;
};

export const createUserStore = (initial?: User): UserStore => {
  let user = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => user,
    set: (next) => {
      user = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
};

export type Services = {
  readonly db: AppDb;
  readonly secrets: SecretStore;
  readonly session: Session;
  readonly sync: SyncController;
  readonly user: UserStore;
  readonly uploads: BackgroundUpload;
  readonly files: Files;
  readonly push: PushRegistration;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly platform: 'ios' | 'android';
};

const Context = createContext<Services | undefined>(undefined);
export const ServicesProvider = Context.Provider;

export const useServices = (): Services => {
  const services = useContext(Context);
  if (!services) throw new Error('ServicesProvider is missing');
  return services;
};

export const useUser = (): User | undefined => {
  const { user } = useServices();
  return useSyncExternalStore(user.subscribe, user.get, user.get);
};

export const useSyncStatus = () => {
  const { sync } = useServices();
  return useSyncExternalStore(sync.subscribe, sync.status, sync.status);
};

/** Reads from SQLite only. Results are refreshed whenever the database changes. */
export const useLocalQuery = <T>(key: readonly unknown[], read: (db: AppDb) => Promise<T>) => {
  const { db } = useServices();
  return useQuery({ queryKey: key, queryFn: () => read(db) });
};

/** Forgets a local query, for a screen that is closing: no write reads it again meanwhile. */
export const useDropLocalQuery = () => {
  const client = useQueryClient();
  return (key: readonly unknown[]): void => client.removeQueries({ queryKey: key, exact: true });
};
