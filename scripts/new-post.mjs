#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const rawSlug = process.argv[2];
if (!rawSlug) {
  console.error('用法: pnpm new <slug> [标题]');
  console.error('示例: pnpm new reservoir-and-drain "蓄水池和排水管"');
  process.exit(1);
}

const slug = rawSlug.replace(/\.md$/i, '').trim();
const title = process.argv[3] || slug;
const now = new Date();
const y = now.getFullYear();
const m = String(now.getMonth() + 1).padStart(2, '0');
const d = String(now.getDate()).padStart(2, '0');
const today = `${y}-${m}-${d}`;

const dest = path.resolve('src/content/posts', `${slug}.md`);
if (fs.existsSync(dest)) {
  console.error(`文件已存在: ${dest}`);
  process.exit(1);
}

const content = `---
title: ${JSON.stringify(title)}
description: ""
pubDate: ${today}
topic: "随笔"
draft: false
---

`;

fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, content, 'utf8');
console.log(`已创建: src/content/posts/${slug}.md`);
