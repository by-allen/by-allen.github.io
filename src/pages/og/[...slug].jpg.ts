import type { APIRoute, GetStaticPaths } from 'astro';
import path from 'node:path';
import sharp from 'sharp';
import { getPublishedPosts, postSlug } from '../../lib/posts';
import {
  extractFirstLocalImage,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
} from '../../lib/seo';

interface OgRouteProps {
  imageSrc: string;
}

export const getStaticPaths: GetStaticPaths = async () => {
  const posts = await getPublishedPosts();
  return posts
    .map((post) => {
      const firstImage = extractFirstLocalImage(post.body);
      if (!firstImage) return null;
      return {
        params: { slug: postSlug(post) },
        props: { imageSrc: firstImage.src } satisfies OgRouteProps,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
};

export const GET: APIRoute = async ({ props }) => {
  const { imageSrc } = props as OgRouteProps;
  const sourcePath = path.join(process.cwd(), 'public', imageSrc.replace(/^\/+/, ''));

  // Sample top-left canvas tone so the 16:9 -> 1.91:1 letterbox blends seamlessly with the paper background.
  const { data } = await sharp(sourcePath)
    .extract({ left: 2, top: 2, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const background = {
    r: data[0] ?? 248,
    g: data[1] ?? 246,
    b: data[2] ?? 239,
    alpha: 1,
  };

  const jpegBuffer = await sharp(sourcePath)
    .resize(OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT, {
      fit: 'contain',
      background,
    })
    .jpeg({ quality: 86, mozjpeg: true })
    .toBuffer();

  return new Response(new Uint8Array(jpegBuffer), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
};
