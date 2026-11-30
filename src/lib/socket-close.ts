/**
 * The close code a room sends when it cuts someone off because they're no longer in the workspace
 * (removed, left, or deleted their account). Clients don't reconnect after it: the room would only
 * refuse them. In the 4000s, which are the app's own; 4403 for "forbidden".
 */
export const REMOVED_CLOSE_CODE = 4403;
