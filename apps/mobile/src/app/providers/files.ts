// Receipt photos waiting for upload, one folder per group so a revoked group leaves none.
import { Directory, File, Paths } from 'expo-file-system';
import type { Files } from '@/shared/model/services';

const root = () => new Directory(Paths.cache, 'receipts');
const drop = (target: File | Directory): void => {
  if (target.exists) target.delete();
};

export const files: Files = {
  keepReceipt: async (uri, groupId, receiptId) => {
    const folder = new Directory(root(), groupId);
    folder.create({ intermediates: true, idempotent: true });
    const target = new File(folder, `${receiptId}.jpg`);
    await new File(uri).move(target);
    return target.uri;
  },
  remove: async (path) => drop(new File(path)),
  removeGroup: async (groupId) => drop(new Directory(root(), groupId)),
  removeAll: async () => drop(root()),
};
