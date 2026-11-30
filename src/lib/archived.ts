import {ORPCError} from "@orpc/client";

/**
 * The server's refusal of a change to an archived (read-only) workspace carries
 * `data: {archived: true}`, so the app can recognise it (see router.tsx) in any language.
 */
export const ARCHIVED_ERROR_DATA = {archived: true} as const;

export const isArchivedError = (error: unknown) =>
  error instanceof ORPCError &&
  typeof error.data === "object" &&
  error.data !== null &&
  (error.data as {archived?: unknown}).archived === true;
