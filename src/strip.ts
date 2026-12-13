type EncodingReply = { id: number; blob?: Blob };
const pendingEncodes = new Map<number, (blob?: Blob) => void>();
let encodingWorker: Worker | undefined;
let workerUnavailable = false;
let nextEncodingId = 0;

function getEncodingWorker(): Worker | undefined {
  if (workerUnavailable || typeof Worker !== 'function') return;
  if (encodingWorker) return encodingWorker;
  try {
    encodingWorker = new Worker(new URL('./encode-worker.ts', import.meta.url), { type: 'module' });
    encodingWorker.addEventListener('message', ({ data }: MessageEvent<EncodingReply>) => {
      const complete = pendingEncodes.get(data.id);
      pendingEncodes.delete(data.id);
      complete?.(data.blob);
    });
    encodingWorker.addEventListener('error', () => {
      encodingWorker?.terminate();
      encodingWorker = undefined;
      workerUnavailable = true;
      for (const complete of pendingEncodes.values()) complete();
      pendingEncodes.clear();
    });
  } catch {
    workerUnavailable = true;
  }
  return encodingWorker;
}

export async function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    let jobId: number | undefined;
    const timeout = window.setTimeout(() => {
      if (jobId !== undefined) pendingEncodes.delete(jobId);
      reject(new Error('Image encoding timed out.'));
    }, 8_000);
    const finish = (blob: Blob | null): void => {
      window.clearTimeout(timeout);
      resolve(blob);
    };
    const encodeOnPage = (): void => {
      try {
        canvas.toBlob(finish, type, quality);
      } catch (error) {
        window.clearTimeout(timeout);
        reject(error);
      }
    };
    try {
      if (typeof OffscreenCanvas === 'function' && typeof OffscreenCanvas.prototype.convertToBlob === 'function') {
        const encoder = new OffscreenCanvas(canvas.width, canvas.height);
        const ctx = encoder.getContext('2d');
        if (ctx) {
          ctx.drawImage(canvas, 0, 0);
          const worker = getEncodingWorker();
          if (worker && typeof encoder.transferToImageBitmap === 'function') {
            const bitmap = encoder.transferToImageBitmap();
            jobId = ++nextEncodingId;
            pendingEncodes.set(jobId, blob => blob ? finish(blob) : encodeOnPage());
            try {
              worker.postMessage({ id: jobId, bitmap, type, quality }, [bitmap]);
              return;
            } catch {
              pendingEncodes.delete(jobId);
              bitmap.close();
              ctx.drawImage(canvas, 0, 0);
            }
          }
          void encoder.convertToBlob({ type, quality }).then(finish, encodeOnPage);
          return;
        }
      }
    } catch {
      // Some browsers expose OffscreenCanvas without a usable 2D context.
    }
    encodeOnPage();
  });
}

export function downloadStrip(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  downloadStripUrl(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function downloadStripUrl(url: string, name: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}
