import type { APIRoute, GetStaticPaths } from 'astro';
import {
  buildPostGraph,
  renderPostMarkdown,
  resolveSiteUrl,
  type PostGraph,
} from '../../lib/llms';
import { getPublishedPosts, postSlug, type PostEntry } from '../../lib/posts';

interface MarkdownRouteProps {
  post: PostEntry;
  allPosts: PostEntry[];
  graph: PostGraph;
}

export const getStaticPaths: GetStaticPaths = async () => {
  const allPosts = await getPublishedPosts();
  const graph = buildPostGraph(allPosts);

  return allPosts.map((post) => ({
    params: { slug: postSlug(post) },
    props: { post, allPosts, graph } satisfies MarkdownRouteProps,
  }));
};

export const GET: APIRoute = async ({ props, site }) => {
  const { post, allPosts, graph } = props as MarkdownRouteProps;
  const content = renderPostMarkdown(post, allPosts, resolveSiteUrl(site), graph);

  return new Response(content, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
    },
  });
};
