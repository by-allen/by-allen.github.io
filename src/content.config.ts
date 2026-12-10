import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const posts = defineCollection({
  loader: glob({ pattern: '**/[^_]*.md', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    seoTitle: z.string().trim().min(1).optional(),
    description: z.string(),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    topic: z.string().trim().min(1).default('随笔'),
    keywords: z
      .array(z.string().trim())
      .nullish()
      .transform((list) => list?.filter(Boolean)),
    ogImage: z.string().trim().min(1).optional(),
    related: z
      .array(z.string().trim())
      .nullish()
      .transform((list) => list?.filter(Boolean)),
    draft: z.boolean().default(false),
  }),
});

const pages = defineCollection({
  loader: glob({ pattern: '**/[^_]*.md', base: './src/content/pages' }),
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
  }),
});

export const collections = { posts, pages };
