import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

declare global {
  interface Window {
    boothCamera: { deny: boolean; stallRear: boolean; requests: number; tracks: MediaStreamTrack[] };
    sharedStrip?: File;
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const camera = { deny: false, stallRear: false, requests: 0, tracks: [] as MediaStreamTrack[] };
    window.boothCamera = camera;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async ({ video }: MediaStreamConstraints) => {
        camera.requests++;
        if (camera.deny) throw new DOMException('Denied in test', 'NotAllowedError');
        const facingMode = typeof video === 'object' ? video.facingMode : undefined;
        const rear = typeof facingMode === 'object' && !Array.isArray(facingMode) && facingMode.exact === 'environment';
        if (rear && camera.stallRear) {
          await new Promise(resolve => setTimeout(resolve, 1500));
        }
        const frame = document.createElement('canvas');
        frame.width = 640;
        frame.height = 480;
        const ctx = frame.getContext('2d')!;
        const stream = frame.captureStream(24);
        const [track] = stream.getVideoTracks();
        camera.tracks.push(track);
        let color = 0;
        const timer = setInterval(() => {
          if (track.readyState === 'ended') {
            clearInterval(timer);
            return;
          }
          ctx.fillStyle = `hsl(${camera.requests * 83 + color++} 60% 50%)`;
          ctx.fillRect(0, 0, 640, 480);
        }, 40);
        return stream;
      },
    });
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
    Object.defineProperty(navigator, 'canShare', { value: () => true });
    Object.defineProperty(navigator, 'share', {
      value: async ({ files }: ShareData) => { window.sharedStrip = files?.[0]; },
    });
  });
});

async function expectLiveCamera(page: Page) {
  await expect(page.locator('#cameraStatus')).toHaveText('LIVE');
  await expect(page.locator('#shutter')).toBeEnabled();
}

test('camera permission denial can be retried and home releases the camera', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { window.boothCamera.deny = true; });
  await page.locator('#beginBooth').click();
  await expect(page.locator('#loadingErrorText')).toContainText('access was blocked');
  await page.evaluate(() => { window.boothCamera.deny = false; });
  await page.locator('#retryCamera').click();
  await expectLiveCamera(page);
  await page.locator('#boothApp [data-return-home]').click();
  await expect(page.locator('#welcomeScreen')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.boothCamera.tracks.every(track => track.readyState === 'ended'))).toBe(true);
});

test('a camera switch timeout restores the previous camera and releases a late stream', async ({ page }) => {
  await page.goto('/');
  await page.locator('#beginBooth').click();
  await expectLiveCamera(page);
  await page.evaluate(() => {
    window.boothCamera.stallRear = true;
    const realSetTimeout = window.setTimeout;
    window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay !== 8000) return realSetTimeout(callback, delay, ...args);
      window.setTimeout = realSetTimeout;
      return realSetTimeout(callback, 200, ...args);
    }) as typeof window.setTimeout;
  });
  await page.locator('#switchCamera').click();
  await expect(page.locator('#toast')).toContainText('Your previous camera is ready');
  await expectLiveCamera(page);
  await expect(page.locator('#switchCamera')).toHaveAccessibleName('Switch to rear camera');
  await expect.poll(() => page.evaluate(() => window.boothCamera.tracks.length)).toBe(3);
  await expect.poll(() => page.evaluate(() => window.boothCamera.tracks.filter(track => track.readyState === 'live').length)).toBe(1);
});

test('featured strips stay inside their cards after the photos are drawn', async ({ page }) => {
  await page.goto('/');
  await page.locator('#featuredLooks').scrollIntoViewIfNeeded();
  await expect(page.locator('#featuredLooks canvas[width="232"]')).toHaveCount(3);

  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const previews = await page.locator('.featured-look-art canvas').evaluateAll(canvases => {
      const button = document.querySelector('#beginBoothAgain')!.getBoundingClientRect();
      return canvases.map(canvas => {
        const strip = canvas.getBoundingClientRect();
        const pane = canvas.parentElement!.getBoundingClientRect();
        return strip.height > 0
          && strip.top >= pane.top && strip.bottom <= pane.bottom
          && strip.left >= pane.left && strip.right <= pane.right
          && pane.bottom < button.top;
      });
    });
    expect(previews, `featured strips at ${width}px`).toEqual([true, true, true]);
  }
});

test('a featured look works through cancel, retake, save, share and camera restart', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto('/');
  const hero = await page.locator('.sample-strip-photos').evaluate(strip => {
    const edge = strip.closest('.sample-printer-wrap')!.getBoundingClientRect().bottom;
    return [...strip.querySelectorAll('img')].filter(img => img.getBoundingClientRect().bottom <= edge - 32).length;
  });
  expect(hero).toBeGreaterThanOrEqual(2);
  await page.locator('#featuredLooks').scrollIntoViewIfNeeded();
  await expect(page.locator('#featuredLooks canvas[width="232"]')).toHaveCount(3);
  await page.getByRole('button', { name: /Soft Milk/ }).click();
  await expectLiveCamera(page);
  await page.locator('#settingsFocus').click();
  await expect(page.locator('#studioTemplateValue')).toHaveText('Modern');
  await expect(page.locator('#studioMoodValue')).toHaveText('Soft');
  await page.locator('#settingsFocus').click();
  await page.locator('#shutter').click();
  await page.getByRole('button', { name: 'Cancel session' }).click();
  await expect(page.locator('#status')).toContainText('Session canceled');

  await page.locator('#settingsFocus').click();
  await page.locator('.countdown-options label').filter({ hasText: 'Off' }).click();
  await page.locator('label').filter({ has: page.locator('[name=setupPhotoCount][value="2"]') }).click();
  await page.locator('label').filter({ has: page.locator('[name=setupShotInterval][value="1"]') }).click();
  await page.locator('#settingsFocus').click();
  await page.locator('#shutter').click();
  await expect(page.locator('#personalizeScreen')).toBeVisible();
  await page.locator('#previewShotDots [data-retake="0"]').click();
  await expect(page.locator('#personalizeStatus')).toHaveText('Photo 1 replaced.');
  await page.locator('#personalizeDone').click();
  await expect(page.locator('#printTitle')).toHaveText('Your keepsake is ready.');
  await expect(page.locator('#printStripImage')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const saving = page.waitForEvent('download');
  await page.locator('#printSave').click();
  const png = await readFile(await (await saving).path());
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  await page.locator('#printShare').click();
  const expectedHash = createHash('sha256').update(png).digest('hex');
  await expect.poll(() => page.evaluate(async () => {
    if (!window.sharedStrip) return null;
    const hash = await crypto.subtle.digest('SHA-256', await window.sharedStrip.arrayBuffer());
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  })).toBe(expectedHash);

  page.once('dialog', dialog => dialog.accept());
  await page.evaluate(() => { window.boothCamera.deny = true; });
  await page.locator('#printTakeAnother').click();
  await expect(page.locator('#cameraRecoveryMessage')).toContainText('access was blocked');
  await page.evaluate(() => { window.boothCamera.deny = false; });
  await page.locator('#retryStudioCamera').click();
  await expectLiveCamera(page);
  await expect(page.locator('#studioSlotButtons button:enabled')).toHaveCount(0);
  await page.locator('#boothApp [data-return-home]').click();
  await page.getByRole('button', { name: 'Try Midnight Film' }).click();
  await expectLiveCamera(page);
  await expect(page.locator('input[name=setupPhotoCount][value="4"]')).toBeChecked();
  await expect(page.locator('#studioTemplateValue')).toHaveText('Midnight');
  expect(errors).toEqual([]);
});
