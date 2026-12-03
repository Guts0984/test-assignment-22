// Every request outcome as a value: screens never see a thrown network error.
import { errorResponseSchema } from '@kitty/shared/errors/codes';
import { err, ok, type Result } from '@kitty/shared/result';

export type ApiFailure = { readonly status: number; readonly code: string };

export const call = async <T>(
  request: () => Promise<{ data: unknown; status: number }>,
): Promise<Result<T, ApiFailure>> => {
  try {
    const { data, status } = await request();
    if (status >= 200 && status < 300) return ok(data as T);
    const parsed = errorResponseSchema.safeParse(data);
    return err({ status, code: parsed.success ? parsed.data.error.code : 'INTERNAL' });
  } catch {
    return err({ status: 0, code: 'NETWORK' });
  }
};
