import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { SITE } from '../data/site';
import { getPublishedPosts, postSlug } from '../lib/posts';

function absolutizeHtmlUrls(html: string, site: URL): string {
  return html.replace(
    /(<(?:img|a|source)\b[^>]*?\s(?:src|href)=)(["'])(\/(?!\/)[^"']*)\2/gi,
    (_match, prefix: string, quote: string, relPath: string) =>
      `${prefix}${quote}${new URL(relPath, site).href}${quote}`,
  );
}

export async function GET(context: APIContext) {
  const site = context.site ?? new URL('https://by-allen.github.io');
  const feedUrl = new URL('/rss.xml', site).href;
  const posts = await getPublishedPosts();

  return rss({
    title: SITE.title,
    description: SITE.description,
    site,
    xmlns: {
      atom: 'http://www.w3.org/2005/Atom',
    },
    items: posts.map((post) => {
      const renderedHtml = post.rendered?.html?.trim();
      return {
        title: post.data.title,
        description: post.data.description,
        pubDate: post.data.pubDate,
        link: `/posts/${postSlug(post)}/`,
        categories: [post.data.topic],
        ...(renderedHtml ? { content: absolutizeHtmlUrls(renderedHtml, site) } : {}),
      };
    }),
    customData: `<language>zh-cn</language><atom:link href="${feedUrl}" rel="self" type="application/rss+xml" />`,
  });
}
