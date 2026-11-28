// 零依赖静态博客生成器（walker 风格布局）
// 用法: node build.mjs
import { readdir, readFile, writeFile, mkdir, copyFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const CONTENT_DIR = join(ROOT, 'content');
const POSTS_DIR = join(CONTENT_DIR, 'posts');
const PAGES_DIR = join(CONTENT_DIR, 'pages');
const ASSETS_DIR = join(ROOT, 'assets');
const DIST_DIR = join(ROOT, 'dist');

const SITE = {
  title: '插电像素眼',
  subtitle: '记录代码、阅读与生活的思考',
  author: '插电像素眼',
  description: '一个关于技术、阅读与生活的个人博客',
  url: process.env.SITE_URL || 'https://sgp2000.github.io',
  lang: 'zh-CN',
};

// IndexNow 密钥（Bing / Yandex / Naver 主动收录）
const INDEXNOW_KEY = '7021ff04769ce00cdfb0e536ee0f4e8b';

// ---------- 工具 ----------
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHtml(s) {
  return String(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function jsonLd(data) {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const meta = {};
  let body = raw;
  if (m) {
    body = m[2];
    for (const line of m[1].split(/\r?\n/)) {
      const mm = line.match(/^([A-Za-z0-9_]+)\s*:\s*(.*)$/);
      if (!mm) continue;
      let val = mm[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (val.startsWith('[') && val.endsWith(']')) {
        val = val.slice(1, -1).split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      }
      meta[mm[1]] = val;
    }
  }
  return { meta, body };
}

function mdToHtml(md) {
  const lines = md.split(/\r?\n/);
  const out = [];
  let i = 0;
  let inCode = false;
  let codeLang = '';
  let codeBuf = [];
  let inList = false;
  let listType = '';
  let inQuote = false;
  let quoteBuf = [];

  const flushList = () => {
    if (inList) {
      out.push(inList === 'ul' ? '</ul>' : '</ol>');
      inList = false;
      listType = '';
    }
  };
  const flushQuote = () => {
    if (inQuote) {
      out.push('<blockquote>', mdToHtml(quoteBuf.join('\n')), '</blockquote>');
      inQuote = false;
      quoteBuf = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    const fence = line.match(/^```(\w*)\s*$/);
    if (fence) {
      if (!inCode) {
        flushList(); flushQuote();
        inCode = true; codeLang = fence[1] || ''; codeBuf = [];
      } else {
        const code = escapeHtml(codeBuf.join('\n'));
        out.push(`<pre><code${codeLang ? ` class="language-${codeLang}"` : ''}>${code}</code></pre>`);
        inCode = false; codeLang = '';
      }
      i++; continue;
    }
    if (inCode) { codeBuf.push(line); i++; continue; }

    if (line.trim().startsWith('>')) {
      flushList();
      inQuote = true;
      quoteBuf.push(line.replace(/^\s*>\s?/, ''));
      i++; continue;
    } else { flushQuote(); }

    if (line.trim() === '') { flushList(); i++; continue; }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flushList();
      const lvl = h[1].length;
      out.push(`<h${lvl}>${inline(h[2])}</h${lvl}>`);
      i++; continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushList(); out.push('<hr>'); i++; continue;
    }
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ol) {
      if (!inList || listType !== 'ol') { flushList(); out.push('<ol>'); inList = 'ol'; listType = 'ol'; }
      out.push(`<li>${inline(ol[1])}</li>`);
      i++; continue;
    }
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    if (ul) {
      if (!inList || listType !== 'ul') { flushList(); out.push('<ul>'); inList = 'ul'; listType = 'ul'; }
      out.push(`<li>${inline(ul[1])}</li>`);
      i++; continue;
    }
    flushList();
    let para = [line];
    while (i + 1 < lines.length && lines[i + 1].trim() !== '' &&
           !/^(#{1,6}\s|```|>|[-*+]\s|\d+\.\s|(-{3,}|\*{3,}|_{3,})\s*$)/.test(lines[i + 1])) {
      i++; para.push(lines[i]);
    }
    out.push(`<p>${inline(para.join(' '))}</p>`);
    i++;
  }
  flushList(); flushQuote();
  if (inCode) {
    const code = escapeHtml(codeBuf.join('\n'));
    out.push(`<pre><code>${code}</code></pre>`);
  }
  return out.join('\n');
}

function inline(text) {
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_m, alt, url, title) => `<img src="${url}" alt="${escapeHtml(alt)}"${title ? ` title="${escapeHtml(title)}"` : ''} loading="lazy">`);
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_m, t, url, title) => `<a href="${url}"${title ? ` title="${escapeHtml(title)}"` : ''} rel="noopener">${t}</a>`);
  text = text.replace(/`([^`]+)`/g, (_m, c) => `<code>${escapeHtml(c)}</code>`);
  text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  text = text.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  return text;
}

function readingTime(html) {
  const words = stripHtml(html).replace(/\s/g, '');
  return Math.max(1, Math.ceil(words.length / 400));
}

function fmtDate(d) {
  const dt = new Date(d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function slugify(s) {
  return String(s).trim().toLowerCase()
    .replace(/[^\w\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'post';
}

// ---------- 图标（内联 SVG）----------
const ICON = {
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M3 12h18M3 18h18"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
  sun: '<svg class="icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
  moon: '<svg class="icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>',
  rss: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1.6" fill="currentColor" stroke="none"/></svg>',
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m2 7 10 6 10-6"/></svg>',
  github: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2A10 10 0 0 0 2 12c0 4.42 2.87 8.17 6.84 9.5.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.46-1.16-1.11-1.47-1.11-1.47-.9-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.5 9.5 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 22 12 10 10 0 0 0 12 2z"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>',
  archive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v12h14V8"/><path d="M10 12h4"/></svg>',
  tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 13.4 12 22l-9-9V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5" fill="currentColor" stroke="none"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>',
  article: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l5 5v13H6z"/><path d="M14 3v6h6"/><path d="M9 13h7M9 17h7"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
};

function themeBtn(extra = '') {
  return `<button class="icon-btn theme-toggle ${extra}" type="button" aria-label="切换深浅色" title="切换深浅色">${ICON.sun}${ICON.moon}</button>`;
}

// ---------- 模板 ----------
function layout({ title, desc, body, path = '', canonicalPath = '/', type = 'website', noindex = false, extraHead = '', structured = [] }) {
  const pageTitle = title ? `${title} · ${SITE.title}` : `${SITE.title} · ${SITE.subtitle}`;
  const description = desc || SITE.description;
  const canonical = `${SITE.url}${canonicalPath.split('/').map(encodeURIComponent).join('/')}`;
  const ogImage = `${SITE.url}/assets/og/home.jpg`;
  return `<!doctype html>
<html lang="${SITE.lang}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>try{var t=localStorage.getItem('theme');if(!t)t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.setAttribute('data-theme',t);}catch(e){}</script>
<title>${escapeHtml(pageTitle)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="author" content="${escapeHtml(SITE.author)}">
${noindex ? '<meta name="robots" content="noindex">' : '<meta name="robots" content="index,follow,max-image-preview:large">'}
${noindex ? '' : `<link rel="canonical" href="${escapeHtml(canonical)}">`}
<meta name="theme-color" content="#10b981" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#282a36" media="(prefers-color-scheme: dark)">
<link rel="alternate" type="application/rss+xml" title="${escapeHtml(SITE.title)} · RSS" href="${path}feed.xml">
<meta property="og:site_name" content="${escapeHtml(SITE.title)}">
<meta property="og:locale" content="zh_CN">
<meta property="og:title" content="${escapeHtml(pageTitle)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:type" content="${type}">
<meta property="og:url" content="${escapeHtml(canonical)}">
<meta property="og:image" content="${escapeHtml(ogImage)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${escapeHtml(SITE.title)}">
<meta name="twitter:card" content="summary_large_image">
${extraHead}
<link rel="icon" href="${path}assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${path}assets/style.css">
${structured.map(jsonLd).join('\n')}
</head>
<body>
<a class="skip-link" href="#main">跳到正文</a>

<div class="mobile-bar">
  <button class="icon-btn menu-btn" id="menu-btn" type="button" aria-label="打开菜单" aria-expanded="false" aria-controls="sidebar">${ICON.menu}</button>
  <a class="mobile-brand" href="${path}index.html">
    <img src="${path}assets/avatar.svg" alt="" width="36" height="36">
    <span>${SITE.title}</span>
  </a>
  <div class="mobile-actions"><button class="icon-btn search-open" type="button" aria-label="搜索" title="搜索">${ICON.search}</button>${themeBtn()}</div>
</div>

<div class="layout">
  <aside id="sidebar" class="sidebar" aria-label="侧边栏">
    <div class="sidebar-inner">
      <div class="sidebar-top">
        <button class="icon-btn search-open" type="button" aria-label="搜索" title="搜索 (Ctrl K)">${ICON.search}</button>
        ${themeBtn()}
        <button class="icon-btn menu-close" id="menu-close" type="button" aria-label="关闭菜单">${ICON.close}</button>
      </div>
      <a class="sidebar-avatar" href="${path}index.html">
        <img class="avatar" src="${path}assets/avatar.svg" alt="${SITE.title}" width="96" height="96">
      </a>
      <p class="site-title">${SITE.title}</p>
      <p class="site-tagline">${SITE.subtitle}</p>
      <div class="social">
        <a href="${path}feed.xml" aria-label="RSS" title="RSS">${ICON.rss}</a>
        <a href="mailto:your@email.com" aria-label="Email" title="Email">${ICON.mail}</a>
        <a href="https://github.com/" target="_blank" rel="noopener" aria-label="GitHub" title="GitHub">${ICON.github}</a>
      </div>
      <nav class="side-nav" aria-label="主导航">
        <a href="${path}index.html" data-nav="home">${ICON.home}<span>首页</span></a>
        <a href="${path}archive.html" data-nav="archive">${ICON.archive}<span>归档</span></a>
        <a href="${path}tags.html" data-nav="tags">${ICON.tag}<span>标签</span></a>
        <a href="${path}links.html" data-nav="links">${ICON.link}<span>友链</span></a>
        <a href="${path}about.html" data-nav="about">${ICON.user}<span>关于</span></a>
      </nav>
    </div>
  </aside>
  <div class="mask" id="mask" aria-hidden="true"></div>
  <div class="content-wrapper">
    <main id="main">
${body}
    </main>
    <footer class="site-footer">
      <span>© ${new Date().getFullYear()} ${SITE.title}</span>
      <span class="sep">·</span>
      <a href="${path}feed.xml">RSS</a>
    </footer>
  </div>
</div>
<div class="search-overlay" id="search-overlay" hidden>
  <div class="search-dialog" role="dialog" aria-modal="true" aria-label="搜索文章">
    <div class="search-field">
      ${ICON.search}
      <input id="search-input" type="search" placeholder="输入关键词以搜索" autocomplete="off" spellcheck="false" aria-label="搜索关键词" aria-controls="search-results">
      <kbd class="search-kbd">Esc</kbd>
    </div>
    <div class="search-results" id="search-results" role="listbox" aria-label="搜索结果"></div>
  </div>
</div>
<script src="${path}assets/main.js" defer></script>
</body>
</html>`;
}

function coverHtml(post, i) {
  if (post.cover) return `<img src="${post.cover}" alt="" width="224" height="160" loading="lazy" decoding="async">`;
  const hue = (i * 47 + 158) % 360;
  const ch = (post.title || '拾').trim().charAt(0);
  return `<div class="cover-art" style="--h:${hue}"><span>${escapeHtml(ch)}</span></div>`;
}

function postItem(post, path, i) {
  const tags = post.tags.map((t) => `<a class="meta meta-tag" href="${path}tags.html#${encodeURIComponent(t)}">#${escapeHtml(t)}</a>`).join('');
  return `<article class="post-item">
    <a class="post-item-cover" href="${path}posts/${post.slug}.html" tabindex="-1" aria-hidden="true">${coverHtml(post, i)}</a>
    <div class="post-item-body">
      <a class="post-item-link" href="${path}posts/${post.slug}.html"><h2 class="post-item-title">${escapeHtml(post.title)}</h2></a>
      <p class="post-item-abstract">${escapeHtml(post.excerpt)}</p>
      <div class="post-item-meta">
        <span class="meta">${ICON.calendar}${fmtDate(post.date)}</span>
        <span class="meta">${ICON.clock}${post.readingTime} 分钟</span>
        ${tags}
      </div>
    </div>
  </article>`;
}

// 递归拷贝目录（含子目录，如 assets/covers/）
async function copyDir(src, dest) {
  await mkdir(dest, { recursive: true });
  for (const f of await readdir(src)) {
    const s = join(src, f);
    const d = join(dest, f);
    const st = await stat(s);
    if (st.isDirectory()) await copyDir(s, d);
    else await copyFile(s, d);
  }
}

// ---------- 主流程 ----------
async function main() {
  const postFiles = existsSync(POSTS_DIR) ? (await readdir(POSTS_DIR)).filter((f) => f.endsWith('.md')) : [];
  const posts = [];
  for (const f of postFiles) {
    const raw = await readFile(join(POSTS_DIR, f), 'utf8');
    const { meta, body } = parseFrontmatter(raw);
    const html = mdToHtml(body);
    const date = meta.date || '1970-01-01';
    const title = meta.title || f.replace(/\.md$/, '');
    const tags = Array.isArray(meta.tags) ? meta.tags : (meta.tags ? String(meta.tags).split(',').map((t) => t.trim()).filter(Boolean) : []);
    const excerpt = meta.excerpt || stripHtml(html).slice(0, 120) + '…';
    const slug = meta.slug || slugify(f.replace(/\.md$/, ''));
    posts.push({ title, date, tags, excerpt, slug, html, raw: body, cover: meta.cover || '', readingTime: readingTime(html) });
  }
  posts.sort((a, b) => new Date(b.date) - new Date(a.date));

  const pageFiles = existsSync(PAGES_DIR) ? (await readdir(PAGES_DIR)).filter((f) => f.endsWith('.md')) : [];
  const pages = [];
  for (const f of pageFiles) {
    const raw = await readFile(join(PAGES_DIR, f), 'utf8');
    const { meta, body } = parseFrontmatter(raw);
    const html = mdToHtml(body);
    const firstP = html.match(/<p>([\s\S]*?)<\/p>/);
    const text = stripHtml(firstP ? firstP[1] : html);
    pages.push({
      title: meta.title || f.replace(/\.md$/, ''),
      slug: meta.slug || f.replace(/\.md$/, ''),
      html,
      excerpt: meta.excerpt || (text.length > 120 ? text.slice(0, 120) + '…' : text),
    });
  }

  if (existsSync(DIST_DIR)) {
    const { rm } = await import('node:fs/promises');
    await rm(DIST_DIR, { recursive: true, force: true });
  }
  await mkdir(DIST_DIR, { recursive: true });
  await mkdir(join(DIST_DIR, 'posts'), { recursive: true });
  await mkdir(join(DIST_DIR, 'assets'), { recursive: true });

  if (existsSync(ASSETS_DIR)) {
    await copyDir(ASSETS_DIR, join(DIST_DIR, 'assets'));
  }

  // 发布台（不参与导航与 sitemap，noindex）
  const publishSrc = join(ROOT, 'tools', 'publish.html');
  if (existsSync(publishSrc)) {
    await copyFile(publishSrc, join(DIST_DIR, 'publish.html'));
  }

  const path = '';

  // 首页
  const homeBody = `
<h1 class="section-heading">${ICON.article}最新文章</h1>
<div class="post-list">
${posts.map((p, i) => postItem(p, path, i)).join('\n')}
</div>`;
  const websiteLd = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE.url}/#website`,
    name: SITE.title,
    alternateName: SITE.subtitle,
    url: `${SITE.url}/`,
    description: SITE.description,
    inLanguage: SITE.lang,
    author: { '@type': 'Person', name: SITE.author, url: `${SITE.url}/about.html` },
  };
  await writeFile(join(DIST_DIR, 'index.html'), layout({ title: '', desc: SITE.description, body: homeBody, path, canonicalPath: '/', structured: [websiteLd] }), 'utf8');

  // 文章页
  await Promise.all(posts.map(async (p, idx) => {
    const ppath = '../';
    const postUrl = `/posts/${p.slug}.html`;
    const prev = posts[idx + 1];
    const next = posts[idx - 1];
    let related = posts
      .filter((o) => o.slug !== p.slug)
      .map((o) => ({ post: o, n: o.tags.filter((t) => p.tags.includes(t)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n || new Date(b.post.date) - new Date(a.post.date))
      .slice(0, 3)
      .map((x) => x.post);
    if (!related.length) related = posts.filter((o) => o.slug !== p.slug).slice(0, 3);
    const relatedHtml = related.length ? `
<section class="related-posts" aria-label="相关文章">
  <h2 class="related-title">相关文章</h2>
  <ul class="related-list">
${related.map((o) => `    <li><a href="${ppath}posts/${o.slug}.html">${escapeHtml(o.title)}</a><span class="related-date">${fmtDate(o.date)}</span></li>`).join('\n')}
  </ul>
</section>` : '';
    const navLinks = `
<nav class="post-nav" aria-label="文章导航">
  ${prev ? `<a class="post-nav-prev" href="${ppath}posts/${prev.slug}.html"><span class="post-nav-label">上一篇</span><span class="post-nav-title">${escapeHtml(prev.title)}</span></a>` : '<span></span>'}
  ${next ? `<a class="post-nav-next" href="${ppath}posts/${next.slug}.html"><span class="post-nav-label">下一篇</span><span class="post-nav-title">${escapeHtml(next.title)}</span></a>` : '<span></span>'}
</nav>`;
    const isoDate = new Date(p.date).toISOString();
    const extraHead = [
      `<meta property="article:published_time" content="${isoDate}">`,
      ...p.tags.map((t) => `<meta property="article:tag" content="${escapeHtml(t)}">`),
    ].join('\n');
    const postLd = {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: p.title,
      description: p.excerpt,
      datePublished: isoDate,
      dateModified: isoDate,
      inLanguage: SITE.lang,
      author: { '@type': 'Person', name: SITE.author, url: `${SITE.url}/about.html` },
      publisher: {
        '@type': 'Organization',
        name: SITE.title,
        logo: { '@type': 'ImageObject', url: `${SITE.url}/assets/og/home.jpg` },
      },
      image: [`${SITE.url}/assets/og/home.jpg`],
      mainEntityOfPage: { '@type': 'WebPage', '@id': `${SITE.url}${postUrl}` },
      keywords: p.tags.join(','),
      articleSection: p.tags[0] || '随笔',
      isPartOf: { '@type': 'WebSite', '@id': `${SITE.url}/#website` },
    };
    const breadcrumbLd = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '首页', item: `${SITE.url}/` },
        { '@type': 'ListItem', position: 2, name: '归档', item: `${SITE.url}/archive.html` },
        { '@type': 'ListItem', position: 3, name: p.title, item: `${SITE.url}${postUrl}` },
      ],
    };
    const body = `
<article class="post">
  <header class="post-header">
    <h1 class="post-title">${escapeHtml(p.title)}</h1>
    <div class="post-meta">
      <span class="meta">${ICON.calendar}${fmtDate(p.date)}</span>
      <span class="meta">${ICON.clock}${p.readingTime} 分钟阅读</span>
      <span class="meta">${ICON.user}${escapeHtml(SITE.author)}</span>
      ${p.tags.map((t) => `<a class="meta meta-tag" href="${ppath}tags.html#${encodeURIComponent(t)}">#${escapeHtml(t)}</a>`).join('')}
    </div>
  </header>
  <div class="post-content">
${p.html}
  </div>
  ${relatedHtml}
  ${navLinks}
</article>`;
    await writeFile(join(DIST_DIR, 'posts', `${p.slug}.html`), layout({ title: p.title, desc: p.excerpt, body, path: ppath, canonicalPath: postUrl, type: 'article', extraHead, structured: [postLd, breadcrumbLd] }), 'utf8');
  }));

  // 归档页
  const years = {};
  posts.forEach((p) => {
    const y = new Date(p.date).getFullYear();
    (years[y] = years[y] || []).push(p);
  });
  const archiveBody = `
<section class="archive">
  <h1 class="page-title">归档</h1>
  <p class="page-sub">共 ${posts.length} 篇文章</p>
  ${Object.keys(years).sort((a, b) => b - a).map((y) => `
  <div class="archive-year">
    <h2>${y}</h2>
    <ul class="archive-list">
      ${years[y].map((p) => `<li><time datetime="${p.date}">${fmtDate(p.date).slice(5)}</time><a href="${path}posts/${p.slug}.html">${escapeHtml(p.title)}</a></li>`).join('\n')}
    </ul>
  </div>`).join('\n')}
</section>`;
  const archiveDesc = `插电像素眼的全部 ${posts.length} 篇文章，按年份归档。`;
  await writeFile(join(DIST_DIR, 'archive.html'), layout({
    title: '归档',
    desc: archiveDesc,
    body: archiveBody,
    path,
    canonicalPath: '/archive.html',
    structured: [{
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: '归档',
      description: archiveDesc,
      url: `${SITE.url}/archive.html`,
      inLanguage: SITE.lang,
      isPartOf: { '@type': 'WebSite', '@id': `${SITE.url}/#website` },
    }],
  }), 'utf8');

  // 标签页
  const tagMap = {};
  posts.forEach((p) => p.tags.forEach((t) => { (tagMap[t] = tagMap[t] || []).push(p); }));
  const sortedTags = Object.keys(tagMap).sort((a, b) => tagMap[b].length - tagMap[a].length);
  const tagsBody = `
<section class="tags-page">
  <h1 class="page-title">标签</h1>
  <p class="page-sub">共 ${sortedTags.length} 个标签</p>
  <div class="tag-cloud">
    ${sortedTags.map((t) => `<a class="tag-cloud-item" href="#${encodeURIComponent(t)}">#${escapeHtml(t)} <span>${tagMap[t].length}</span></a>`).join('\n')}
  </div>
  ${sortedTags.map((t) => `
  <div class="tag-group" id="${encodeURIComponent(t)}">
    <h2>#${escapeHtml(t)}</h2>
    <ul class="tag-post-list">
      ${tagMap[t].map((p) => `<li><time datetime="${p.date}">${fmtDate(p.date)}</time><a href="${path}posts/${p.slug}.html">${escapeHtml(p.title)}</a></li>`).join('\n')}
    </ul>
  </div>`).join('\n')}
</section>`;
  const tagsDesc = `插电像素眼的全部 ${sortedTags.length} 个标签，按文章数量排列。`;
  await writeFile(join(DIST_DIR, 'tags.html'), layout({
    title: '标签',
    desc: tagsDesc,
    body: tagsBody,
    path,
    canonicalPath: '/tags.html',
    structured: [{
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: '标签',
      description: tagsDesc,
      url: `${SITE.url}/tags.html`,
      inLanguage: SITE.lang,
      isPartOf: { '@type': 'WebSite', '@id': `${SITE.url}/#website` },
    }],
  }), 'utf8');

  // 页面（关于等）
  for (const pg of pages) {
    const body = `<article class="page"><h1 class="page-title">${escapeHtml(pg.title)}</h1><div class="post-content">${pg.html}</div></article>`;
    const pageUrl = `/${pg.slug}.html`;
    await writeFile(join(DIST_DIR, `${pg.slug}.html`), layout({
      title: pg.title,
      desc: pg.excerpt,
      body,
      path,
      canonicalPath: pageUrl,
      structured: [{
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: pg.title,
        description: pg.excerpt,
        url: `${SITE.url}${pageUrl}`,
        inLanguage: SITE.lang,
        isPartOf: { '@type': 'WebSite', '@id': `${SITE.url}/#website` },
      }],
    }), 'utf8');
  }

  // 404
  const notFoundBody = `<section class="not-found"><h1>404</h1><p>页面走丢了，<a href="/index.html">回首页看看</a>。</p></section>`;
  await writeFile(join(DIST_DIR, '404.html'), layout({ title: '404', desc: '页面不存在或已被移动，可以返回首页继续浏览其他文章。', body: notFoundBody, path: '/', noindex: true }), 'utf8');

  // RSS
  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>${escapeHtml(SITE.title)}</title>
<link>${SITE.url}</link>
<description>${escapeHtml(SITE.description)}</description>
<language>zh-CN</language>
<lastBuildDate>${new Date(posts[0] ? posts[0].date : Date.now()).toUTCString()}</lastBuildDate>
<atom:link href="${SITE.url}/feed.xml" rel="self" type="application/rss+xml"/>
${posts.slice(0, 20).map((p) => `
<item>
<title>${escapeHtml(p.title)}</title>
<link>${SITE.url}/posts/${p.slug}.html</link>
<guid>${SITE.url}/posts/${p.slug}.html</guid>
<pubDate>${new Date(p.date).toUTCString()}</pubDate>
<description>${escapeHtml(p.excerpt)}</description>
</item>`).join('')}
</channel>
</rss>`;
  await writeFile(join(DIST_DIR, 'feed.xml'), rss, 'utf8');

  // 搜索索引（客户端实时检索）
  const searchData = posts.map((p) => ({
    title: p.title,
    url: `/posts/${p.slug}.html`,
    excerpt: p.excerpt,
    tags: p.tags,
    date: fmtDate(p.date),
    text: stripHtml(p.html).slice(0, 1200),
  }));
  await writeFile(join(DIST_DIR, 'search.json'), JSON.stringify(searchData), 'utf8');

  // sitemap
  const latest = posts.length ? fmtDate(posts[0].date) : fmtDate(new Date());
  const urls = [
    { loc: `${SITE.url}/`, priority: '1.0', lastmod: latest },
    ...posts.map((p) => ({ loc: `${SITE.url}/posts/${p.slug}.html`, priority: '0.8', lastmod: fmtDate(p.date) })),
    ...pages.map((pg) => ({ loc: `${SITE.url}/${pg.slug}.html`, priority: '0.6', lastmod: latest })),
    { loc: `${SITE.url}/archive.html`, priority: '0.5', lastmod: latest },
    { loc: `${SITE.url}/tags.html`, priority: '0.5', lastmod: latest },
  ];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${escapeHtml(u.loc)}</loc><lastmod>${u.lastmod}</lastmod><priority>${u.priority}</priority></url>`).join('\n')}
</urlset>`;
  await writeFile(join(DIST_DIR, 'sitemap.xml'), sitemap, 'utf8');

  // robots
  await writeFile(join(DIST_DIR, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /publish.html\n\nSitemap: ${SITE.url}/sitemap.xml\n`, 'utf8');

  // IndexNow 验证密钥
  await writeFile(join(DIST_DIR, `${INDEXNOW_KEY}.txt`), INDEXNOW_KEY, 'utf8');

  // Cloudflare Pages 响应头（安全 + 缓存策略）
  const headers = `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: geolocation=(), microphone=(), camera=()
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'

/assets/*
  Cache-Control: public, max-age=604800

/publish.html
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://image.pollinations.ai; connect-src 'self' https://api.github.com https://image.pollinations.ai; font-src 'self'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'

/search.json
  Cache-Control: public, max-age=3600
`;
  await writeFile(join(DIST_DIR, '_headers'), headers, 'utf8');

  let count = 0; let size = 0;
  async function walk(dir) {
    for (const f of await readdir(dir)) {
      const fp = join(dir, f);
      const s = await stat(fp);
      if (s.isDirectory()) await walk(fp);
      else { count++; size += s.size; }
    }
  }
  await walk(DIST_DIR);
  console.log(`✓ 构建完成: ${count} 个文件, ${(size / 1024).toFixed(1)} KB → dist/`);
  console.log(`  文章: ${posts.length} 篇, 页面: ${pages.length} 个, 标签: ${sortedTags.length} 个`);
}

main().catch((e) => { console.error(e); process.exit(1); });
