import siteData from './site.json';

export interface SelectedWork {
  name: string;
  description: string;
  href: string;
}

export interface SiteConfig {
  title: string;
  author: string;
  description: string;
  intro: string;
  githubUrl: string;
  email: string;
  featuredPosts?: string[] | null;
  works: SelectedWork[];
}

export const SITE: SiteConfig = siteData;

export function getIntroParagraphs(): string[] {
  return SITE.intro
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}
