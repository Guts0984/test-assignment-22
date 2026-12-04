// Turns outbox events into per-device deliveries, grouped into one open batch per
// (device, group). Safe on any number of workers, and a fixed number of statements for any
// number of events: the events, the missing batches, then the deliveries and the events done.
import { Prisma, type Db } from '@kitty/db/client';

type Event = { id: string; group_id: string; recipient_id: string; created_at: Date };

/** Every (event, device) still to deliver: current members' signed-in devices only. */
const pairs = (events: string): Prisma.Sql => Prisma.sql`pairs AS (
    SELECT e.id AS event_id, e.group_id, e.recipient_id, e.created_at, d.id AS device_id
      FROM jsonb_to_recordset(${events}::jsonb)
        AS e(id uuid, group_id uuid, recipient_id uuid, created_at timestamptz)
      JOIN devices d ON d.user_id = e.recipient_id
       AND d.push_token IS NOT NULL AND d.revoked_at IS NULL
      JOIN group_members m ON m.user_id = d.user_id
       AND m.group_id = e.group_id AND m.removed_at IS NULL
     WHERE NOT EXISTS (SELECT 1 FROM push_deliveries x
                        WHERE x.event_id = e.id AND x.device_id = d.id))`;

export const fanOut = (db: Db, now: Date, windowMs: number): Promise<number> =>
  db.$transaction(
    async (tx) => {
      const events = await tx.$queryRaw<Event[]>`
        SELECT id, group_id, recipient_id, created_at FROM notification_events
         WHERE fanned_out_at IS NULL ORDER BY created_at, id LIMIT 500
           FOR UPDATE SKIP LOCKED`;
      if (events.length === 0) return 0;
      const json = JSON.stringify(events);
      // A batch opens with its first event and stays open for the window.
      await tx.$executeRaw`WITH ${pairs(json)}
         INSERT INTO push_batches (device_id, user_id, group_id, due_at, status)
         SELECT DISTINCT ON (device_id, group_id) device_id, recipient_id, group_id,
                created_at + make_interval(secs => ${windowMs}::double precision / 1000), 'open'
           FROM pairs ORDER BY device_id, group_id, created_at
         ON CONFLICT (device_id, group_id) WHERE status = 'open' DO NOTHING`;
      // An event that came after its device's open window ended waits for the next batch:
      // it stays not fanned out until every one of its devices has a delivery.
      return tx.$executeRaw`WITH ${pairs(json)}, open_batches AS (
           SELECT b.id, b.device_id, b.group_id, b.due_at FROM push_batches b
            WHERE b.status = 'open'
              AND (b.device_id, b.group_id) IN (SELECT device_id, group_id FROM pairs)
              FOR UPDATE
         ), placed AS (
           INSERT INTO push_deliveries (event_id, device_id, batch_id)
           SELECT p.event_id, p.device_id, o.id FROM pairs p
             JOIN open_batches o ON o.device_id = p.device_id AND o.group_id = p.group_id
            WHERE p.created_at < o.due_at
           ON CONFLICT (event_id, device_id) DO NOTHING
           RETURNING event_id, device_id
         )
         UPDATE notification_events SET fanned_out_at = ${now}
          WHERE id IN (SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(${json}::jsonb) e)
            AND NOT EXISTS (
              SELECT 1 FROM pairs p
               WHERE p.event_id = notification_events.id
                 AND NOT EXISTS (SELECT 1 FROM placed x
                                  WHERE x.event_id = p.event_id AND x.device_id = p.device_id))`;
    },
    { timeout: 30_000 },
  );
