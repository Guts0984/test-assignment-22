// Turns outbox events into per-device deliveries, grouped into one open batch per
// (device, group). Safe on any number of workers.
import type { Db, Tx } from '@kitty/db/client';

type Event = { id: string; group_id: string; recipient_id: string; created_at: Date };
type Batch = { id: string; due_at: Date };

const openBatch = async (tx: Tx, event: Event, deviceId: string): Promise<Batch | undefined> => {
  const rows = await tx.$queryRaw<Batch[]>`
    SELECT id, due_at FROM push_batches
     WHERE device_id = ${deviceId}::uuid AND group_id = ${event.group_id}::uuid
       AND status = 'open' FOR UPDATE`;
  return rows[0];
};

/** False when the device's open window ended before this event: it waits for the next one. */
const deliver = async (
  tx: Tx,
  event: Event,
  deviceId: string,
  windowMs: number,
): Promise<boolean> => {
  const done = await tx.pushDelivery.findUnique({
    where: { eventId_deviceId: { eventId: event.id, deviceId } },
  });
  if (done) return true;
  let batch = await openBatch(tx, event, deviceId);
  if (!batch) {
    await tx.$executeRaw`
      INSERT INTO push_batches (device_id, user_id, group_id, due_at, status)
      VALUES (${deviceId}::uuid, ${event.recipient_id}::uuid, ${event.group_id}::uuid,
              ${new Date(event.created_at.getTime() + windowMs)}, 'open')
      ON CONFLICT (device_id, group_id) WHERE status = 'open' DO NOTHING`;
    batch = await openBatch(tx, event, deviceId);
  }
  if (!batch || event.created_at >= batch.due_at) return false;
  await tx.$executeRaw`
    INSERT INTO push_deliveries (event_id, device_id, batch_id)
    VALUES (${event.id}::uuid, ${deviceId}::uuid, ${batch.id}::uuid)
    ON CONFLICT (event_id, device_id) DO NOTHING`;
  return true;
};

export const fanOut = (db: Db, now: Date, windowMs: number): Promise<number> =>
  db.$transaction(
    async (tx) => {
      const events = await tx.$queryRaw<Event[]>`
        SELECT id, group_id, recipient_id, created_at FROM notification_events
         WHERE fanned_out_at IS NULL ORDER BY created_at, id LIMIT 500
           FOR UPDATE SKIP LOCKED`;
      const done: string[] = [];
      for (const event of events) {
        // Only current members, only devices that are signed in right now.
        const devices = await tx.$queryRaw<{ id: string }[]>`
          SELECT d.id FROM devices d
            JOIN group_members m ON m.user_id = d.user_id
             AND m.group_id = ${event.group_id}::uuid AND m.removed_at IS NULL
           WHERE d.user_id = ${event.recipient_id}::uuid
             AND d.push_token IS NOT NULL AND d.revoked_at IS NULL
           ORDER BY d.id`;
        let complete = true;
        for (const device of devices) {
          complete = (await deliver(tx, event, device.id, windowMs)) && complete;
        }
        if (complete) done.push(event.id);
      }
      await tx.$executeRaw`
        UPDATE notification_events SET fanned_out_at = ${now}
         WHERE id = ANY(${done}::uuid[])`;
      return done.length;
    },
    { timeout: 30_000 },
  );
