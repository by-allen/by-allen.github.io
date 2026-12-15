import { SITE } from '../data/site';
import {
  formatFullDate,
  normalizePostSlug,
  postSlug,
  type PostEntry,
} from './posts';
import { resolvePostKeywords } from './seo';

export const DEFAULT_SITE_URL = new URL('https://by-allen.github.io');

export function resolveSiteUrl(site?: URL): URL {
  return site ?? DEFAULT_SITE_URL;
}

export function postHtmlUrl(slug: string, site: URL): string {
  return new URL(`/posts/${slug}/`, site).href;
}

export function postMarkdownUrl(slug: string, site: URL): string {
  return new URL(`/posts/${slug}.md`, site).href;
}

export interface TopicGroup {
  topic: string;
  posts: PostEntry[];
}

export function groupPostsByTopic(posts: PostEntry[]): TopicGroup[] {
  const byTopic = new Map<string, PostEntry[]>();
  for (const post of posts) {
    const topic = post.data.topic;
    const list = byTopic.get(topic);
    if (list) {
      list.push(post);
    } else {
      byTopic.set(topic, [post]);
    }
  }
  return [...byTopic.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([topic, topicPosts]) => ({ topic, posts: topicPosts }));
}

export interface PostLinks {
  related: PostEntry[];
  backlinks: PostEntry[];
}

export type PostGraph = Map<string, PostLinks>;

/**
 * Builds a directed + reverse knowledge graph across published posts using the
 * author-curated `related` frontmatter field. Drafts and unknown slugs are skipped.
 */
export function buildPostGraph(posts: PostEntry[]): PostGraph {
  const bySlug = new Map(posts.map((post) => [postSlug(post), post]));
  const forwardMap = new Map<string, PostEntry[]>();
  const backlinkMap = new Map<string, PostEntry[]>();

  for (const post of posts) {
    const slug = postSlug(post);
    const seen = new Set<string>([slug]);
    const related: PostEntry[] = [];

    for (const raw of post.data.related ?? []) {
      const targetSlug = normalizePostSlug(raw);
      if (!targetSlug || seen.has(targetSlug)) continue;
      const target = bySlug.get(targetSlug);
      if (!target) continue;
      seen.add(targetSlug);
      related.push(target);

      const incoming = backlinkMap.get(targetSlug);
      if (incoming) {
        incoming.push(post);
      } else {
        backlinkMap.set(targetSlug, [post]);
      }
    }

    forwardMap.set(slug, related);
  }

  const graph: PostGraph = new Map();
  for (const post of posts) {
    const slug = postSlug(post);
    const related = forwardMap.get(slug) ?? [];
    const forwardSlugs = new Set(related.map((p) => postSlug(p)));
    const backlinks = (backlinkMap.get(slug) ?? []).filter(
      (p) => !forwardSlugs.has(postSlug(p)),
    );
    graph.set(slug, { related, backlinks });
  }

  return graph;
}

function transformLinesOutsideCodeFences(
  markdown: string,
  transformLine: (line: string) => string,
): string {
  const lines = markdown.split(/\r?\n/);
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  return lines
    .map((line) => {
      const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        const char = marker[0] as '`' | '~';
        const rest = fenceMatch[2];
        if (!fenceChar) {
          // Backtick info strings cannot contain backticks per CommonMark
          if (char === '~' || !rest.includes('`')) {
            fenceChar = char;
            fenceLen = marker.length;
            return line;
          }
        } else if (char === fenceChar && marker.length >= fenceLen && rest.trim() === '') {
          fenceChar = null;
          fenceLen = 0;
          return line;
        }
      }

      if (fenceChar) return line;
      return transformLine(line);
    })
    .join('\n');
}

function replaceOutsideInlineCode(line: string, replacer: (segment: string) => string): string {
  let result = '';
  let i = 0;
  let plainStart = 0;

  while (i < line.length) {
    if (line[i] !== '`') {
      i += 1;
      continue;
    }

    let ticks = 0;
    while (i + ticks < line.length && line[i + ticks] === '`') {
      ticks += 1;
    }
    const delim = '`'.repeat(ticks);
    const closeIndex = line.indexOf(delim, i + ticks);

    if (closeIndex === -1) {
      i += ticks;
      continue;
    }

    // Ensure closing run is exact length
    let afterClose = closeIndex + ticks;
    while (afterClose < line.length && line[afterClose] === '`') {
      afterClose += 1;
    }
    if (afterClose - closeIndex !== ticks) {
      i += ticks;
      continue;
    }

    result += replacer(line.slice(plainStart, i));
    result += line.slice(i, afterClose);
    i = afterClose;
    plainStart = i;
  }

  result += replacer(line.slice(plainStart));
  return result;
}

const RELATIVE_MD_LINK_RE = /(!?\[(?:[^\]\\]|\\.)*\]\()(\/(?!\/)[^)\s]+)((?:\s+"[^"]*")?\))/g;

/**
 * Rewrites site-relative Markdown image and link paths (`/uploads/...`, `/posts/...`)
 * into absolute URLs without modifying fenced or inline code blocks.
 */
export function absolutizeMarkdownUrls(markdown: string, site: URL): string {
  return transformLinesOutsideCodeFences(markdown, (line) =>
    replaceOutsideInlineCode(line, (segment) =>
      segment.replace(
        RELATIVE_MD_LINK_RE,
        (_match, prefix: string, relPath: string, suffix: string) =>
          `${prefix}${new URL(relPath, site).href}${suffix}`,
      ),
    ),
  );
}

/**
 * Shifts ATX Markdown headings outside fenced code blocks by `delta` levels (clamped to H6).
 */
export function shiftMarkdownHeadings(markdown: string, delta: number): string {
  if (delta <= 0) return markdown;
  return transformLinesOutsideCodeFences(markdown, (line) =>
    line.replace(/^(#{1,6})(\s+.*)$/, (_match, hashes: string, rest: string) => {
      const nextLevel = Math.min(6, hashes.length + delta);
      return `${'#'.repeat(nextLevel)}${rest}`;
    }),
  );
}

function yamlString(value: string): string {
  return JSON.stringify(value.replace(/\r?\n/g, ' ').trim());
}

function formatDateTag(post: PostEntry): string {
  const pub = formatFullDate(post.data.pubDate);
  if (!post.data.updatedDate) return pub;
  const updated = formatFullDate(post.data.updatedDate);
  return updated !== pub ? `${pub}，更新于 ${updated}` : pub;
}

export function renderPostMarkdown(
  post: PostEntry,
  allPosts: PostEntry[],
  site: URL,
  graph: PostGraph = buildPostGraph(allPosts),
): string {
  const slug = postSlug(post);
  const htmlUrl = postHtmlUrl(slug, site);
  const mdUrl = postMarkdownUrl(slug, site);
  const keywords = resolvePostKeywords(post);
  const links = graph.get(slug) ?? { related: [], backlinks: [] };

  const frontmatterLines: string[] = [
    '---',
    `title: ${yamlString(post.data.title)}`,
    `slug: ${yamlString(slug)}`,
    `url: ${yamlString(htmlUrl)}`,
    `markdown_url: ${yamlString(mdUrl)}`,
    `author: ${yamlString(SITE.author)}`,
    `topic: ${yamlString(post.data.topic)}`,
    `pubDate: ${yamlString(formatFullDate(post.data.pubDate))}`,
  ];

  if (post.data.updatedDate) {
    frontmatterLines.push(`updatedDate: ${yamlString(formatFullDate(post.data.updatedDate))}`);
  }

  frontmatterLines.push(`description: ${yamlString(post.data.description)}`);

  if (keywords.length > 0) {
    frontmatterLines.push('keywords:');
    for (const kw of keywords) {
      frontmatterLines.push(`  - ${yamlString(kw)}`);
    }
  }

  if (links.related.length > 0) {
    frontmatterLines.push('related:');
    for (const rel of links.related) {
      frontmatterLines.push(`  - ${yamlString(postSlug(rel))}`);
    }
  }

  if (links.backlinks.length > 0) {
    frontmatterLines.push('backlinks:');
    for (const back of links.backlinks) {
      frontmatterLines.push(`  - ${yamlString(postSlug(back))}`);
    }
  }

  frontmatterLines.push('---');

  const body = absolutizeMarkdownUrls((post.body ?? '').trim(), site);

  const sections: string[] = [
    frontmatterLines.join('\n'),
    `# ${post.data.title}`,
    `> ${post.data.description.trim()}`,
    body,
  ];

  const footerLines: string[] = ['---', '', '## 相关文章与导航'];

  if (links.related.length > 0) {
    footerLines.push('', '### 延伸阅读');
    for (const rel of links.related) {
      const relSlug = postSlug(rel);
      footerLines.push(
        `- [${rel.data.title}](${postMarkdownUrl(relSlug, site)}) (${rel.data.topic}): ${rel.data.description.trim()}`,
      );
    }
  }

  if (links.backlinks.length > 0) {
    footerLines.push('', '### 反向关联（提及本文的文章）');
    for (const back of links.backlinks) {
      const backSlug = postSlug(back);
      footerLines.push(
        `- [${back.data.title}](${postMarkdownUrl(backSlug, site)}) (${back.data.topic}): ${back.data.description.trim()}`,
      );
    }
  }

  footerLines.push(
    '',
    '### 导航',
    `- [网页原文](${htmlUrl})`,
    `- [全站索引（llms.txt）](${new URL('/llms.txt', site).href})`,
    `- [全站全文汇总（llms-full.txt）](${new URL('/llms-full.txt', site).href})`,
  );

  sections.push(footerLines.join('\n'));
  return `${sections.join('\n\n')}\n`;
}

export function renderLlmsIndex(
  posts: PostEntry[],
  site: URL,
  aboutBody?: string,
): string {
  const groups = groupPostsByTopic(posts);
  const graph = buildPostGraph(posts);
  const latestDate = posts.length > 0 ? formatFullDate(posts[0].data.pubDate) : '';

  const lines: string[] = [
    `# ${SITE.title}`,
    '',
    `> ${SITE.description} 作者：${SITE.author}。本站共收录 ${posts.length} 篇已发布技术随笔，按主题分组索引；每篇文章提供干净的 Markdown 版本（带 YAML 元数据与双向关联链接）。`,
    '',
    `站点首页：${site.href}。${latestDate ? `最近更新：${latestDate}。` : ''}检索建议：先浏览下方按主题分组的目录、摘要与关键词定位候选文章，再按需读取对应 \`.md\` 原文，并可顺着文末「延伸阅读 / 反向关联」做跨篇跳转。`,
  ];

  const cleanedAbout = aboutBody?.trim();
  if (cleanedAbout) {
    lines.push('', cleanedAbout.replace(/\r?\n+/g, ' '));
  }

  for (const { topic, posts: topicPosts } of groups) {
    lines.push('', `## ${topic} (${topicPosts.length})`, '');
    for (const post of topicPosts) {
      const slug = postSlug(post);
      const mdUrl = postMarkdownUrl(slug, site);
      const keywords = resolvePostKeywords(post);
      const relatedSlugs = (graph.get(slug)?.related ?? []).map((p) => postSlug(p));

      const metaParts: string[] = [post.data.description.trim()];
      if (keywords.length > 0) {
        metaParts.push(`关键词：${keywords.join('、')}`);
      }
      if (relatedSlugs.length > 0) {
        metaParts.push(`关联：${relatedSlugs.join(', ')}`);
      }

      lines.push(
        `- [${post.data.title}](${mdUrl}) (${formatDateTag(post)}): ${metaParts.join(' | ')}`,
      );
    }
  }

  lines.push('', '## Optional', '');
  lines.push(
    `- [全站全文汇总（llms-full.txt）](${new URL('/llms-full.txt', site).href}): 全部 ${posts.length} 篇已发布文章的完整 Markdown 合集，按主题组织，适合单次长上下文加载或整体导入知识库。`,
  );
  lines.push(
    `- [关于作者](${new URL('/about/', site).href}): 作者简介、GitHub 与联系方式。`,
  );
  lines.push(
    `- [RSS 订阅](${new URL('/rss.xml', site).href}): 全站文章 RSS 2.0 Feed。`,
  );
  lines.push(
    `- [站内检索数据](${new URL('/search.json', site).href}): 扁平纯文本 JSON 索引。`,
  );
  for (const work of SITE.works) {
    lines.push(`- [${work.name}](${work.href}): ${work.description}`);
  }

  return `${lines.join('\n')}\n`;
}

export function renderLlmsFull(
  posts: PostEntry[],
  site: URL,
  aboutBody?: string,
): string {
  const groups = groupPostsByTopic(posts);
  const graph = buildPostGraph(posts);
  const latestDate = posts.length > 0 ? formatFullDate(posts[0].data.pubDate) : '';

  const lines: string[] = [
    `# ${SITE.title} — 全站文章全文汇总`,
    '',
    `> ${SITE.description} 作者：${SITE.author}。共 ${posts.length} 篇已发布文章${latestDate ? `（最近更新：${latestDate}）` : ''}，按主题分组排列，正文链接与配图已补全为绝对 URL。`,
    '',
    `- 轻量索引：[llms.txt](${new URL('/llms.txt', site).href})`,
    `- 站点首页：${site.href}`,
  ];

  const cleanedAbout = aboutBody?.trim();
  if (cleanedAbout) {
    lines.push('', '## 关于作者', '', cleanedAbout);
  }

  lines.push('', '## 目录总览', '');
  for (const { topic, posts: topicPosts } of groups) {
    lines.push(`- **${topic}**（${topicPosts.length} 篇）：${topicPosts.map((p) => p.data.title).join(' / ')}`);
  }

  for (const { topic, posts: topicPosts } of groups) {
    lines.push('', '---', '', `## 主题：${topic}`);

    for (const post of topicPosts) {
      const slug = postSlug(post);
      const htmlUrl = postHtmlUrl(slug, site);
      const mdUrl = postMarkdownUrl(slug, site);
      const keywords = resolvePostKeywords(post);
      const links = graph.get(slug) ?? { related: [], backlinks: [] };

      lines.push('', `### ${post.data.title}`, '');
      lines.push(`- **Slug**: \`${slug}\``);
      lines.push(`- **网页原文**: ${htmlUrl}`);
      lines.push(`- **单篇 Markdown**: ${mdUrl}`);
      lines.push(`- **日期**: ${formatDateTag(post)}`);
      lines.push(`- **主题**: ${post.data.topic}`);
      if (keywords.length > 0) {
        lines.push(`- **关键词**: ${keywords.join('、')}`);
      }
      lines.push(`- **摘要**: ${post.data.description.trim()}`);
      if (links.related.length > 0) {
        lines.push(
          `- **延伸阅读**: ${links.related.map((rel) => `${rel.data.title} (\`${postSlug(rel)}\`)`).join('；')}`,
        );
      }
      if (links.backlinks.length > 0) {
        lines.push(
          `- **反向关联**: ${links.backlinks.map((back) => `${back.data.title} (\`${postSlug(back)}\`)`).join('；')}`,
        );
      }

      const normalizedBody = shiftMarkdownHeadings(
        absolutizeMarkdownUrls((post.body ?? '').trim(), site),
        2,
      );
      lines.push('', normalizedBody);
    }
  }

  return `${lines.join('\n')}\n`;
}
