---
name: allen-blog
description: >-
  Write, illustrate, and save short personal technical essays ("小记录") for Allen's
  Astro blog from any project workspace without switching repositories. Use whenever
  the user says "写篇博客", "记到博客里", "把刚才这个点写成文章", "改一下某篇博客",
  or asks to turn an engineering insight, debugging story, or thought into a blog post.
---

# Allen 博客写作技能

在**任意项目目录**的对话里，把刚遇到的一个有意思的工程小点或思考，写成 Allen 博客里的「小记录」，并直接写入博客仓（无需切换工作区）。

## 仓库与格式事实

- **博客仓定位**：不写死本机路径，优先读取 `ALLEN_BLOG_DIR`，否则从本 Skill 所在目录反推 Git 根目录（软链同样有效）
- **文章路径**：`src/content/posts/<slug>.md`（单文件平铺，兼容 Pages CMS）
- **配图路径**：`public/uploads/<slug>-<nn>.webp`（正文用 `/uploads/<slug>-<nn>.webp` 引用）
- **风格参考**：写之前可先扫一眼 `src/content/posts/reservoir-and-drain.md` 校准语感
- **Frontmatter**：

```yaml
---
title: "标题"
description: "一句话摘要"
pubDate: YYYY-MM-DD
topic: "自由填写，如 随笔 / 系统与存储 / AI 工程（页面按文章动态生成分类）"
keywords: ["核心技术词1", "核心技术词2"] # 可选，建议 2–4 个；仅写入 JSON-LD 与文章元数据，不改标题
related: ["可选-强关联文章slug"] # 可省略；不填时自动按同分类补位
draft: false
---
```

## 怎么写

- **博客是博客，笔记是笔记**：不照搬大而全的项目文档或学习笔记。一篇只讲透一个具体的小切口，通常千把字（3–5 分钟读完），话说到位就停。
- **标题保持随笔感，搜索词留在隐形元数据与自然行文里**：不要为了 SEO 给标题硬加括号或堆技术词；把核心技术词自然写进 `description`（一句话摘要）、`keywords`（2–4 个精准术语）、英文 `slug`、图片 `alt` 文本和正文首段即可。
- **文风参照史铁生**：要的是他文字里的诚实、平视、沉静与留白——从小物件或自己走过的弯路起笔，慢慢把道理剥出来，不端专家架子，不写说教总结，也别拿苦难/夕阳等意象硬套代码。写得像真人随笔，可以保留温和的自嘲与贴身的日常小画面（笑自己的习惯与笨办法），避开 AI 腔、抖机灵、互联网热词，也别用“冷汗就下来了”“后背发凉”“心里凉了半截”这类戏太足的惊悚转折，同时别为了避错把文字磨成干巴巴的说明文。
- **代码克制**：只在真能印证观点时贴几行核心代码，不贴整屏样板。
- **严格脱敏**：来自公司或私有业务的经历，彻底抽离业务名、人名、域名和数据后再写。

## 什么时候配图、配什么风格

- **按“脑内模拟成本”决定配图，单图只讲一件事（通常 1–3 张）**：纯文字已经顺畅的随笔不硬凑，也绝不配装饰性封面图；但只要读者需要在脑子里同时追踪两条并发时间线、多步数据流转、状态机跳变、指针/索引结构，或“先出事、再封口”这类两幕戏，就该顺手给每一幕各配一张聚焦的白板图——宁可拆成两张舒展的小图，也不要省掉事故现场或把两三件事挤进同一张图里。
- **分享封面图全自动，不要为了分享额外生图**：构建期会自动把正文第一张 `/uploads/*.webp` 白板图无缝补边转为 `1200×630` 的 `/og/<slug>.jpg` 作为 `og:image`；无图纯文字随笔会自动复用手写签名默认图 `/og-default.jpg`。只有在确实需要自定义分享图时，才在 Frontmatter 填 `ogImage`。
- **优先调生图模型画 Excalidraw 白板手绘风**：用暖白草稿纸底（`#f8f6ef`，保证夜间模式下也像贴在书页里的一张清晰白板纸）、手绘炭笔线条与淡彩斜线排线，风格轻松干净，中文标注简短清晰。生成后务必**肉眼检查一遍图片**确认汉字无错笔/乱码，再用 `sharp` 压成轻量 `.webp` 存进 `public/uploads/`。若当前环境无法调用生图模型，再退回生成简洁的手绘风 SVG。
- **图注自然居中**：图片后空一行写单行斜体即可（站点已默认居中），用一句平常话点题，不加「图 1 —」这类教材编号。

## 跨项目直写流程

1. 先动态解析博客仓根目录 `BLOG_DIR`（支持换电脑后克隆到任意目录）：
   ```bash
   SKILL_REAL="$(cd -P "${SKILL_DIR:-$HOME/.agents/skills/allen-blog}" 2>/dev/null && pwd)"
   BLOG_DIR="${ALLEN_BLOG_DIR:-$([ -n "$SKILL_REAL" ] && git -C "$SKILL_REAL" rev-parse --show-toplevel 2>/dev/null)}"
   ```
   （若本次是从博客仓本地 `.agents/skills/allen-blog/SKILL.md` 直接加载的，把 `SKILL_DIR` 设为该 `SKILL.md` 所在目录；若软链不存在，也可在用户常见目录查找 `by-allen.github.io` 或 `XiaoYu994.github.io`。）
2. 若找到有效博客仓（确认 `$BLOG_DIR/package.json` 中 `"name"` 为 `"allen-blog"`）：
   - 先用 `git -C "$BLOG_DIR" status -s` 确认没有冲突改动；
   - 写入文章与配图，跑 `pnpm --dir "$BLOG_DIR" check && pnpm --dir "$BLOG_DIR" build` 验证通过；
   - **不要擅自 `git push`**，把文章路径链接和概览交给用户确认，用户也可随时去 `app.pagescms.org` 网页微调。
3. 如果当前机器没有克隆博客仓：直接输出完整 Frontmatter、Markdown 正文与生成的图片，方便用户贴进 Pages CMS。
