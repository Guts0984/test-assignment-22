import { toAppPath } from '@/app/deep-links/parse';
import { perfCommands } from '@/app/perf';

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  // Development client links are not app links.
  if (path.includes('expo-development-client')) return path;
  // Perf builds only; elsewhere this is a no-op and the link is an unknown one.
  return perfCommands.run(path) ?? toAppPath(path);
}
