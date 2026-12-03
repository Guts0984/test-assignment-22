import { z } from 'zod';
import { call } from '@/shared/api/call';
import { invitesAccept, invitesCreate, invitesPreview } from '@/shared/api/generated/client';

const linkSchema = z.object({ url: z.string() });
const previewSchema = z.object({
  groupId: z.uuid(),
  groupName: z.string(),
  memberCount: z.number(),
  alreadyMember: z.boolean(),
});
export type InvitePreview = z.infer<typeof previewSchema>;

export const createInviteLink = async (groupId: string): Promise<string | undefined> => {
  const reply = await call(() => invitesCreate(groupId));
  return reply.ok ? linkSchema.safeParse(reply.value).data?.url : undefined;
};

export const previewInvite = async (code: string) => {
  const reply = await call(() => invitesPreview(code));
  if (!reply.ok) return reply;
  const parsed = previewSchema.safeParse(reply.value);
  return parsed.success
    ? { ok: true as const, value: parsed.data }
    : { ok: false as const, error: { status: 200, code: 'INTERNAL' } };
};

export const acceptInvite = (code: string) => call(() => invitesAccept(code));

export const inviteErrorText = (code: string): string =>
  code === 'NETWORK'
    ? 'You need a connection to join a group.'
    : code === 'INVITE_INVALID'
      ? 'This invite link is no longer valid.'
      : 'The invite could not be opened.';
