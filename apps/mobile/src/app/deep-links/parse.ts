// Every link and push payload is untrusted. Only these shapes open a screen.
import { z } from 'zod';

const id = z.uuid();
const code = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** Returns the in-app path for a link, or "/" for anything unrecognised. */
export const toAppPath = (link: string): string => {
  const match = /^(?:kitty:\/\/\/?|https?:\/\/[^/]+\/|\/)?([^?#]*)/i.exec(link.trim());
  const parts = (match?.[1] ?? '').split('/').filter(Boolean);
  const [head, a, b, c] = parts;
  if ((head === 'invite' || head === 'i') && parts.length === 2 && code.safeParse(a).success) {
    return `/invite/${a}`;
  }
  if (head === 'group' && id.safeParse(a).success) {
    if (parts.length === 2) return `/group/${a}`;
    if (b === 'expense' && parts.length === 4 && id.safeParse(c).success) {
      return `/group/${a}/expense/${c}`;
    }
  }
  return '/';
};

const payload = z.object({ url: z.string().max(500) });

/** The push carries only a link. iOS simulator payloads may nest it under "body". */
export const pathFromNotification = (data: unknown): string | undefined => {
  const parsed = payload.or(z.object({ body: payload }).transform((v) => v.body)).safeParse(data);
  if (!parsed.success || !parsed.data.url.startsWith('kitty://')) return undefined;
  const path = toAppPath(parsed.data.url);
  return path === '/' ? undefined : path;
};
