import seoKeywordsMap from '../data/seo-keywords.json';
import { SITE } from '../data/site';
import { postSlug, type PostEntry } from './posts';

export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
export const DEFAULT_OG_IMAGE_PATH = '/og-default.jpg';

const KEYWORD_FALLBACKS: Record<string, string[]> = seoKeywordsMap;

export interface ExtractedLocalImage {
  src: string;
  alt: string;
}

export interface ResolvedOgImage {
  path: string;
  alt: string;
  width: number;
  height: number;
  type: 'image/jpeg' | 'image/png' | 'image/webp';
}

const LOCAL_UPLOAD_IMAGE_RE = /!\[([^\]]*)\]\((\/uploads\/[^)\s]+)\)/;

export function extractFirstLocalImage(body: string | undefined): ExtractedLocalImage | null {
  if (!body) return null;
  const match = body.match(LOCAL_UPLOAD_IMAGE_RE);
  if (!match) return null;
  return {
    alt: match[1].trim(),
    src: match[2].trim(),
  };
}

function inferMimeType(pathOrUrl: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  const clean = pathOrUrl.split('?')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

export function resolvePostOgImage(post: PostEntry): ResolvedOgImage {
  if (post.data.ogImage) {
    return {
      path: post.data.ogImage,
      alt: post.data.title,
      width: OG_IMAGE_WIDTH,
      height: OG_IMAGE_HEIGHT,
      type: inferMimeType(post.data.ogImage),
    };
  }

  const firstImage = extractFirstLocalImage(post.body);
  if (firstImage) {
    return {
      path: `/og/${postSlug(post)}.jpg`,
      alt: firstImage.alt || post.data.title,
      width: OG_IMAGE_WIDTH,
      height: OG_IMAGE_HEIGHT,
      type: 'image/jpeg',
    };
  }

  return {
    path: DEFAULT_OG_IMAGE_PATH,
    alt: post.data.title,
    width: OG_IMAGE_WIDTH,
    height: OG_IMAGE_HEIGHT,
    type: 'image/jpeg',
  };
}

export function resolvePostKeywords(post: PostEntry): string[] {
  const fromFrontmatter = post.data.keywords ?? [];
  const source = fromFrontmatter.length > 0 ? fromFrontmatter : KEYWORD_FALLBACKS[postSlug(post)] ?? [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of source) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/**
 * Keeps HTML <title> clean and identical to the essay title by default so it never leaks
 * awkward keyword brackets into browser tabs or Feishu/IM inline smart links.
 * Authors can still pass frontmatter `seoTitle` when an explicit override is desired.
 */
export function buildPostDocumentTitle(post: PostEntry): string {
  return post.data.seoTitle?.trim() || post.data.title.trim();
}

export function estimateWordCount(body: string | undefined): number {
  if (!body) return 0;
  const cleaned = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[#>*_\-|`]/g, ' ');
  const cjkChars = (cleaned.match(/[\u4e00-\u9fff]/g) || []).length;
  const latinWords = (cleaned.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
  return cjkChars + latinWords;
}

export function buildBlogPostingJsonLd(params: {
  post: PostEntry;
  canonicalUrl: URL;
  siteUrl: URL;
  ogImageUrl: URL;
  keywords: string[];
}) {
  const { post, canonicalUrl, siteUrl, ogImageUrl, keywords } = params;
  const allKeywords = Array.from(new Set([...keywords, post.data.topic]));
  const author: Record<string, unknown> = {
    '@type': 'Person',
    name: SITE.author,
    url: siteUrl.toString(),
  };
  if (SITE.githubUrl) {
    author.sameAs = [SITE.githubUrl];
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.data.title,
    description: post.data.description,
    url: canonicalUrl.toString(),
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': canonicalUrl.toString(),
    },
    image: [
      {
        '@type': 'ImageObject',
        url: ogImageUrl.toString(),
        width: OG_IMAGE_WIDTH,
        height: OG_IMAGE_HEIGHT,
      },
    ],
    datePublished: post.data.pubDate.toISOString(),
    dateModified: (post.data.updatedDate ?? post.data.pubDate).toISOString(),
    inLanguage: 'zh-CN',
    articleSection: post.data.topic,
    keywords: allKeywords,
    about: keywords.map((name) => ({ '@type': 'Thing', name })),
    wordCount: estimateWordCount(post.body),
    author,
    publisher: author,
  };
}

export function buildWebsiteJsonLd(siteUrl: URL) {
  const person: Record<string, unknown> = {
    '@type': 'Person',
    '@id': new URL('/#author', siteUrl).toString(),
    name: SITE.author,
    url: siteUrl.toString(),
  };
  if (SITE.githubUrl) {
    person.sameAs = [SITE.githubUrl];
  }

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': new URL('/#website', siteUrl).toString(),
        name: SITE.title,
        description: SITE.description,
        url: siteUrl.toString(),
        inLanguage: 'zh-CN',
        author: { '@id': person['@id'] },
      },
      person,
    ],
  };
}
