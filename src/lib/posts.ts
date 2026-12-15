import { getCollection, type CollectionEntry } from 'astro:content';

export type PostEntry = CollectionEntry<'posts'>;

export function postSlug(entry: PostEntry): string {
  return entry.id.replace(/\/index$/, '');
}

export function normalizePostSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/^\/?src\/content\/posts\//, '')
    .replace(/^\/?posts\//, '')
    .replace(/\.md$/, '')
    .replace(/\/index$/, '')
    .replace(/\/$/, '');
}

export async function getPublishedPosts(): Promise<PostEntry[]> {
  const all = await getCollection('posts', ({ data }) =>
    import.meta.env.PROD ? !data.draft : true,
  );
  return all.sort(
    (a, b) =>
      b.data.pubDate.valueOf() - a.data.pubDate.valueOf() ||
      postSlug(a).localeCompare(postSlug(b)),
  );
}

export interface HomePostsResult {
  featured: PostEntry[];
  recent: PostEntry[];
}

export function getHomePosts(
  allPosts: PostEntry[],
  featuredSlugs?: readonly string[] | null,
  options: { recentLimit?: number; fallbackLimit?: number } = {},
): HomePostsResult {
  const recentLimit = options.recentLimit ?? 5;
  const fallbackLimit = options.fallbackLimit ?? 8;
  const bySlug = new Map(allPosts.map((p) => [postSlug(p), p]));
  const featured: PostEntry[] = [];
  const seen = new Set<string>();

  for (const raw of featuredSlugs ?? []) {
    if (typeof raw !== 'string') continue;
    const slug = normalizePostSlug(raw);
    if (!slug || seen.has(slug)) continue;
    const match = bySlug.get(slug);
    if (!match) continue;
    featured.push(match);
    seen.add(slug);
  }

  if (featured.length === 0) {
    return {
      featured: [],
      recent: allPosts.slice(0, fallbackLimit),
    };
  }

  const recent = allPosts
    .filter((p) => !seen.has(postSlug(p)))
    .slice(0, recentLimit);

  return { featured, recent };
}

export interface RelatedPostsResult {
  posts: PostEntry[];
  kind: 'related' | 'recent';
  hasMoreInTopic: boolean;
}

export function getRelatedPosts(
  current: PostEntry,
  allPosts: PostEntry[],
  limit = 3,
): RelatedPostsResult {
  if (limit <= 0) {
    return { posts: [], kind: 'related', hasMoreInTopic: false };
  }
  const currentSlug = postSlug(current);
  const bySlug = new Map(allPosts.map((p) => [postSlug(p), p]));
  const picked: PostEntry[] = [];
  const seen = new Set<string>([currentSlug]);

  // 1. Author-curated links first (silently skip drafts or removed slugs)
  for (const raw of current.data.related ?? []) {
    const slug = normalizePostSlug(raw);
    if (!slug || seen.has(slug)) continue;
    const match = bySlug.get(slug);
    if (!match) continue;
    picked.push(match);
    seen.add(slug);
    if (picked.length >= limit) break;
  }

  // 2. Backfill from the same topic (newest first, matching site order)
  const sameTopicOthers = allPosts.filter(
    (p) => postSlug(p) !== currentSlug && p.data.topic === current.data.topic,
  );
  if (picked.length < limit) {
    for (const candidate of sameTopicOthers) {
      const slug = postSlug(candidate);
      if (seen.has(slug)) continue;
      picked.push(candidate);
      seen.add(slug);
      if (picked.length >= limit) break;
    }
  }

  if (picked.length > 0) {
    const sameTopicShown = picked.filter((p) => p.data.topic === current.data.topic).length;
    return {
      posts: picked,
      kind: 'related',
      hasMoreInTopic: sameTopicOthers.length > sameTopicShown,
    };
  }

  // 3. Fallback when neither explicit links nor same-topic siblings exist
  const recent = allPosts.filter((p) => postSlug(p) !== currentSlug).slice(0, Math.min(2, limit));
  return {
    posts: recent,
    kind: 'recent',
    hasMoreInTopic: false,
  };
}

export function estimateReadingMinutes(body: string | undefined): number {
  if (!body) return 1;
  const cleaned = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[#>*_\-|]/g, ' ');
  const cjkChars = (cleaned.match(/[\u4e00-\u9fff]/g) || []).length;
  const latinWords = (cleaned.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
  const minutes = Math.round(cjkChars / 380 + latinWords / 220);
  return Math.max(1, minutes);
}

export function formatYearMonth(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}.${m}`;
}

export function formatMonthDay(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${m}-${d}`;
}

export function formatFullDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
