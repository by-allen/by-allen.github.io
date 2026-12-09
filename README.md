# Allen · 个人博客

680px 单轴衬线静态博客，基于 **Astro 5 + Tailwind CSS v4 + Noto Serif SC（本地切片）** 构建，分类按文章动态派生，内置轻量 `/search.json` 全文检索，内容全部以纯文本 Markdown 存于 Git。

## 日常写作与修改（两种方式共用同一份 Git 文件）

### 方式一：浏览器随时写/改（不用拉代码、不用装环境）
仓库根目录已内置 `.pages.yml`，直接打开 [app.pagescms.org](https://app.pagescms.org/) 使用 GitHub 账号登录并选择本仓库即可：
- 在线新建/修改文章（`src/content/posts/*.md`）、拖拽上传图片（自动存入 `public/uploads/`）；
- 在线修改首页个人介绍与代表作（`src/data/site.json`）以及关于页（`src/content/pages/about.md`）；
- 点保存直接提交 Commit 到 `main`，触发 GitHub Actions / Cloudflare Pages 自动构建上线。

*(不想用第三方页面时，也可直接在 GitHub 网页打开对应 `.md` 文件点编辑保存。)*

### 方式二：在任意项目让 AI 跨项目直写（全局 Skill）
仓库内的 `.agents/skills/allen-blog/SKILL.md` 已固化个人文风规范、Excalidraw 白板手绘配图标准与直写路径。本机软链到全局目录后：
```bash
ln -sfn "$(pwd)/.agents/skills/allen-blog" ~/.agents/skills/allen-blog
```
此后在任何其他项目开发时，直接跟 AI 说“把刚才这个点写成博客”，即可自动按统一文风与配图规范写进本仓库并完成构建检查。

### 方式三：本地命令行编写
```bash
pnpm install
pnpm new <slug> "文章标题"  # 快速新建一篇 src/content/posts/<slug>.md
pnpm dev                    # 本地热更新预览
pnpm check                  # Astro + TypeScript 类型检查
pnpm build                  # 静态构建（自动生成 /search.json 全文索引与 RSS）
pnpm preview                # 预览 dist/ 生产产物
```

## 部署上线

### GitHub Pages（已内置 Actions）
1. 推送 `main` 到 `XiaoYu994/XiaoYu994.github.io`；
2. 仓库 **Settings → Pages → Build and deployment → Source** 切换为 **GitHub Actions**；
3. 此后每次推送（包括在 Pages CMS 点保存）都会自动构建发布。

### Cloudflare Pages（绑定 `smallfish.cloud`）
- Build command: `pnpm build`
- Build output directory: `dist`
- 可选环境变量：`SITE_URL=https://blog.smallfish.cloud`

## 旧博客归档

原有 Hexo + Butterfly 静态站点快照保留在本地分支 `archive/hexo-2025`。
