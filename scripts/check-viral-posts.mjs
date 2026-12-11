#!/usr/bin/env node
/**
 * Viral post alert monitor for Allen's Astro blog.
 *
 * Queries GoatCounter's official JSON API for the last N hours (default 24h),
 * checks whether any blog post crossed a new milestone tier (e.g. 30 / 100 / 300 / 1000),
 * and sends a clean editorial email via SMTP (QQ/Foxmail or any standard SMTP server).
 */

import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';

const SITE_BASE_URL = (process.env.SITE_URL || 'https://by-allen.github.io').replace(/\/+$/, '');
const UMAMI_DASHBOARD_URL =
  process.env.UMAMI_DASHBOARD_URL ||
  'https://cloud.umami.is/analytics/us/websites/c7c19856-6868-47d2-95c8-83d0a3eef20c';

const WINDOW_HOURS = Math.max(1, Number.parseInt(process.env.WINDOW_HOURS || '24', 10) || 24);
const RESET_DAYS = Math.max(1, Number.parseInt(process.env.RESET_DAYS || '14', 10) || 14);
const STATE_FILE = process.env.STATE_FILE || '.cache/viral-alert-state.json';
const SEND_TEST_EMAIL = process.env.SEND_TEST_EMAIL === 'true' || process.argv.includes('--test');
const DRY_RUN = process.env.DRY_RUN === 'true' || process.argv.includes('--dry-run');

function parseTiers(raw) {
  const parsed = (raw || '30,100,300,1000,3000')
    .split(',')
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  return parsed.length > 0 ? Array.from(new Set(parsed)) : [30, 100, 300, 1000, 3000];
}

function normalizeGoatCounterSite(raw) {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\.goatcounter\.com.*$/i, '')
    .replace(/\/.*$/, '');
}

function loadLocalPostMeta() {
  const postsDir = path.resolve(process.cwd(), 'src/content/posts');
  const map = new Map();
  if (!fs.existsSync(postsDir)) return map;

  for (const file of fs.readdirSync(postsDir)) {
    if (!file.endsWith('.md')) continue;
    const slug = file.replace(/\.md$/, '');
    const content = fs.readFileSync(path.join(postsDir, file), 'utf8');
    const fm = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] || '';
    const titleMatch = fm.match(/^title:\s*(?:"([^"]+)"|'([^']+)'|(.+))\s*$/m);
    const topicMatch = fm.match(/^topic:\s*(?:"([^"]+)"|'([^']+)'|(.+))\s*$/m);
    const title = (titleMatch?.[1] || titleMatch?.[2] || titleMatch?.[3] || slug).trim();
    const topic = (topicMatch?.[1] || topicMatch?.[2] || topicMatch?.[3] || '').trim();
    map.set(slug, { title, topic });
  }
  return map;
}

function loadState(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.posts && typeof parsed.posts === 'object') {
      return parsed;
    }
  } catch {
    // First run or cache miss
  }
  return { version: 1, updatedAt: null, posts: {} };
}

function saveState(filePath, state) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

function extractPostSlug(rawPath) {
  if (!rawPath) return null;
  const cleaned = rawPath.split('?')[0].split('#')[0].replace(/^\/+/, '').replace(/\/+$/, '');
  const match = cleaned.match(/^posts\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function toHourAlignedRange(windowHours) {
  const now = new Date();
  // Round end UP to next hour so the current partial hour is always included by GoatCounter.
  const end = new Date(now);
  end.setUTCMinutes(0, 0, 0);
  if (now.getUTCMinutes() > 0 || now.getUTCSeconds() > 0 || now.getUTCMilliseconds() > 0) {
    end.setUTCHours(end.getUTCHours() + 1);
  }
  const start = new Date(end.getTime() - windowHours * 60 * 60 * 1000);
  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

async function goatCounterGet(site, token, apiPath, params = {}) {
  const url = new URL(`https://${site}.goatcounter.com${apiPath}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }

  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'allen-blog-viral-alert/1.0',
    },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GoatCounter API ${res.status} on ${apiPath}: ${body.slice(0, 300)}`);
  }
  return res.json();
}

async function fetchTopReferrers(site, token, pathIds, range) {
  const merged = new Map();
  for (const pathId of pathIds) {
    try {
      const data = await goatCounterGet(site, token, `/api/v0/stats/hits/${pathId}`, {
        start: range.startIso,
        end: range.endIso,
      });
      const refs = Array.isArray(data?.refs) ? data.refs : [];
      for (const item of refs) {
        const name = (item?.name || '').trim() || '直接访问 / 无来源';
        const count = Number(item?.count || 0);
        if (count > 0) {
          merged.set(name, (merged.get(name) || 0) + count);
        }
      }
      // Stay comfortably within GoatCounter's 4 req/s limit.
      await new Promise((r) => setTimeout(r, 300));
    } catch (err) {
      console.warn(`[warn] Failed to fetch referrers for path_id=${pathId}: ${err.message}`);
    }
  }

  return [...merged.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatChinaTime(date = new Date()) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function buildEmailContent({ site, triggered, topPosts, totalSiteHits, tiers, isTest }) {
  const gcDashboardUrl = `https://${site}.goatcounter.com/`;
  const checkedAt = formatChinaTime();

  let subject;
  if (triggered.length === 1) {
    subject = `🔥 博文热度提醒：《${triggered[0].title}》${WINDOW_HOURS}h 突破 ${triggered[0].tier} 次访问`;
  } else if (triggered.length > 1) {
    subject = `🔥 博文热度提醒：${triggered.length} 篇文章 ${WINDOW_HOURS}h 访问突破新档位`;
  } else {
    subject = `✅ 博客热度监控测试：配置验证通过（${WINDOW_HOURS}h 全站 ${totalSiteHits} 次访问）`;
  }

  const displayList = triggered.length > 0 ? triggered : topPosts.slice(0, 5);

  const cardsHtml =
    displayList.length > 0
      ? displayList
          .map((item) => {
            const url = `${SITE_BASE_URL}/posts/${item.slug}/`;
            const badge = item.tier
              ? `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#b85a3a;color:#faf9f5;font-size:12px;font-weight:600;">${WINDOW_HOURS}h 突破 ${item.tier} 次</span>`
              : `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#e9e6dc;color:#45443e;font-size:12px;">当前排行</span>`;
            const topicTag = item.topic
              ? `<span style="color:#858279;font-size:12px;margin-left:8px;">${escapeHtml(item.topic)}</span>`
              : '';
            const refsHtml =
              item.referrers && item.referrers.length > 0
                ? `<div style="margin-top:10px;font-size:13px;color:#45443e;">
                    <span style="color:#858279;">主要来源：</span>${item.referrers
                      .map((r) => `${escapeHtml(r.name)} (${r.count})`)
                      .join(' · ')}
                  </div>`
                : '';

            return `
              <div style="background:#ffffff;border:1px solid #e9e6dc;border-radius:10px;padding:16px 18px;margin-bottom:12px;">
                <div style="margin-bottom:8px;">${badge}${topicTag}</div>
                <div style="font-size:17px;font-weight:600;line-height:1.45;margin-bottom:6px;">
                  <a href="${url}" style="color:#161614;text-decoration:none;">${escapeHtml(item.title)}</a>
                </div>
                <div style="font-size:14px;color:#45443e;">
                  过去 ${WINDOW_HOURS} 小时访问：<strong style="color:#b85a3a;font-size:16px;">${item.count}</strong> 次
                  &nbsp;·&nbsp;
                  <a href="${url}" style="color:#b85a3a;text-decoration:none;">查看文章 ↗</a>
                </div>
                ${refsHtml}
              </div>`;
          })
          .join('')
      : `<div style="background:#ffffff;border:1px solid #e9e6dc;border-radius:10px;padding:16px 18px;color:#858279;font-size:14px;">
           过去 ${WINDOW_HOURS} 小时暂无单篇博文访问记录（配置已连通，等有流量后达到阈值会自动发信）。
         </div>`;

  const introLine =
    triggered.length > 0
      ? `你的博客有 ${triggered.length} 篇文章在过去 ${WINDOW_HOURS} 小时内突破了设定的热度档位：`
      : `这是一封手动触发的测试邮件，GoatCounter API 与 SMTP 发信通道均已正常工作（当前监控档位：${tiers.join(' / ')}）。`;

  const html = `<!doctype html>
<html lang="zh-CN">
  <body style="margin:0;padding:24px 12px;background:#faf9f5;color:#161614;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;">
    <div style="max-width:600px;margin:0 auto;">
      <div style="border-bottom:1px solid #e9e6dc;padding-bottom:14px;margin-bottom:20px;">
        <div style="font-size:20px;font-weight:600;color:#161614;">Allen 博客热度提醒</div>
        <div style="font-size:12px;color:#858279;margin-top:4px;">检查时间：${checkedAt} (UTC+8) · 全站 ${WINDOW_HOURS}h 总访问：${totalSiteHits} 次</div>
      </div>

      <p style="font-size:14px;line-height:1.7;color:#45443e;margin:0 0 16px;">${escapeHtml(introLine)}</p>

      ${cardsHtml}

      <div style="margin-top:20px;padding-top:14px;border-top:1px solid #e9e6dc;font-size:13px;color:#858279;">
        快捷入口：
        <a href="${gcDashboardUrl}" style="color:#b85a3a;text-decoration:none;margin-right:12px;">GoatCounter 后台 ↗</a>
        <a href="${UMAMI_DASHBOARD_URL}" style="color:#b85a3a;text-decoration:none;margin-right:12px;">Umami 后台 ↗</a>
        <a href="${SITE_BASE_URL}" style="color:#45443e;text-decoration:none;">博客首页 ↗</a>
      </div>
      ${
        isTest
          ? `<div style="margin-top:10px;font-size:12px;color:#aba89e;">提示：测试邮件不会修改已触发的档位缓存。</div>`
          : ''
      }
    </div>
  </body>
</html>`;

  const textLines = [
    `Allen 博客热度提醒 (${checkedAt} UTC+8)`,
    `全站 ${WINDOW_HOURS}h 总访问：${totalSiteHits} 次`,
    '',
    introLine,
    '',
    ...displayList.map((item) => {
      const refs =
        item.referrers?.length > 0
          ? ` | 来源：${item.referrers.map((r) => `${r.name}(${r.count})`).join(', ')}`
          : '';
      const tierLabel = item.tier ? `[突破 ${item.tier}] ` : '';
      return `- ${tierLabel}${item.title}：${item.count} 次 (${SITE_BASE_URL}/posts/${item.slug}/)${refs}`;
    }),
    '',
    `GoatCounter 后台：${gcDashboardUrl}`,
    `Umami 后台：${UMAMI_DASHBOARD_URL}`,
  ];

  return { subject, html, text: textLines.join('\n') };
}

async function sendEmail({ subject, html, text }) {
  const host = (process.env.SMTP_HOST || 'smtp.qq.com').trim();
  const port = Number.parseInt(process.env.SMTP_PORT || '465', 10) || 465;
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const to = (process.env.ALERT_TO_EMAIL || user).trim();

  if (!user || !pass || !to) {
    throw new Error('Missing SMTP_USER / SMTP_PASS / ALERT_TO_EMAIL environment variables.');
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });

  const info = await transporter.sendMail({
    from: `"Allen Blog Alert" <${user}>`,
    to,
    subject,
    text,
    html,
  });

  console.log(`[mail] Sent "${subject}" to ${to} (messageId=${info.messageId})`);
}

async function main() {
  const site = normalizeGoatCounterSite(process.env.GOATCOUNTER_SITE);
  const token = (process.env.GOATCOUNTER_API_TOKEN || '').trim();
  const tiers = parseTiers(process.env.VIRAL_TIERS);

  if (!site || !token) {
    console.log(
      '[skip] GOATCOUNTER_SITE or GOATCOUNTER_API_TOKEN is not configured yet. Skipping check.',
    );
    return;
  }

  const range = toHourAlignedRange(WINDOW_HOURS);
  console.log(
    `[check] Querying ${site}.goatcounter.com (${range.startIso} -> ${range.endIso}), tiers=${tiers.join(',')}`,
  );

  const hitsData = await goatCounterGet(site, token, '/api/v0/stats/hits', {
    start: range.startIso,
    end: range.endIso,
    limit: 100,
  });

  const rawHits = Array.isArray(hitsData?.hits) ? hitsData.hits : [];
  const totalSiteHits = Number(hitsData?.total || 0);
  const localMeta = loadLocalPostMeta();

  // Merge paths like /posts/foo and /posts/foo/ into one entry per slug.
  const bySlug = new Map();
  for (const row of rawHits) {
    const slug = extractPostSlug(row?.path);
    if (!slug) continue;
    const count = Number(row?.count || 0);
    const meta = localMeta.get(slug);
    const existing = bySlug.get(slug);
    if (existing) {
      existing.count += count;
      if (row?.path_id) existing.pathIds.push(row.path_id);
    } else {
      bySlug.set(slug, {
        slug,
        title: meta?.title || row?.title || slug,
        topic: meta?.topic || '',
        count,
        pathIds: row?.path_id ? [row.path_id] : [],
        referrers: [],
      });
    }
  }

  const rankedPosts = [...bySlug.values()].sort((a, b) => b.count - a.count);
  console.log(
    `[stats] Total site hits (${WINDOW_HOURS}h): ${totalSiteHits}; tracked posts with hits: ${rankedPosts.length}`,
  );

  const state = loadState(STATE_FILE);
  const nowMs = Date.now();
  const resetCutoffMs = RESET_DAYS * 24 * 60 * 60 * 1000;

  // Reset stale milestones for posts that have been quiet for RESET_DAYS.
  for (const [slug, prev] of Object.entries(state.posts)) {
    const currentCount = bySlug.get(slug)?.count || 0;
    const lastAlertMs = prev?.lastAlertAt ? Date.parse(prev.lastAlertAt) : 0;
    if (currentCount < tiers[0] && lastAlertMs > 0 && nowMs - lastAlertMs > resetCutoffMs) {
      delete state.posts[slug];
    }
  }

  const triggered = [];
  for (const post of rankedPosts) {
    let crossedTier = 0;
    for (const tier of tiers) {
      if (post.count >= tier) crossedTier = tier;
    }
    const prevTier = Number(state.posts[post.slug]?.highestTier || 0);
    if (crossedTier > 0 && crossedTier > prevTier) {
      triggered.push({ ...post, tier: crossedTier });
    }
  }

  if (triggered.length === 0 && !SEND_TEST_EMAIL) {
    console.log('[ok] No post crossed a new viral threshold.');
    saveState(STATE_FILE, state);
    return;
  }

  // Enrich triggered posts (or top 3 posts in test mode) with top referrers.
  const toEnrich = triggered.length > 0 ? triggered : rankedPosts.slice(0, 3);
  for (const item of toEnrich) {
    if (item.pathIds.length > 0) {
      item.referrers = await fetchTopReferrers(site, token, item.pathIds, range);
    }
  }

  const email = buildEmailContent({
    site,
    triggered,
    topPosts: toEnrich,
    totalSiteHits,
    tiers,
    isTest: SEND_TEST_EMAIL && triggered.length === 0,
  });

  if (DRY_RUN) {
    console.log('[dry-run] Subject:', email.subject);
    console.log(email.text);
    return;
  }

  await sendEmail(email);

  // Only persist newly crossed tiers after email delivery succeeds.
  if (triggered.length > 0) {
    const nowIso = new Date().toISOString();
    for (const item of triggered) {
      state.posts[item.slug] = {
        highestTier: item.tier,
        lastCount: item.count,
        lastAlertAt: nowIso,
      };
    }
  }
  saveState(STATE_FILE, state);
}

main().catch((err) => {
  console.error('[error]', err);
  process.exitCode = 1;
});
