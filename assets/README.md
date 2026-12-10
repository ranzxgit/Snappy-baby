The homepage sample strip uses these local WebP images in top-to-bottom order:

  strip1.webp
  strip2.webp
  strip3.webp
  strip4.webp

They were resized from the matching `strip1.jpg` through `strip4.jpg` files in
the project root. The originals are unchanged. Each WebP is 800 × 450 pixels;
the homepage crops them with `object-fit: cover` to the booth's 3:4 photo boxes.

To replace or reorder the sample, edit the `heroStripPhotos` array in
`src/main.ts` and keep the image files local in this folder.
