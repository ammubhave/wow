import {authClient} from "@/lib/auth-client";
import {AVATAR_SIDE, avatarUrl, MAX_AVATAR_BYTES} from "@/lib/avatar";
import {uploadImage} from "@/lib/upload-image";

/** The middle square of the picture, `AVATAR_SIDE` pixels a side, as WebP. */
async function squareAvatar(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const out = Math.min(AVATAR_SIDE, side);
  const canvas = new OffscreenCanvas(out, out);
  canvas
    .getContext("2d")
    ?.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      out,
      out
    );
  bitmap.close();
  const blob = await canvas.convertToBlob({type: "image/webp", quality: 0.9});
  return new File([blob], "avatar.webp", {type: blob.type});
}

/** Uploads `file` as your profile picture and points your account at it. */
export async function uploadAvatar(userId: string, file: File) {
  const square = await squareAvatar(file);
  const id = await uploadImage(square, fileId => avatarUrl(userId, fileId), {
    maxBytes: MAX_AVATAR_BYTES,
    maxSide: AVATAR_SIDE,
  });
  const {error} = await authClient.updateUser({image: avatarUrl(userId, id)});
  if (error) throw new Error(error.message);
}
