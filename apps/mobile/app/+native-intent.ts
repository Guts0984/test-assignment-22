import { toAppPath } from '@/app/deep-links/parse';

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  // Development client links are not app links.
  return path.includes('expo-development-client') ? path : toAppPath(path);
}
