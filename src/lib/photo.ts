/**
 * Photos taken in the CRM (business cards, show-book pages) are shrunk on the phone
 * before upload: about 150-300 KB each, still sharp enough to read every word.
 */
export async function toJpeg(file: Blob, max = 1600, quality = 0.8): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("jpeg"))), "image/jpeg", quality));
}

/** Upload photos to the private "contact-files" storage. Returns the stored paths (empty if storage isn't set up yet). */
export async function uploadPhotos(folder: string, photos: Blob[]): Promise<{ paths: string[]; error?: string }> {
  const { createClient } = await import("@/lib/supabase/client");
  const supabase = createClient();
  const paths: string[] = [];
  let error: string | undefined;
  for (let i = 0; i < photos.length; i++) {
    try {
      const jpeg = await toJpeg(photos[i]);
      const path = `${folder}/${Date.now()}-${i + 1}.jpg`;
      const r = await supabase.storage.from("contact-files").upload(path, jpeg, { contentType: "image/jpeg" });
      if (r.error) error = r.error.message;
      else paths.push(path);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  return { paths, error };
}
