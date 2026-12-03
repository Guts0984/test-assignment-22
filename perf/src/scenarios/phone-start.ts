// Processes 5, 1 and 2: first sync on a new install, cold start offline, opening the group.
import { setTimeout as delay } from 'node:timers/promises';
import { maestro } from '../device.ts';
import { launchTimes } from '../parse.ts';
import type { Metric } from '../report.ts';
import { flow, metric, ms, vars, type Context } from './context.ts';

/** Process 5. Leaves the phone signed in with the group, which every later process uses. */
export const firstSync = async (ctx: Context, runs: number): Promise<Metric[]> => {
  const { device, stack } = ctx;
  const times: number[] = [];
  const bytes: number[] = [];
  const memory: number[] = [];
  await stack.network(true);
  for (let i = 0; i < runs; i += 1) {
    device.install(ctx.apks.perf);
    device.clearLog();
    const since = stack.nginxMark();
    const sampler = device.sampleMemory(300);
    await maestro(flow(ctx, 'sign-in.yaml'), vars(ctx));
    const done = await device.waitFor((l) => l.name === 'first-sync', 120_000, 'first-sync');
    const peak = Math.max(0, ...(await sampler.stop()));
    // Responses as sent, after gzip: nginx counts the bytes it wrote.
    const pulls = stack
      .nginxAfter(since)
      .filter((e) => e.path === '/sync/pull' && e.status === 200);
    if (pulls.length === 0) throw new Error('perf: the first sync made no pull through nginx');
    const pulled = pulls.reduce((sum, e) => sum + e.bytes, 0);
    times.push(ms(done.fields));
    bytes.push(pulled / 1_000_000);
    memory.push(peak);
    ctx.log(`p5 run ${i + 1}: ${ms(done.fields)} ms, ${pulled} B, ${peak.toFixed(0)} MB`);
  }
  return [
    metric(5, 'First sync: ready', 'ms', 'max', 4_000, times),
    metric(5, 'First sync: server response (gzip)', 'MB', 'max', 1, bytes),
    metric(5, 'First sync: app memory (PSS peak)', 'MB', 'max', 250, memory),
  ];
};

/** Process 1: killed app, no network, data on the phone -> groups with balances on screen. */
export const coldStart = async (ctx: Context, runs: number): Promise<Metric> => {
  const { device, stack } = ctx;
  await stack.network(false);
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    device.stop();
    await delay(1_000);
    device.clearLog();
    device.launch();
    const ready = await device.waitFor((l) => l.name === 'groups-ready', 30_000, 'groups-ready');
    const [start] = launchTimes(device.logcat(), 'dev.kitty.app');
    if (start === undefined) throw new Error('perf: the launch is not in the device log');
    samples.push(ready.at - start);
  }
  ctx.log(`p1: ${samples.join(', ')} ms`);
  return metric(1, 'Cold start offline: groups with balances', 'ms', 'max', 1_500, samples);
};

/** Process 2: tap the 5 000-expense group offline -> its first screen. */
export const openGroup = async (ctx: Context, runs: number): Promise<Metric> => {
  const { device, stack } = ctx;
  await stack.network(false);
  device.clearLog();
  await maestro(flow(ctx, 'open-group.yaml'), vars(ctx, { TIMES: String(runs) }));
  const samples = device
    .lines()
    .filter((l) => l.name === 'group-open')
    .map((l) => ms(l.fields));
  ctx.log(`p2: ${samples.join(', ')} ms`);
  return metric(2, 'Open the big group offline: first screen', 'ms', 'max', 300, samples);
};
