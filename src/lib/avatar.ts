/**
 * Your own profile picture, uploaded from the profile page: stored in R2 under
 * `avatars/<userId>/<sha256>` and served from /api/users/<userId>/avatar/<sha256>. Without one,
 * avatars fall back to Gravatar (see userAvatarSrc).
 */

/** Pictures are cropped square and shrunk to this many pixels a side before upload. */
export const AVATAR_SIDE = 256;
/** The most a stored picture may weigh. A 256px WebP is a small fraction of this. */
export const MAX_AVATAR_BYTES = 512 * 1024;

export const avatarKeyPrefix = (userId: string) => `avatars/${userId}/`;
export const avatarUrl = (userId: string, fileId: string) =>
  `/api/users/${encodeURIComponent(userId)}/avatar/${fileId}`;

/** The id of the picture `image` points at, when it's one uploaded by `userId`. */
export function uploadedAvatarId(userId: string, image: string | null | undefined) {
  const prefix = avatarUrl(userId, "");
  return image?.startsWith(prefix) ? image.slice(prefix.length) : null;
}
