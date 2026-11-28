---
title: 用 300 行 Node.js 写一个零依赖静态博客生成器
date: 2026-11-22
tags: [Node.js, 前端, 教程]
excerpt: 不装任何 npm 包，只用 Node.js 标准库，从零实现一个 Markdown → HTML 的静态博客生成器，顺带理解静态站点的本质。
cover: assets/covers/node-static-blog.webp
---

静态站点生成器（SSG）早已不是新鲜事物：Hugo、Astro、Hexo、Eleventy……每一个都功能强大。但如果你和我一样，偶尔会好奇「它们到底做了什么」，最好的办法就是自己写一个。

这篇文章带你用 **300 行以内、零依赖**的 Node.js 代码，实现一个能跑的博客生成器——其实你现在正在看的这个博客，就是它生成的。

## 静态站点的本质

抛开所有花哨的功能，一个 SSG 只做三件事：

```
读取内容（Markdown）→ 套用模板（HTML）→ 输出静态文件
```

就这么简单。所谓「构建」，就是批量执行这个转换。

## 第一步：解析 Frontmatter

文章通常长这样：

```markdown
---
title: 我的第一篇文章
date: 2026-11-22
tags: [Node.js, 教程]
---

正文从这里开始……
```

用一个正则就能把 `---` 包裹的元数据抠出来，再逐行解析成对象：

```js
function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: raw };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^(\w+)\s*:\s*(.*)$/);
    if (mm) meta[mm[1]] = mm[2].trim().replace(/^["']|["']$/g, '');
  }
  return { meta, body: m[2] };
}
```

生产环境里你应该用 `gray-matter`，但理解原理之后，自己写一个也够用。

## 第二步：Markdown 转 HTML

完整的 Markdown 解析很复杂（CommonMark 规范有几百页），但博客常用的语法就那么几种：标题、段落、列表、引用、代码块、链接、图片、加粗斜体。

写一个**行扫描器**即可：逐行判断当前行属于哪种块级元素，维护「是否在代码块内」「是否在列表内」等状态，遇到空行就关闭上一个块。

核心思路：

```js
function mdToHtml(md) {
  const lines = md.split(/\r?\n/);
  const out = [];
  let inCode = false;
  for (const line of lines) {
    if (line.startsWith('```')) { inCode = !inCode; continue; }
    if (inCode) { /* 收集代码 */ continue; }
    if (line.match(/^###?\s/)) { /* 标题 */ }
    else if (line.match(/^[-*]\s/)) { /* 列表项 */ }
    else if (line.trim() === '') { /* 关闭块 */ }
    else { /* 段落 */ }
  }
  return out.join('\n');
}
```

行内元素（加粗、链接、代码）用一系列正则替换，注意**先替换长匹配再替换短匹配**（比如先 `***` 再 `**` 再 `*`）。

## 第三步：模板与输出

模板就是带占位符的 HTML 字符串。为了避免引入模板引擎，我直接用模板字符串拼接：

```js
function layout({ title, body }) {
  return `<!DOCTYPE html>
<html>
<head><title>${title}</title></head>
<body>${body}</body>
</html>`;
}
```

然后遍历所有文章，渲染首页、文章页、归档页、标签页，写入 `dist/`。最后用 `fs.copyFile` 把 CSS/JS 等静态资源拷过去。

## 为什么值得这么做

- **彻底理解了静态站点**：再去看 Astro 或 Hugo 的文档，你会发现它们只是把这套流程做得更极致、更通用。
- **完全可控**：想加什么功能（RSS、站点地图、阅读时长）直接改自己的代码，不用翻第三方插件文档。
- **零依赖，永不腐烂**：Node.js 标准库 API 极其稳定，这个脚本五年后大概率还能跑。而某个 SSG 的配置项，可能下个大版本就变了。

## 什么时候不该自己写

- 你需要多语言、i18n、复杂的分页、图片优化、增量构建——用成熟的 SSG。
- 你不想维护构建工具——直接用现成的。

但如果你的需求是「一个简单的个人博客」，自己写一个带来的掌控感和学习价值，远超那点开发时间。

> 工具是手段，理解才是目的。造轮子的意义，不在于轮子，而在于你终于知道轮子为什么是圆的。
