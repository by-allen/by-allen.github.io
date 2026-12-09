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

- **本地路径**：`/home/hy1xiao/code/XiaoYu994.github.io`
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
draft: false
---
```

## 怎么写

- **博客是博客，笔记是笔记**：不照搬大而全的项目文档或学习笔记。一篇只讲透一个具体的小切口，通常千把字（3–5 分钟读完），话说到位就停。
- **文风参照史铁生**：要的是他文字里的诚实、平视、沉静与留白——从小物件或自己走过的弯路起笔，慢慢把道理剥出来，不端专家架子，不写说教总结，也别拿苦难/夕阳等意象硬套代码。写得像真人随笔，避开 AI 腔和互联网黑话。
- **代码克制**：只在真能印证观点时贴几行核心代码，不贴整屏样板。
- **严格脱敏**：来自公司或私有业务的经历，彻底抽离业务名、人名、域名和数据后再写。

## 什么时候配图、配什么风格

- **看需要再配，宁缺毋滥**：碰到有画面感的比喻、数据流向、新旧方案对比、内存或并发时序这类“一眼看图比读两段字清楚”的地方，顺手配 1–2 张；纯文字已经很清楚的随笔不必硬凑，也不配装饰性封面图。
- **优先调生图模型画 Excalidraw 白板手绘风**：用暖白草稿纸底（`#f8f6ef`，保证夜间模式下也像贴在书页里的一张清晰白板纸）、手绘炭笔线条与淡彩斜线排线，风格轻松干净，中文标注简短清晰。生成后务必**肉眼检查一遍图片**确认汉字无错笔/乱码，再用 `sharp` 压成轻量 `.webp` 存进 `public/uploads/`。若当前环境无法调用生图模型，再退回生成简洁的手绘风 SVG。
- **图注自然居中**：图片后空一行写单行斜体即可（站点已默认居中），用一句平常话点题，不加「图 1 —」这类教材编号。

## 跨项目直写流程

1. 如果本地存在 `/home/hy1xiao/code/XiaoYu994.github.io`：
   - 先用 `git -C /home/hy1xiao/code/XiaoYu994.github.io status -s` 确认没有冲突改动；
   - 写入文章与配图，跑 `pnpm --dir /home/hy1xiao/code/XiaoYu994.github.io check && pnpm --dir /home/hy1xiao/code/XiaoYu994.github.io build` 验证通过；
   - **不要擅自 `git push`**，把文章路径链接和概览交给用户确认，用户也可随时去 `app.pagescms.org` 网页微调。
2. 如果当前机器没有克隆博客仓：直接输出完整 Frontmatter、Markdown 正文与生成的图片，方便用户贴进 Pages CMS。
