// Processes 3, 4, 6, 7 and 8, and the golden vectors on Hermes.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { maestro } from '../device.ts';
import { jsFps, median } from '../parse.ts';
import type { Metric } from '../report.ts';
import { flow, metric, ms, vars, type Context } from './context.ts';

const openByLink = async (ctx: Context): Promise<void> => {
  ctx.device.link(`kitty://group/${ctx.groupId}`);
  await delay(3_000);
};

/** Process 3: fling the 5 000 rows to the end and back. */
export const scroll = async (ctx: Context): Promise<Metric[]> => {
  const { device } = ctx;
  await openByLink(ctx);
  device.clearLog();
  device.resetFrames();
  const started = Date.now();
  for (const [direction, edge] of [
    ['down', 'end'],
    ['up', 'top'],
  ] as const) {
    for (let round = 0; ; round += 1) {
      if (round > 60) throw new Error(`perf: the list never reached its ${edge}`);
      device.fling(direction, 10);
      if (device.lines().some((l) => l.name === 'list-edge' && l.fields.at === edge)) break;
    }
  }
  const seconds = (Date.now() - started) / 1000;
  const ui = device.frames();
  const lines = device.lines();
  const js = jsFps(lines, 0, Number.MAX_SAFE_INTEGER);
  // At most one frame per 60 Hz refresh: the emulator's display rate.
  const uiFps = Math.min(60, ui.frames / seconds);
  ctx.log(
    `p3: ${seconds.toFixed(1)} s, ${ui.frames} frames (${ui.jankyFrames} janky), JS ${js.fps?.toFixed(1)}`,
  );
  return [
    metric(3, 'Scroll 5 000: UI FPS (average)', 'fps', 'min', 55, [uiFps]),
    metric(
      3,
      'Scroll 5 000: JS FPS (average)',
      'fps',
      'min',
      50,
      js.fps === undefined ? [] : [js.fps],
    ),
    metric(3, 'Scroll 5 000: longest blank row', 'ms', 'max', 100, [js.blankMaxMs]),
  ];
};

/** Process 4: save an expense in the 5 000 group -> balances and who-pays-whom fresh. */
export const addExpense = async (ctx: Context, runs: number): Promise<Metric> => {
  const { device } = ctx;
  device.stop();
  device.launch();
  device.clearLog();
  await maestro(flow(ctx, 'add-expense.yaml'), vars(ctx, { TIMES: String(runs) }));
  const samples = device
    .lines()
    .filter((l) => l.name === 'balances-update')
    .map((l) => ms(l.fields));
  ctx.log(`p4: ${samples.join(', ')} ms`);
  return metric(4, 'Add expense: balances and who-pays-whom', 'ms', 'max', 50, samples);
};

/**
 * Process 6: 500 changes made offline, then the network comes back. The phone's own network is
 * cut (airplane mode), so it hears that the network is back as a real phone does; the clock
 * starts when airplane mode is switched off, so the OS reconnecting counts against the app.
 */
export const catchUp = async (ctx: Context, runs: number): Promise<Metric[]> => {
  const { device, stack } = ctx;
  await stack.network(true);
  const times: number[] = [];
  const requests: number[] = [];
  const fps: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    device.airplane(true);
    device.clearLog();
    device.link(`kitty://perf/offline-changes?group=${ctx.groupId}&n=500`);
    await device
      .waitFor((l) => l.name === 'offline-created', 180_000, 'offline-created')
      .catch((error: unknown) => {
        device.airplane(false);
        throw error;
      });
    const since = stack.nginxMark();
    device.note('net-up');
    device.airplane(false);
    const up = await device.waitFor((l) => l.name === 'net-up', 10_000, 'net-up');
    const done = await device.waitFor((l) => l.name === 'outbox-empty', 120_000, 'outbox-empty');
    const pushes = stack.nginxAfter(since).filter((e) => e.path === '/sync/push').length;
    if (pushes === 0) throw new Error('perf: the catch-up made no push through nginx');
    const js = jsFps(device.lines(), up.at, done.at);
    times.push(done.at - up.at);
    requests.push(pushes);
    if (js.fps !== undefined) fps.push(js.fps);
    ctx.log(`p6 run ${i + 1}: ${done.at - up.at} ms, ${pushes} pushes, JS ${js.fps?.toFixed(1)}`);
  }
  return [
    metric(6, 'Catch up 500 offline changes: all sent', 'ms', 'max', 5_000, times),
    metric(6, 'Catch up: HTTP requests', 'requests', 'max', 5, requests),
    metric(6, 'Catch up: JS FPS (average)', 'fps', 'min', 50, fps),
  ];
};

/** Process 7: a 12 MP photo -> compressed and handed to the uploader. */
export const receipt = async (ctx: Context, runs: number): Promise<Metric[]> => {
  const { device, stack } = ctx;
  const photo = join(ctx.root, 'perf/results/tmp/photo-12mp.jpg');
  if (!existsSync(photo)) {
    // A 4000x3000 photo-like image (smooth noise compresses like a real photo).
    execFileSync('magick', [
      '-seed',
      '12',
      '-size',
      '4000x3000',
      'plasma:fractal',
      '-quality',
      '92',
      photo,
    ]);
  }
  const remote = '/sdcard/Android/data/dev.kitty.app/files/perf-12mp.jpg';
  device.push(photo, remote);
  await stack.network(true);
  await openByLink(ctx);
  const times: number[] = [];
  const frames: number[] = [];
  const memory: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    device.clearLog();
    device.resetFrames();
    const before = median([device.pss() ?? 0, device.pss() ?? 0, device.pss() ?? 0]);
    const sampler = device.sampleMemory(150);
    device.link(
      `kitty://perf/receipt?group=${ctx.groupId}&file=${encodeURIComponent(`file://${remote}`)}`,
    );
    const done = await device.waitFor((l) => l.name === 'receipt', 60_000, 'receipt');
    const peak = Math.max(before, ...(await sampler.stop()));
    const js = jsFps(device.lines(), 0, done.at);
    times.push(ms(done.fields));
    frames.push(Math.max(device.frames().maxFrameMs, js.maxGapMs));
    memory.push(peak - before);
    ctx.log(
      `p7 run ${i + 1}: ${ms(done.fields)} ms, frame ${frames.at(-1)} ms, +${(peak - before).toFixed(0)} MB`,
    );
    await delay(2_000);
  }
  return [
    metric(7, 'Receipt 12 MP: compressed, upload started', 'ms', 'max', 1_000, times),
    metric(7, 'Receipt: longest frame (UI or JS)', 'ms', 'max', 100, frames),
    metric(7, 'Receipt: memory above the start', 'MB', 'max', 80, memory),
  ];
};

/** Process 8: 10 minutes of open -> add -> back; memory must not grow by more than 20 %. */
export const leaks = async (ctx: Context, minutes: number): Promise<Metric> => {
  const { device, stack } = ctx;
  await stack.network(true);
  device.stop();
  device.launch();
  const sampler = device.sampleMemory(10_000);
  const end = Date.now() + minutes * 60_000;
  while (Date.now() < end) await maestro(flow(ctx, 'leak-loop.yaml'), vars(ctx, { TIMES: '5' }));
  const samples = await sampler.stop();
  const perMinute = Math.max(1, Math.round(samples.length / minutes));
  const first = median(samples.slice(0, perMinute));
  const last = median(samples.slice(-perMinute));
  const growth = ((last - first) / first) * 100;
  ctx.log(`p8: minute 1 ${first.toFixed(0)} MB, last minute ${last.toFixed(0)} MB`);
  return metric(8, `Leaks: memory growth over ${minutes} min`, '%', 'max', 20, [growth]);
};

/** Phone = server on Hermes: the golden vectors in the release build. */
export const goldenOnHermes = async (ctx: Context): Promise<number> => {
  ctx.device.clearLog();
  ctx.device.link('kitty://perf/golden');
  const line = await ctx.device.waitFor((l) => l.name === 'golden', 60_000, 'golden');
  if (line.fields.ok === undefined)
    throw new Error(`perf: golden vectors failed on Hermes: ${line.fields.failed}`);
  return Number(line.fields.ok);
};
