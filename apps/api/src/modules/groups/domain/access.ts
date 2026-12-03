export type Membership = { readonly role: string; readonly removedAt: Date | null } | null;

/** Strangers get "not found" so ids reveal nothing; removed members learn they were removed. */
export const accessOf = (membership: Membership): 'owner' | 'member' | 'revoked' | 'unknown' => {
  if (!membership) return 'unknown';
  if (membership.removedAt) return 'revoked';
  return membership.role === 'owner' ? 'owner' : 'member';
};
