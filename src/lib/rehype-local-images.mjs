import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const PUBLIC_DIR = path.resolve(fileURLToPath(new URL('../../public', import.meta.url)));
const dimensionCache = new Map();

function readTagAttr(tag, name) {
  const match = tag.match(
    new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s/>]+))`, 'i'),
  );
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
}

function parsePixelLength(value) {
  const match = value.match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
  if (!match) return null;
  const num = Math.round(Number(match[1]));
  return num > 0 ? num : null;
}

async function readSvgDimensions(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  const svgTag = raw.match(/<svg\b[^>]*>/i)?.[0];
  if (!svgTag) return null;

  const width = parsePixelLength(readTagAttr(svgTag, 'width'));
  const height = parsePixelLength(readTagAttr(svgTag, 'height'));
  if (width && height) {
    return { width, height };
  }

  const viewBox = readTagAttr(svgTag, 'viewBox');
  const viewBoxMatch = viewBox.match(/^[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)$/);
  if (viewBoxMatch) {
    const vbWidth = Math.round(Number(viewBoxMatch[1]));
    const vbHeight = Math.round(Number(viewBoxMatch[2]));
    if (vbWidth > 0 && vbHeight > 0) {
      return { width: vbWidth, height: vbHeight };
    }
  }

  return null;
}

async function getLocalImageDimensions(src) {
  let cleanPath = src.split(/[?#]/)[0];
  try {
    cleanPath = decodeURIComponent(cleanPath);
  } catch {
    return null;
  }
  if (!cleanPath.startsWith('/uploads/')) return null;

  if (dimensionCache.has(cleanPath)) {
    return dimensionCache.get(cleanPath);
  }

  const relative = cleanPath.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) return null;

  try {
    let dims = null;
    if (cleanPath.toLowerCase().endsWith('.svg')) {
      dims = await readSvgDimensions(filePath);
    } else {
      const meta = await sharp(filePath).metadata();
      if (meta.width && meta.height) {
        const swapped = Boolean(meta.orientation && meta.orientation >= 5 && meta.orientation <= 8);
        dims = swapped
          ? { width: meta.height, height: meta.width }
          : { width: meta.width, height: meta.height };
      }
    }
    dimensionCache.set(cleanPath, dims);
    return dims;
  } catch {
    dimensionCache.set(cleanPath, null);
    return null;
  }
}

function collectImages(node, out) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'element' && node.tagName === 'img') {
    out.push(node);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      collectImages(child, out);
    }
  }
}

export default function rehypeLocalImages() {
  return async (tree) => {
    const images = [];
    collectImages(tree, images);

    await Promise.all(
      images.map(async (node) => {
        const props = (node.properties ??= {});
        if (!props.loading) props.loading = 'lazy';
        if (!props.decoding) props.decoding = 'async';

        const src = typeof props.src === 'string' ? props.src : '';
        if (!src || (props.width && props.height)) return;

        const dims = await getLocalImageDimensions(src);
        if (dims) {
          props.width = dims.width;
          props.height = dims.height;
        }
      }),
    );
  };
}
