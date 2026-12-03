import { join } from 'node:path';
import type { Device } from '../device.ts';
import type { Stack } from '../stack.ts';
import type { Metric } from '../report.ts';

export type Context = {
  readonly device: Device;
  readonly stack: Stack;
  readonly root: string;
  readonly groupId: string;
  readonly groupName: string;
  readonly email: string;
  readonly password: string;
  readonly apks: { readonly perf: string; readonly size: string };
  readonly log: (line: string) => void;
};

export const flow = (ctx: Context, name: string): string => join(ctx.root, 'perf/flows', name);

export const vars = (ctx: Context, extra: Record<string, string> = {}) => ({
  APP_ID: 'dev.kitty.app',
  GROUP: ctx.groupName,
  EMAIL: ctx.email,
  PASSWORD: ctx.password,
  ...extra,
});

export const metric = (
  process: number,
  name: string,
  unit: string,
  kind: 'max' | 'min',
  budget: number,
  samples: readonly number[],
): Metric => ({ process, name, unit, kind, budget, samples });

export const ms = (fields: Readonly<Record<string, string>>): number => Number(fields.ms ?? NaN);
