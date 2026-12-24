/** A phone photo is 3-12 MB; about 2,200 pixels is all the reader needs. Falls back to the original when the browser can't open it. */
export async function shrinkPhoto(file: File): Promise<Blob> {
    if (file.size < 1_200_000) return file;
    try {
        const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
        const k = Math.min(1, 2200 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
        const out = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.85));
        return out && out.size < file.size ? out : file;
    } catch { return file; }
}
