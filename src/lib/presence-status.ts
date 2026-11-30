/** What someone says they're up to (the account menu's Status); none while they're active. */
export const PRESENCE_STATUSES = ["away", "break", "sleeping"] as const;
export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];
