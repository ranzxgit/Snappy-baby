import type { PhotoBox } from './types';

export const CAPTION_DEFAULT = 'Snappy Baby';
export const CAPTION_LIMIT = 24;
export const PREVIEW_WIDTH = 640;
export const EXPORT_WIDTH = 1120;

const baseLayout = { side: .073, top: .105, gap: .061, footer: .368, corner: .04, slotCorner: .032, photoRatio: 1.267 };
const headingFont = '"Bricolage Grotesque"';
const bodyFont = '"IBM Plex Sans"';
const classicCaption = { font: headingFont, style: 'center', size: .09, spacing: 0, dot: true } as const;
const brandAccent = '#a3483d';

export const TEMPLATES = [
  { id: 'classic', name: 'Classic', frame: 'classic', layout: baseLayout, paper: '#fffefa', border: '#ddd8ce', ink: '#292a2b', accent: brandAccent, caption: classicCaption },
  { id: 'minimal', name: 'Modern', frame: 'modern', layout: { ...baseLayout, corner: .06, slotCorner: .055 }, paper: '#faf7ed', border: '#e7e0d2', ink: '#292a2b', accent: brandAccent, caption: { font: headingFont, style: 'stacked', size: .091, spacing: 0, dot: false } },
  { id: 'film', name: 'Film', frame: 'film', layout: { ...baseLayout, side: .14, gap: .117, corner: .018, slotCorner: .018 }, paper: '#171716', border: '#333230', ink: '#fbf9f4', accent: brandAccent, caption: { font: headingFont, style: 'uppercase', size: .052, spacing: .11, dot: true } },
  { id: 'christmas-party', name: 'Christmas Party', frame: 'classic', layout: baseLayout, paper: '#e6eee4', border: '#30624c', ink: '#234c3b', accent: '#97564b', caption: classicCaption, trim: true },
  { id: 'birthday-party', name: 'Birthday Party', frame: 'classic', layout: baseLayout, paper: '#f9e4ef', border: '#b75b90', ink: '#662852', accent: '#a04778', caption: classicCaption, trim: true },
  { id: 'wedding', name: 'Wedding', frame: 'classic', layout: baseLayout, paper: '#fff3dc', border: '#b28d54', ink: '#59442b', accent: '#8c6742', caption: classicCaption, trim: true },
  { id: 'graduation', name: 'Graduation', frame: 'classic', layout: baseLayout, paper: '#e5ebf7', border: '#3e5285', ink: '#252f54', accent: '#3e5285', caption: classicCaption, trim: true },
] as const;
export type PrintTemplate = typeof TEMPLATES[number];
export type DecodedPhoto = HTMLImageElement | ImageBitmap;

export function localPrintDate(date: Date): string {
  return [date.getDate(), date.getMonth() + 1, date.getFullYear()].map(value => String(value).padStart(2, '0')).join('.');
}

export async function loadPrintFonts(caption: string): Promise<void> {
  await Promise.all([
    document.fonts.load(`700 48px ${headingFont}`, caption || CAPTION_DEFAULT),
    document.fonts.load(`500 20px ${bodyFont}`, '00.00.0000'),
  ]);
}

function geometry(template: PrintTemplate, count: number, width: number) {
  const { layout } = template;
  const side = Math.round(width * layout.side);
  const top = Math.round(width * layout.top);
  const gap = Math.round(width * layout.gap);
  const footer = Math.round(width * layout.footer);
  const slotWidth = width - 2 * side;
  const slotHeight = Math.round(slotWidth / layout.photoRatio);
  const boxes = Array.from({ length: count }, (_, index) => ({
    x: side, y: top + index * (slotHeight + gap), w: slotWidth, h: slotHeight,
  }));
  const photoBottom = top + count * slotHeight + (count - 1) * gap;
  return { boxes, height: photoBottom + footer, photoBottom, footer, radius: width * layout.slotCorner };
}

export function drawCover(ctx: CanvasRenderingContext2D, image: DecodedPhoto, { x, y, w, h }: PhotoBox): void {
  const scale = Math.max(w / image.width, h / image.height);
  const sourceW = w / scale;
  const sourceH = h / scale;
  ctx.drawImage(image, (image.width - sourceW) / 2, (image.height - sourceH) / 2, sourceW, sourceH, x, y, w, h);
}

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function drawPaper(ctx: CanvasRenderingContext2D, template: PrintTemplate, w: number, h: number): void {
  rounded(ctx, 0, 0, w, h, w * template.layout.corner);
  ctx.fillStyle = template.paper;
  ctx.fill();
  if ('trim' in template) {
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

// Keep the caption in the paper margin. A separate period uses the same font,
// baseline and advance as the text, so the colored mark sits like punctuation.
function drawCaption(ctx: CanvasRenderingContext2D, template: PrintTemplate, caption: string, date: string, w: number, y: number, h: number): void {
  const { style, font, spacing, dot } = template.caption;
  const rtl = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(caption);
  const stacked = style === 'stacked';
  const maxWidth = w * (stacked ? .82 : .76);
  let size = w * template.caption.size;
  let lines = [style === 'uppercase' ? caption.toUpperCase() : stacked ? caption.toLowerCase() : caption];
  const setFont = () => {
    ctx.font = `700 ${size}px ${font}, sans-serif`;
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
      const baseline = y + h * (date ? .39 : .48) + (index - (lines.length - 1) / 2) * size * .99;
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
    ctx.fillText(date, stacked ? w * .088 : w / 2, y + h * (caption ? .8 : .48));
  }
  ctx.restore();
}

export function paintStrip(canvas: HTMLCanvasElement, template: PrintTemplate, images: readonly DecodedPhoto[], filter: string, caption: string, date: string, width: number): void {
  const layout = geometry(template, images.length, width);
  canvas.width = width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A 2D canvas context is not available.');
  drawPaper(ctx, template, width, layout.height);
  // Bound the filter surface to one photo, including during a full PNG render.
  const filterTile = document.createElement('canvas');
  filterTile.width = layout.boxes[0]?.w ?? 1;
  filterTile.height = layout.boxes[0]?.h ?? 1;
  const filterContext = filter === 'none' ? null : filterTile.getContext('2d');
  if (filterContext) filterContext.filter = filter;
  layout.boxes.forEach((box, index) => {
    rounded(ctx, box.x, box.y, box.w, box.h, layout.radius);
    ctx.save();
    ctx.clip();
    if (filterContext) {
      filterContext.clearRect(0, 0, box.w, box.h);
      drawCover(filterContext, images[index], { x: 0, y: 0, w: box.w, h: box.h });
      ctx.drawImage(filterTile, box.x, box.y);
    } else {
      ctx.filter = filter;
      drawCover(ctx, images[index], box);
    }
    ctx.restore();
  });
  drawCaption(ctx, template, caption, date, width, layout.photoBottom, layout.footer);
}

export function drawTemplateThumbnail(template: PrintTemplate, count: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const width = 56;
  const layout = geometry(template, count, width);
  canvas.width = width;
  canvas.height = layout.height;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (ctx) {
    drawPaper(ctx, template, width, layout.height);
    ctx.fillStyle = template.border;
    for (const box of layout.boxes) {
      rounded(ctx, box.x, box.y, box.w, box.h, layout.radius);
      ctx.fill();
    }
  }
  return canvas;
}
