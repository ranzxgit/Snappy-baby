import type { PhotoBox } from './types';

export const CAPTION_DEFAULT = 'Snappy Baby';
export const CAPTION_LIMIT = 24;
export const PHOTO_LABEL_LIMIT = 28;
export const HEADER_LIMIT = 24;
export const PREVIEW_WIDTH = 640;
const EXPORT_WIDTH = 1120;
const EXPORT_HEIGHT = 4480;

const baseLayout = { side: .073, top: .105, gap: .061, footer: .368, corner: .04, slotCorner: .032, photoRatio: 1.267 };
const headingFont = '"Bricolage Grotesque"';
const bodyFont = '"IBM Plex Sans"';
const printSans = { font: '"Print Jost"', weight: 400 } as const;
const classicCaption = { font: headingFont, style: 'center', size: .09, spacing: 0, dot: true } as const;
const brandAccent = '#a3483d';

type PrintFont = { font: string; weight?: number; fallback?: string };
type CaptionStyle = PrintFont & {
  style: 'center' | 'stacked' | 'uppercase' | 'lowercase';
  size: number; spacing: number; dot: boolean; maxWidth?: number; position?: number;
};
export type PrintText = { caption: string; date: string; label: string; header: string };
export type PrintTemplate = {
  id: string; name: string; groupStart?: string; frame: 'classic' | 'modern' | 'film';
  layout: typeof baseLayout & { gridColumns?: number; grid?: boolean };
  paper: string; border: string; ink: string; accent: string; caption: CaptionStyle;
  trim?: boolean; compactFooter?: boolean; footerDots?: boolean;
  artwork?: (ctx: CanvasRenderingContext2D, template: PrintTemplate, layout: StripGeometry) => void;
  header?: PrintFont & { text: string; size: number; spacing: number };
  photoLabel?: { text: string; band: number; size: number };
};

// Group labels mark a break in both pickers. Every template uses the same renderer.
export const TEMPLATES: readonly PrintTemplate[] = [
  { id: 'classic', name: 'Classic', groupStart: 'Core templates', frame: 'classic', layout: baseLayout, paper: '#fffefa', border: '#ddd8ce', ink: '#292a2b', accent: brandAccent, caption: classicCaption },
  { id: 'minimal', name: 'Modern', frame: 'modern', layout: { ...baseLayout, corner: .06, slotCorner: .055 }, paper: '#faf7ed', border: '#e7e0d2', ink: '#292a2b', accent: brandAccent, caption: { font: headingFont, style: 'stacked', size: .091, spacing: 0, dot: false } },
  { id: 'film', name: 'Film', frame: 'film', layout: { ...baseLayout, side: .14, gap: .117, corner: .018, slotCorner: .018 }, paper: '#171716', border: '#333230', ink: '#fbf9f4', accent: brandAccent, caption: { font: headingFont, style: 'uppercase', size: .052, spacing: .11, dot: true } },
  { id: 'classic-black', name: 'Classic Black', frame: 'classic', layout: { side: .038, top: .038, gap: .026, footer: .24, corner: 0, slotCorner: 0, photoRatio: .724 }, paper: '#080808', border: '#080808', ink: '#fffefa', accent: '#fffefa', caption: { ...classicCaption, dot: false }, compactFooter: true },
  { id: 'christmas-party', name: 'Christmas Party', groupStart: 'Occasions', frame: 'classic', layout: baseLayout, paper: '#e6eee4', border: '#30624c', ink: '#234c3b', accent: '#97564b', caption: classicCaption, trim: true },
  { id: 'birthday-party', name: 'Birthday Party', frame: 'classic', layout: baseLayout, paper: '#f9e4ef', border: '#b75b90', ink: '#662852', accent: '#a04778', caption: classicCaption, trim: true },
  { id: 'wedding', name: 'Wedding', frame: 'classic', layout: baseLayout, paper: '#fff3dc', border: '#b28d54', ink: '#59442b', accent: '#8c6742', caption: classicCaption, trim: true },
  { id: 'graduation', name: 'Graduation', frame: 'classic', layout: baseLayout, paper: '#e5ebf7', border: '#3e5285', ink: '#252f54', accent: '#3e5285', caption: classicCaption, trim: true },
  { id: 'valentine', name: 'Valentine', frame: 'classic', layout: { side: .038, top: .028, gap: .012, footer: .24, corner: 0, slotCorner: 0, photoRatio: .75 }, paper: '#f4cfd3', border: '#f4cfd3', ink: '#4a3035', accent: '#4a3035', caption: { ...classicCaption, dot: false }, compactFooter: true, photoLabel: { text: 'be my valentine?', band: .104, size: .065 } },
  {
    id: 'midnight', name: 'Midnight', groupStart: 'Designed frames', frame: 'classic',
    layout: { side: .121, top: .132, gap: .092, footer: .54, corner: 0, slotCorner: 0, photoRatio: .77 },
    paper: '#1f2a44', border: '#f2ede0', ink: '#f2ede0', accent: '#f2ede0',
    caption: { ...printSans, style: 'uppercase', size: .071, spacing: .14, dot: false, maxWidth: .57, position: .39 },
    artwork: drawMidnightLines, footerDots: true,
  },
  {
    id: 'cloudy', name: 'Cloudy', frame: 'classic',
    layout: { side: .095, top: .152, gap: .066, footer: .232, corner: 0, slotCorner: 0, photoRatio: 1.024 },
    paper: '#d9e8f5', border: '#ffffff', ink: '#4a6684', accent: '#ffffff',
    caption: { font: '"Print Nunito"', style: 'lowercase', size: .063, spacing: 0, dot: false, maxWidth: .36 },
    artwork: drawClouds,
  },
  {
    id: 'doodle', name: 'Doodle', frame: 'classic',
    layout: { side: .103, top: .216, gap: .079, footer: .35, corner: 0, slotCorner: 0, photoRatio: .95 },
    paper: '#ffffff', border: '#2a2b2d', ink: '#2a2b2d', accent: '#f2c94c',
    caption: { font: '"Print Patrick Hand"', weight: 400, fallback: 'cursive', style: 'center', size: .12, spacing: 0, dot: false, maxWidth: .53, position: .43 },
    artwork: drawDoodleFrame,
  },
  {
    id: 'checker', name: 'Checker', frame: 'classic',
    layout: { side: .111, top: .111, gap: .08, footer: .47, corner: 0, slotCorner: 0, photoRatio: .887, gridColumns: 36 },
    paper: '#f5f2e8', border: '#111111', ink: '#111111', accent: '#111111',
    caption: { font: '"Print Anton"', weight: 400, fallback: 'Impact, sans-serif', style: 'uppercase', size: .132, spacing: .012, dot: false, maxWidth: .68 },
    artwork: drawCheckerRing,
  },
  {
    id: 'magazine', name: 'Magazine', frame: 'classic',
    layout: { side: .08, top: .175, gap: .083, footer: .325, corner: 0, slotCorner: 0, photoRatio: .898 },
    paper: '#faf9f5', border: '#e2ded3', ink: '#1a1a1a', accent: '#1a1a1a',
    caption: { font: '"Print Playfair Display"', weight: 400, fallback: 'Georgia, serif', style: 'center', size: .123, spacing: -.035, dot: false, maxWidth: .63 },
    header: { ...printSans, text: 'ISSUE NO. 01', size: .046, spacing: .035 }, artwork: drawMagazineRules,
  },
];
export type DecodedPhoto = HTMLImageElement | ImageBitmap;
type PrintPhoto = DecodedPhoto | HTMLCanvasElement;

export function localPrintDate(date: Date): string {
  return [date.getDate(), date.getMonth() + 1, date.getFullYear()].map(value => String(value).padStart(2, '0')).join('.');
}

const fontLoads = new Map<string, Promise<void> | true>();

function fontSpec(style: PrintFont, size: number): string {
  return `${style.weight ?? 700} ${size}px ${style.font}, ${style.fallback ?? 'sans-serif'}`;
}

export function loadPrintFonts(template: PrintTemplate): Promise<void[]> | undefined {
  const faces = [fontSpec(template.caption, 48), `500 20px ${bodyFont}`];
  if (template.header) faces.push(fontSpec(template.header, 48));
  const pending = faces.flatMap(face => {
    const cached = fontLoads.get(face);
    if (cached === true) return [];
    if (cached) return [cached];
    // Palette tiles use artwork only. Actual strips wait for their selected face.
    const ready = document.fonts.load(face, 'Snappy Baby ISSUE NO. 01').catch(() => [])
      .then(() => { fontLoads.set(face, true); });
    fontLoads.set(face, ready);
    return [ready];
  });
  return pending.length ? Promise.all(pending) : undefined;
}

function geometry(template: PrintTemplate, count: number, requestedWidth: number, { caption, date, label }: PrintText) {
  const { layout } = template;
  const columns = layout.gridColumns;
  const cell = columns ? Math.max(1, Math.floor(requestedWidth / columns)) : 0;
  const width = columns ? columns * cell : requestedWidth;
  const side = Math.round(width * layout.side);
  const top = Math.round(width * layout.top);
  const gap = Math.round(width * layout.gap);
  const footer = template.compactFooter && !caption && !date ? side : Math.round(width * layout.footer);
  const labelHeight = label && template.photoLabel ? Math.round(width * template.photoLabel.band) : 0;
  const across = layout.grid && count === 4 ? 2 : 1;
  const rows = count / across;
  const slotWidth = Math.floor((width - 2 * side - (across - 1) * gap) / across);
  const slotHeight = Math.round(slotWidth / layout.photoRatio);
  const boxes = Array.from({ length: count }, (_, index) => ({
    x: side + index % across * (slotWidth + gap),
    y: top + labelHeight + Math.floor(index / across) * (slotHeight + gap + labelHeight),
    w: slotWidth, h: slotHeight,
  }));
  const photoBottom = top + rows * (slotHeight + labelHeight) + Math.max(0, rows - 1) * gap;
  const desiredHeight = photoBottom + footer;
  const height = cell ? Math.round(desiredHeight / cell) * cell : desiredHeight;
  return { boxes, width, height, top, photoBottom, footer: height - photoBottom, labelHeight, cell, radius: width * layout.slotCorner };
}
type StripGeometry = ReturnType<typeof geometry>;

export function printExportWidth(template: PrintTemplate, count: number, text: PrintText): number {
  const { width, height } = geometry(template, count, EXPORT_WIDTH, text);
  if (height <= EXPORT_HEIGHT) return width;
  const { gridColumns } = template.layout;
  let capped = Math.floor(width * (EXPORT_HEIGHT - 8) / height);
  if (gridColumns) capped -= capped % gridColumns;
  while (geometry(template, count, capped, text).height > EXPORT_HEIGHT) capped -= gridColumns ?? 1;
  return capped;
}

export function drawCover(ctx: CanvasRenderingContext2D, image: PrintPhoto, { x, y, w, h }: PhotoBox): void {
  const sourceWidth = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const sourceHeight = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  const scale = Math.max(w / sourceWidth, h / sourceHeight);
  const sourceW = w / scale;
  const sourceH = h / scale;
  ctx.drawImage(image, (sourceWidth - sourceW) / 2, (sourceHeight - sourceH) / 2, sourceW, sourceH, x, y, w, h);
}

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function drawPaper(ctx: CanvasRenderingContext2D, template: PrintTemplate, w: number, h: number): void {
  rounded(ctx, 0, 0, w, h, w * template.layout.corner);
  ctx.fillStyle = template.paper;
  ctx.fill();
  if (template.trim) {
    const inset = w * .022;
    rounded(ctx, inset, inset, w - 2 * inset, h - 2 * inset, w * .02);
    ctx.strokeStyle = template.border;
    ctx.lineWidth = w * .014;
    ctx.stroke();
  }
  if (template.frame === 'film') {
    const holeWidth = w * .025;
    ctx.fillStyle = '#fffefa';
    ctx.beginPath();
    for (let y = w * .07; y < h - w * .07; y += w * .07) {
      ctx.roundRect(w * .057, y, holeWidth, w * .035, w * .006);
      ctx.roundRect(w * .918, y, holeWidth, w * .035, w * .006);
    }
    ctx.fill();
  }
}

function drawMidnightLines(ctx: CanvasRenderingContext2D, template: PrintTemplate, { width, height }: StripGeometry): void {
  const lines = new Path2D();
  for (const fraction of [.043, .051]) {
    const inset = width * fraction;
    lines.rect(inset, inset, width - 2 * inset, height - 2 * inset);
  }
  ctx.strokeStyle = template.border;
  ctx.lineWidth = width * .0024;
  ctx.stroke(lines);
}

let cloudShape: Path2D | undefined;
const topClouds = [[-.025, .029, .2], [.199, .087, .155], [.57, -.035, .185], [.84, .05, .20]];
const bottomClouds = [[-.05, .045, .195], [.14, .176, .185], [.69, .011, .177], [.852, .105, .20]];

function drawClouds(ctx: CanvasRenderingContext2D, template: PrintTemplate, { width, height, top, photoBottom }: StripGeometry): void {
  cloudShape ??= new Path2D('M .08 .43 C -.035 .41 -.03 .25 .11 .24 C .14 .11 .27 .09 .34 .13 C .41 -.035 .64 -.04 .72 .16 C .84 .09 .93 .17 .93 .25 C 1.05 .28 1.02 .43 .91 .43 Z');
  function band(clouds: number[][], start: number, min: number, max: number): void {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, min, width, max - min);
    ctx.clip();
    ctx.fillStyle = template.accent;
    for (const [x, y, size] of clouds) {
      ctx.save();
      ctx.translate(x * width, start + y * width);
      ctx.scale(size * width, size * width);
      ctx.fill(cloudShape!);
      ctx.restore();
    }
    ctx.restore();
  }
  const clearance = .01 * width;
  band(topClouds, 0, 0, top - clearance);
  band(bottomClouds, photoBottom, photoBottom + clearance, height);
}

function wavyBorder(width: number, height: number): Path2D {
  const inset = width * .039;
  const points = [[inset, inset]];
  let seed = 237587;
  function edge(x: number, y: number, dx: number, dy: number, steps: number): void {
    for (let i = 1; i < steps; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const drift = (i % 2 ? 1 : -1) * (.004 + seed / 2 ** 32 * .008) * width;
      points.push([x + dx * i / steps + (dx === 0 ? drift : 0), y + dy * i / steps + (dy === 0 ? drift : 0)]);
    }
    points.push([x + dx, y + dy]);
  }
  const across = width - 2 * inset, down = height - 2 * inset;
  const steps = Math.round(down / (width * .19));
  edge(inset, inset, across, 0, 10);
  edge(width - inset, inset, 0, down, steps);
  edge(width - inset, height - inset, -across, 0, 10);
  edge(inset, height - inset, 0, -down, steps);
  points.pop();
  const last = points[points.length - 1], first = points[0];
  const border = new Path2D();
  border.moveTo((last[0] + first[0]) / 2, (last[1] + first[1]) / 2);
  points.forEach(([x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length];
    border.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
  });
  border.closePath();
  return border;
}

type Doodle = readonly [shape: 'star' | 'sparkle' | 'heart', x: number, y: number, size: number, turn: number];
const doodlesTop: readonly Doodle[] = [
  ['star', .113, .129, .074, -.21], ['sparkle', .196, .092, .035, .12], ['sparkle', .077, .178, .027, .04],
  ['sparkle', .798, .113, .038, -.11], ['heart', .886, .125, .067, .30], ['star', .924, .175, .027, .19],
];
const doodlesBottom: readonly Doodle[] = [
  ['sparkle', .094, .103, .039, -.04], ['star', .125, .206, .072, .19], ['sparkle', .195, .244, .032, -.08],
  ['star', .884, .098, .069, -.27], ['sparkle', .923, .176, .030, .18], ['heart', .852, .233, .052, .26],
];
let doodleShapes: Record<Doodle[0], Path2D> | undefined;

function drawDoodleFrame(ctx: CanvasRenderingContext2D, template: PrintTemplate, { width, height, photoBottom }: StripGeometry): void {
  doodleShapes ??= {
    star: new Path2D('M 0 -.52 L .14 -.17 .52 -.18 .25 .10 .33 .46 0 .28 -.32 .47 -.24 .10 -.5 -.14 -.14 -.19 Z'),
    sparkle: new Path2D('M 0 -.56 Q .1 -.14 .43 0 Q .11 .08 0 .55 Q -.1 .14 -.43 0 Q -.1 -.14 0 -.56 Z'),
    heart: new Path2D('M 0 .51 C -.11 .35 -.47 .07 -.48 -.17 C -.49 -.48 -.13 -.55 0 -.26 C .14 -.56 .51 -.47 .5 -.18 C .5 .1 .23 .32 0 .51 Z'),
  };
  const shapes = doodleShapes;
  ctx.save();
  ctx.strokeStyle = template.border;
  ctx.lineWidth = width * .006;
  ctx.lineJoin = 'round';
  ctx.stroke(wavyBorder(width, height));
  ctx.fillStyle = template.accent;
  const band = (doodles: readonly Doodle[], base: number) => {
    for (const [shape, x, y, size, turn] of doodles) {
      ctx.save();
      ctx.translate(x * width, base + y * width);
      ctx.rotate(turn);
      ctx.scale(size * width, size * width);
      ctx.lineWidth = .058;
      ctx.fill(shapes[shape]);
      ctx.stroke(shapes[shape]);
      ctx.restore();
    }
  };
  band(doodlesTop, 0);
  band(doodlesBottom, photoBottom);
  ctx.restore();
}

function drawCheckerRing(ctx: CanvasRenderingContext2D, template: PrintTemplate, { width, height, cell }: StripGeometry): void {
  const cols = width / cell, rows = height / cell;
  const ring = new Path2D();
  for (let row = 0; row < rows; row++) {
    if (row < 2 || row >= rows - 2) {
      for (let col = row % 2; col < cols; col += 2) ring.rect(col * cell, row * cell, cell, cell);
    } else {
      const offset = row % 2;
      ring.rect(offset * cell, row * cell, cell, cell);
      ring.rect((cols - 2 + offset) * cell, row * cell, cell, cell);
    }
  }
  ctx.fillStyle = template.border;
  ctx.fill(ring);
}

function drawMagazineRules(ctx: CanvasRenderingContext2D, template: PrintTemplate, { width, boxes }: StripGeometry): void {
  const rules = new Path2D();
  for (let i = 1; i < boxes.length; i++) {
    const box = boxes[i], previous = boxes[i - (template.layout.grid ? 2 : 1)];
    if (!previous) continue;
    const y = (previous.y + previous.h + box.y) / 2;
    rules.moveTo(box.x, y);
    rules.lineTo(box.x + box.w, y);
  }
  ctx.strokeStyle = template.border;
  ctx.lineWidth = Math.max(1, width * .0028);
  ctx.stroke(rules);
}

// Cache only paper and ornaments; the slot cutouts show the photos beneath.
// Bound the cache by memory so switching between tall templates stays cheap.
const frameLayers = new Map<string, HTMLCanvasElement>();
const framePixelBudget = 8_000_000;
let cachedFramePixels = 0;

function frameLayer(template: PrintTemplate, layout: StripGeometry, showDots: boolean): HTMLCanvasElement {
  const { width, height, boxes, labelHeight, radius } = layout;
  const key = JSON.stringify([template.id, template.paper, template.ink, template.border, template.accent, width, height, boxes, labelHeight, showDots]);
  const cached = frameLayers.get(key);
  if (cached) {
    frameLayers.delete(key);
    frameLayers.set(key, cached);
    return cached;
  }
  const layer = document.createElement('canvas');
  layer.width = width;
  layer.height = height;
  const ctx = layer.getContext('2d');
  if (!ctx) throw new Error('A frame canvas context is not available.');
  drawPaper(ctx, template, width, height);
  template.artwork?.(ctx, template, layout);
  if (showDots) {
    const y = layout.photoBottom + layout.footer * .58;
    ctx.fillStyle = template.ink;
    ctx.beginPath();
    for (const x of [.438, .5, .562]) {
      ctx.moveTo(width * (x + .007), y);
      ctx.arc(width * x, y, width * .007, 0, 2 * Math.PI);
    }
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  for (const box of boxes) ctx.roundRect(box.x, box.y, box.w, box.h, radius);
  ctx.fill();
  while (cachedFramePixels + width * height > framePixelBudget && frameLayers.size) {
    const oldest = frameLayers.keys().next().value!;
    const removed = frameLayers.get(oldest)!;
    cachedFramePixels -= removed.width * removed.height;
    frameLayers.delete(oldest);
  }
  frameLayers.set(key, layer);
  cachedFramePixels += width * height;
  return layer;
}

// Keep the caption in the paper margin. A separate period uses the same font,
// baseline and advance as the text, so the colored mark sits like punctuation.
function drawCaption(ctx: CanvasRenderingContext2D, template: PrintTemplate, caption: string, date: string, w: number, y: number, h: number): void {
  const { style, spacing, dot } = template.caption;
  const rtl = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(caption);
  const stacked = style === 'stacked';
  const maxWidth = w * (template.caption.maxWidth ?? (stacked ? .82 : .76));
  let size = w * template.caption.size;
  let lines = [style === 'uppercase' ? caption.toUpperCase() : stacked || style === 'lowercase' ? caption.toLowerCase() : caption];
  const setFont = () => {
    ctx.font = fontSpec(template.caption, size);
    if (typeof ctx.letterSpacing === 'string') ctx.letterSpacing = `${size * spacing}px`;
  };
  const measure = (word: string): number => ctx.measureText(word).width;
  ctx.save();
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  setFont();
  if (stacked) {
    const words = lines[0].split(/\s+/u);
    if (words.length > 1 && (caption.toLowerCase() === CAPTION_DEFAULT.toLowerCase() || measure(lines[0]) > maxWidth)) {
      const middle = Math.ceil(words.length / 2);
      lines = [words.slice(0, middle).join(' '), words.slice(middle).join(' ')];
    }
  }
  if (caption) {
    const widest = Math.max(...lines.map(measure)) + (dot ? measure('.') : 0);
    if (widest > maxWidth) {
      size *= maxWidth / widest;
      setFont();
    }
    lines.forEach((line, index) => {
      const lineWidth = measure(line);
      const dotWidth = dot ? measure('.') : 0;
      const x = stacked ? w * .088 : (w - lineWidth - dotWidth) / 2;
      const center = template.caption.position ?? .48;
      const baseline = y + h * (date && !template.footerDots ? Math.min(.39, center) : center) + (index - (lines.length - 1) / 2) * size * .99;
      ctx.fillStyle = template.ink;
      ctx.fillText(line, x + (rtl ? dotWidth : 0), baseline);
      if (dot) {
        ctx.fillStyle = template.accent;
        ctx.fillText('.', rtl ? x : x + lineWidth, baseline);
      }
    });
  }
  if (date) {
    ctx.direction = 'ltr';
    ctx.textAlign = stacked ? 'left' : 'center';
    ctx.font = `500 ${w * .023}px ${bodyFont}, sans-serif`;
    if (typeof ctx.letterSpacing === 'string') ctx.letterSpacing = `${w * .003}px`;
    ctx.fillStyle = template.ink;
    ctx.fillText(date, stacked ? w * .088 : w / 2, y + h * (template.footerDots ? .58 : caption ? .8 : .48));
  }
  ctx.restore();
}

function drawHeader(ctx: CanvasRenderingContext2D, template: PrintTemplate, { width, top }: StripGeometry, value: string): void {
  if (!template.header || !value) return;
  const header = template.header;
  let size = width * header.size;
  const setFont = () => {
    ctx.font = fontSpec(header, size);
    if (typeof ctx.letterSpacing === 'string') ctx.letterSpacing = `${size * header.spacing}px`;
  };
  const line = value.toUpperCase();
  ctx.save();
  setFont();
  const maxWidth = width * .76;
  const textWidth = ctx.measureText(line).width;
  if (textWidth > maxWidth) { size *= maxWidth / textWidth; setFont(); }
  ctx.direction = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(line) ? 'rtl' : 'ltr';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = template.ink;
  ctx.fillText(line, width / 2, top / 2);
  ctx.restore();
}

function drawPhotoLabel(ctx: CanvasRenderingContext2D, template: PrintTemplate, label: string, box: PhotoBox, band: number, width: number): void {
  if (!label || !template.photoLabel || !band) return;
  ctx.save();
  const rtl = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(label);
  let size = width * template.photoLabel.size;
  const setFont = () => { ctx.font = `500 ${size}px ${bodyFont}, sans-serif`; };
  setFont();
  const available = box.w * .88;
  const required = ctx.measureText(label).width + size * .86;
  if (required > available) { size *= available / required; setFont(); }
  const textWidth = ctx.measureText(label).width;
  const start = box.x + (box.w - textWidth - size * .86) / 2;
  const center = box.y - band / 2;
  ctx.fillStyle = template.ink;
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, start + (rtl ? size * .86 : 0), center);
  ctx.translate(rtl ? start : start + textWidth + size * .22, center - size * .27);
  ctx.scale(size * .64, size * .64);
  ctx.beginPath();
  ctx.moveTo(.5, .88);
  ctx.bezierCurveTo(.36, .72, 0, .51, 0, .28);
  ctx.bezierCurveTo(0, 0, .34, -.06, .5, .2);
  ctx.bezierCurveTo(.66, -.06, 1, 0, 1, .28);
  ctx.bezierCurveTo(1, .51, .64, .72, .5, .88);
  ctx.fill();
  ctx.restore();
}

// Null slots exist only in Setup and picker tiles. Real prints always contain photos.
export function paintStrip(canvas: HTMLCanvasElement, template: PrintTemplate, images: readonly (PrintPhoto | null)[], filter: string, text: PrintText, requestedWidth: number, tile = false): PhotoBox[] {
  const layout = geometry(template, images.length, requestedWidth, text);
  const { width, boxes } = layout;
  canvas.width = width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A 2D canvas context is not available.');
  // Bound the filter surface to one photo, including during a full PNG render.
  const filterTile = filter !== 'none' && images.some(Boolean) ? document.createElement('canvas') : null;
  if (filterTile) {
    filterTile.width = layout.boxes[0].w;
    filterTile.height = layout.boxes[0].h;
  }
  const filterContext = filterTile?.getContext('2d');
  if (filterContext) filterContext.filter = filter;
  boxes.forEach((box, index) => {
    const image = images[index];
    if (!image) {
      ctx.fillStyle = template.paper;
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.fillStyle = template.ink;
      ctx.globalAlpha = tile ? .34 : .13;
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.globalAlpha = 1;
      return;
    }
    ctx.save();
    if (filterContext && filterTile) {
      filterContext.clearRect(0, 0, box.w, box.h);
      drawCover(filterContext, image, { x: 0, y: 0, w: box.w, h: box.h });
      ctx.drawImage(filterTile, box.x, box.y);
    } else {
      ctx.filter = filter;
      drawCover(ctx, image, box);
    }
    ctx.restore();
  });
  ctx.drawImage(frameLayer(template, layout, Boolean(template.footerDots && !text.date)), 0, 0);
  if (!tile) {
    for (const box of boxes) drawPhotoLabel(ctx, template, text.label, box, layout.labelHeight, width);
    drawHeader(ctx, template, layout, text.header);
    drawCaption(ctx, template, text.caption, text.date, width, layout.photoBottom, layout.footer);
  }
  return boxes;
}

export function drawTemplateThumbnail(template: PrintTemplate, count: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const text = { caption: template.compactFooter ? '' : CAPTION_DEFAULT, date: '', label: template.photoLabel?.text ?? '', header: '' };
  paintStrip(canvas, template, Array<null>(count).fill(null), 'none', text, 72, true);
  return canvas;
}
