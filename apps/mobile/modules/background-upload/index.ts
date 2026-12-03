// Uploads that continue while the app is in the background or has been killed:
// WorkManager on Android, a background URLSession on iOS.
import { requireNativeModule } from 'expo';
import type { BackgroundUpload } from '@/shared/model/services';

type Native = {
  enqueue: (id: string, url: string, fields: Record<string, string>, path: string) => Promise<void>;
  status: (id: string) => Promise<'pending' | 'succeeded' | 'failed' | 'unknown'>;
  cancel: (id: string) => Promise<void>;
};

const native = requireNativeModule<Native>('BackgroundUpload');

export const backgroundUpload: BackgroundUpload = {
  enqueue: (id, url, fields, path) => native.enqueue(id, url, fields, path),
  status: (id) => native.status(id),
  cancel: (id) => native.cancel(id),
};
