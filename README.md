
<p align="center">
  <a href="https://snappy-baby.vercel.app/">
    <img width="457" height="115" alt="Snappy Baby" src="https://github.com/user-attachments/assets/79109c86-8180-43db-ab4d-ffdc1ec59e54" />
  </a>
</p>

# 📸 Snappy Baby📷

A Korean-inspired photo booth you can use right in your browser. Take a solo strip or squeeze in with friends, then customize your print.

**[Open the live photo booth here →](https://snappy-baby.vercel.app/)**

Works on phones and computers with a camera. No account or installation needed.

## How it works

1. Open the booth and allow camera access.
2. Choose 2 or 4 shots, set your countdown and the time between shots, then pick a template and mood.
3. Press **Start** and pose. You can retake an individual shot before finishing.
4. Personalize your strip, watch it print on screen, then choose **Save Photo** or **Share Photo**.

## Program overview

Snappy Baby is a client-side TypeScript app built with Vite. It captures camera frames with the browser's MediaDevices API and uses Canvas 2D to compose the strip from the selected template, filter, and caption.

```text
Camera permission → Countdown → Capture 2 or 4 photos
    → Customize and preview → Render PNG → Save or share

src/main.ts           Session flow and interface
src/camera.ts         Camera access and stream lifecycle
src/filters.ts        Photo moods and filter definitions
src/print-design.ts   Strip templates and canvas rendering
src/strip.ts          PNG encoding and download helpers
```

The Done screen, Save, and Share use the same encoded PNG. A Web Worker handles encoding when supported, with a browser canvas fallback.

## Privacy

Photos are processed in your browser. Snappy Baby does not upload them to a server. If you share a strip, your browser or device sends it to the destination you choose.

## Quality checks

GitHub Actions runs the production build and Playwright browser tests. The tests cover camera recovery, capture, retakes, and saving and sharing a strip.

## License and credits

The project is listed as MIT. Sample illustrations by Pablo Stanley from [Open Doodles](https://www.opendoodles.com/about) (CC0).
