import {toast} from "sonner";

import {m} from "@/paraglide/messages";

/** The image as a PNG (what the clipboard takes for images), whatever its own format. */
async function pngOf(src: string) {
  const blob = await (await fetch(src, {credentials: "include"})).blob();
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(png => (png ? resolve(png) : reject(new Error("No PNG"))), "image/png")
  );
}

/**
 * Reverse image search (sheet images, from their right-click menu; chat images, from the lightbox):
 * the images are private to the workspace, so Google can't fetch them by link. Instead the image goes on the clipboard and Google Images opens, where pasting searches with
 * it. (Both happen in the click itself, as browsers require: the clipboard takes the image's
 * promise.)
 */
export function searchImage(src: string) {
  window.open("https://images.google.com/", "_blank", "noopener,noreferrer");
  navigator.clipboard.write([new ClipboardItem({"image/png": pngOf(src)})]).then(
    () =>
      toast.success(m.core_lib_image_search_copied(), {
        description: m.core_lib_image_search_copied_desc(),
      }),
    () => toast.error(m.core_lib_image_search_copy_failed())
  );
}
