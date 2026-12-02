/**
 * Product analytics: the PostHog event each workspace procedure records when it succeeds (reads
 * record nothing). Properties describe what happened, never content: no puzzle names, answers or
 * messages.
 */
type Input = Record<string, unknown>;
type Describe = (input: Input) => Record<string, unknown>;

/** Which fields an update changed (by name only). */
const changedFields = (input: Input) =>
  Object.keys(input).filter(
    key => !["workspaceSlug", "id", "userId"].includes(key) && input[key] !== undefined
  );

const none: Describe = () => ({});

export const TRACKED_PROCEDURES: Record<string, [event: string, describe: Describe]> = {
  "puzzles.create": [
    "puzzle_created",
    input => ({
      isMeta: input.type === "meta-puzzle",
      hasLink: Boolean(input.link),
      tagCount: Array.isArray(input.tags) ? input.tags.length : 0,
    }),
  ],
  // Solving is its own event too ("puzzle_solved", from the handler: it knows the transition).
  "puzzles.update": [
    "puzzle_updated",
    input => ({fields: changedFields(input), status: input.status ?? undefined}),
  ],
  "puzzles.delete": ["puzzle_deleted", none],
  "puzzles.setContributor": [
    "puzzle_contribution_marked",
    input => ({contributed: input.contributed}),
  ],
  "rounds.create": ["round_created", none],
  "rounds.update": ["round_updated", input => ({fields: changedFields(input)})],
  "rounds.delete": ["round_deleted", none],
  "rounds.assignUnassignedPuzzles": ["round_puzzles_assigned", none],
  "workspaces.update": ["workspace_updated", input => ({fields: changedFields(input)})],
  "workspaces.leave": ["workspace_left", none],
  "workspaces.setGoogleFolderId": ["google_drive_configured", () => ({setting: "folder"})],
  "workspaces.setGoogleTemplateFileId": ["google_drive_configured", () => ({setting: "template"})],
  "workspaces.shareGoogleDriveFolderWithMembers": ["google_drive_folder_shared", none],
  "workspaces.customEmoji.add": ["custom_emoji_added", none],
  "workspaces.customEmoji.remove": ["custom_emoji_removed", none],
  "workspaces.members.remove": ["member_removed", none],
  "workspaces.invitations.send": [
    "invitations_sent",
    input => ({count: Array.isArray(input.emails) ? input.emails.length : 0}),
  ],
  "workspaces.invitations.resend": ["invitation_resent", none],
  "workspaces.invitations.cancel": ["invitation_canceled", none],
  "workspaces.members.updateRole": ["member_role_changed", input => ({role: input.role})],
  "workspaces.voice.setMuted": [
    "voice_member_muted",
    input => ({muted: input.muted, deafened: Boolean(input.deafened)}),
  ],
  "workspaces.voice.move": ["voice_member_moved", none],
  "workspaces.voice.disconnect": ["voice_member_disconnected", none],
  "workspaces.members.set": [
    "favorites_updated",
    input => ({count: Array.isArray(input.favoritePuzzleIds) ? input.favoritePuzzleIds.length : 0}),
  ],
  "workspaces.members.setTour": [
    "tour_progress",
    input => {
      const tour = (input.tour ?? {}) as {kind?: string; step?: string | null; status?: string};
      return {kind: tour.kind, step: tour.step ?? undefined, status: tour.status};
    },
  ],
  "workspaces.announce": ["announcement_sent", input => ({toDiscord: Boolean(input.channelId)})],
  "workspaces.discord.disconnect": ["discord_disconnected", none],
  "workspaces.setArchived": ["workspace_archived", input => ({archived: Boolean(input.archived)})],
  "workspaces.setTools": [
    "tools_chosen",
    input => ({sheets: input.sheetsTool, voice: input.voiceTool}),
  ],
};
