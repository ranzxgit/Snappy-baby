type EncodeJob = { id: number; bitmap: ImageBitmap; type: string; quality?: number };

self.addEventListener('message', async ({ data }: MessageEvent<EncodeJob>) => {
  const { id, bitmap, type, quality } = data;
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image encoding is unavailable in this worker.');
    ctx.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type, quality });
    self.postMessage({ id, blob });
  } catch {
    self.postMessage({ id });
  } finally {
    bitmap.close();
  }
});
