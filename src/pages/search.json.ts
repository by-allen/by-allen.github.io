import type { APIRoute } from 'astro';
import { formatFullDate, getPublishedPosts, postSlug } from '../lib/posts';

function stripMarkdown(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g, ' $1 ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/(^|\s)__([^_\n]+)__(?=\s|$)/g, '$1$2')
    .replace(/(^|\s)_([^_\n]+)_(?=\s|$)/g, '$1$2')
    .replace(/[*~>]/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const GET: APIRoute = async () => {
  const posts = await getPublishedPosts();
  const payload = posts.map((post) => ({
    slug: postSlug(post),
    title: post.data.title,
    description: post.data.description,
    topic: post.data.topic,
    date: formatFullDate(post.data.pubDate),
    body: stripMarkdown(post.body),
  }));

  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
