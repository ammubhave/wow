import {z} from "zod";

/**
 * What someone says they're up to (the account menu's Status, like Slack's): an emoji and a short
 * message, and whether to show them as away (their avatar dims). None while they're active.
 */
export const presenceStatusSchema = z.object({
  emoji: z.string().min(1).max(16),
  text: z.string().max(80),
  away: z.boolean(),
});
export type PresenceStatus = z.infer<typeof presenceStatusSchema>;

/** A status as one comparable string (presence lists only re-render when someone's changes). */
export const statusKey = (status: PresenceStatus | null | undefined) =>
  status ? `${status.emoji}\u0000${status.text}\u0000${status.away}` : "";
