import type { APIRoute } from 'astro';
import { getEntry } from 'astro:content';
import { renderLlmsIndex, resolveSiteUrl } from '../lib/llms';
import { getPublishedPosts } from '../lib/posts';

export const GET: APIRoute = async ({ site }) => {
  const [posts, about] = await Promise.all([
    getPublishedPosts(),
    getEntry('pages', 'about'),
  ]);
  const content = renderLlmsIndex(posts, resolveSiteUrl(site), about?.body);

  return new Response(content, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
};
