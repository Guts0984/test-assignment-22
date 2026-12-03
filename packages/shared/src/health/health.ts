import { z } from 'zod';

export const healthSchema = z.object({ status: z.literal('ok'), service: z.string() }).strict();
export type Health = z.infer<typeof healthSchema>;

export const healthy = (service: string): Health => ({ status: 'ok', service });
