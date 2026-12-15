---
name: allen-blog
description: |
  将任意项目对话中的工程思考、踩坑经历或随想写成 Allen 个人 Astro 博客的短篇技术随笔（「小记录」），按需生成白板配图并直接写入博客仓库，无需切换工作区。
  When to use:
    - 用户说「写篇博客」「记到博客里」「把刚才这个点写成文章」「改一下某篇博客」
    - 用户希望将工程洞察、排障故事或思考沉淀为对外发布的个人技术随笔
  When NOT to use:
    - 撰写项目内部文档、README、RFC、飞书云文档或 Notion 笔记
    - 修改博客站点本身的代码、样式、布局、配置或构建脚本（非文章内容创作/修订）
    - 仅在对话中复盘总结，用户未表示要写入或发布到博客
  Produces:
    - 博客文章：src/content/posts/<slug>.md（含合规 Frontmatter）
    - 按需配图：public/uploads/<slug>-<nn>.webp（本机未克隆博客仓时改为直接输出完整 Markdown 与图片）
---

# Allen 博客写作技能

在**任意项目目录**的对话里，创作或修订 Allen 博客的「小记录」，并直接落盘到博客仓（无需切换工作区）。

## 产物路径与 Frontmatter

- **文章路径**：`src/content/posts/<slug>.md`（单文件平铺，兼容 Pages CMS）
- **配图路径**：`public/uploads/<slug>-<nn>.webp`（正文用 `/uploads/<slug>-<nn>.webp` 引用）
- **Frontmatter**：

```yaml
---
title: "随笔感标题（不硬塞 SEO 词）"
description: "一句话摘要（自然融入核心技术词）"
pubDate: YYYY-MM-DD
updatedDate: YYYY-MM-DD # 可选，仅实质修订旧文时填写
topic: "自由填写，如 随笔 / 系统与存储 / AI 工程"
keywords: ["核心技术词1", "核心技术词2"] # 可选，建议 2–4 个，仅写入元数据
related: ["可选-强关联文章slug"] # 可省略；不填自动按同分类补位
draft: false
---
```

## 参考文档（按需读取）

- `references/style-and-visuals.md`：起草、修订或决定配图前读取（文风、SEO 隐形元数据、改旧文约定、Excalidraw 白板配图与 OG 图规则）。首次写作可顺手参考 `$BLOG_DIR/src/content/posts/reservoir-and-drain.md` 校准语感。
- `references/review-checklist.md`：新写或大幅修订完初稿后，交给独立终审子代理使用。

## 执行流程

1. **定位博客仓**：运行同目录下的 `scripts/resolve-blog-dir.sh` 获取 `BLOG_DIR`（优先 `ALLEN_BLOG_DIR`，其次由本 Skill 真实路径反推 Git 根目录，支持跨项目软链）。若脚本返回非 0（本机未克隆博客仓），跳过写仓步骤，直接输出完整 Frontmatter、正文与生成的图片供用户贴进 Pages CMS。
2. **检查仓库状态**：执行 `git -C "$BLOG_DIR" status -s` 确认无冲突改动；若为改旧文，先读取原文件，保留原 `slug` 与 `pubDate`。
3. **成文与按需配图**：严格脱敏（剥离公司/私有业务名、人名、域名与真实数据）；按 `references/style-and-visuals.md` 完成正文，需要配图时生成白板手绘风图片，**肉眼核验汉字无错笔**后用 `sharp` 压成 `.webp`。
4. **独立终审（条件触发）**：新写文章或大幅修订后，拉起一个干净上下文的只读子代理，**仅传入成稿全文与 `references/style-and-visuals.md`、`references/review-checklist.md`（严禁传入原业务项目的对话上下文）**，做脱敏盲审与陌生读者视角复核；根据返回的必改项/建议项修订（改错别字或微调个别句子时跳过；若当前运行环境不支持子代理，则退回主 Agent 逐条对照清单自查）。
5. **验证与交付**：写入文件后执行 `pnpm --dir "$BLOG_DIR" check && pnpm --dir "$BLOG_DIR" build` 验证通过；**不要主动执行 `git push`**，将文章路径与概览交给用户确认（用户也可随时去 `app.pagescms.org` 网页微调）。
