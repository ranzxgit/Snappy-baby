export async function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error('PNG export timed out.')), 8_000);
    try {
      canvas.toBlob((blob) => {
        window.clearTimeout(timeout);
        if (blob) resolve(blob);
        else reject(new Error('The photo strip could not be exported.'));
      }, 'image/png');
    } catch (error) {
      window.clearTimeout(timeout);
      reject(error);
    }
  });
}

export function downloadStrip(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
