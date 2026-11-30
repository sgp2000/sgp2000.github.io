#!/usr/bin/env python3
"""把 inbox/ 里的文档转换成 Markdown 文章并生成封面。

支持:
  - .md / .markdown           直接发布
  - .docx/.doc/.odt/.html/.epub/.rtf  用 pandoc 转换（自动抽取图片）
  - .pdf/.pptx/.ppt/.xlsx/.xls/.csv   用 markitdown 转换
  - 同名图片作为封面，自动转 WebP
  - 没有封面时调用免费生图接口生成一张
"""
import datetime
import io
import os
import pathlib
import re
import shutil
import subprocess
import sys
import unicodedata
import uuid
from urllib.parse import quote

import requests
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[1]
INBOX = ROOT / "inbox"
POSTS = ROOT / "content" / "posts"
COVERS = ROOT / "assets" / "covers"
MEDIA_ROOT = ROOT / "assets" / "inbox"

TODAY = datetime.date.today().isoformat()

MD_EXT = {".md", ".markdown"}
PANDOC_EXT = {".docx", ".doc", ".odt", ".html", ".htm", ".epub", ".rtf"}
MARKITDOWN_EXT = {".pdf", ".pptx", ".ppt", ".xlsx", ".xls", ".csv", ".json", ".xml", ".zip"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff"}

COVER_MAX_WIDTH = 1120


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text)
    text = text.encode("ascii", "ignore").decode("ascii")
    text = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return text


def unique_slug(base: str) -> str:
    slug = base or ("post-" + datetime.date.today().strftime("%Y%m%d") + "-" + uuid.uuid4().hex[:4])
    candidate = slug
    n = 2
    while (POSTS / f"{candidate}.md").exists() or (COVERS / f"{candidate}.webp").exists():
        candidate = f"{slug}-{n}"
        n += 1
    return candidate


def read_text(path: pathlib.Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


def convert_pandoc(path: pathlib.Path, slug: str) -> str:
    media_dir = MEDIA_ROOT / slug
    media_dir.mkdir(parents=True, exist_ok=True)
    rel_media = media_dir.relative_to(ROOT).as_posix()
    cmd = [
        "pandoc", str(path), "-t", "gfm", "--wrap=none",
        f"--extract-media={rel_media}",
    ]
    proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=300)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip()[:300] or "pandoc 转换失败")
    return proc.stdout


def convert_markitdown(path: pathlib.Path) -> str:
    exe = shutil.which("markitdown")
    cmd = [exe, str(path)] if exe else [sys.executable, "-m", "markitdown", str(path)]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip()[:300] or "markitdown 转换失败")
    return proc.stdout


def rewrite_media_paths(md: str) -> str:
    md = md.replace("](assets/inbox/", "](/assets/inbox/")
    md = md.replace("='assets/inbox/", "='/assets/inbox/")
    md = md.replace('="assets/inbox/', '="/assets/inbox/')
    return md


def strip_leading_h1(md: str) -> tuple[str, str]:
    m = re.search(r"^\s*#\s+(.+?)\s*$", md, flags=re.M)
    if not m:
        return "", md
    title = m.group(1).strip()
    md = md[: m.start()] + md[m.end():]
    return title, md.lstrip("\n")


def plain_text(md: str) -> str:
    text = re.sub(r"```[\s\S]*?```", " ", md)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", text)
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"[#>*_`~|-]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def yaml_str(value: str) -> str:
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def convert_image_to_webp(src: pathlib.Path, slug: str) -> pathlib.Path:
    COVERS.mkdir(parents=True, exist_ok=True)
    dest = COVERS / f"{slug}.webp"
    with Image.open(src) as img:
        img = img.convert("RGB")
        w, h = img.size
        if w > COVER_MAX_WIDTH:
            img = img.resize((COVER_MAX_WIDTH, max(1, round(h * COVER_MAX_WIDTH / w))), Image.LANCZOS)
        img.save(dest, "WEBP", quality=86, method=6)
    return dest


def generate_cover(title: str, slug: str) -> pathlib.Path | None:
    prompt = (
        "Minimal flat vector editorial illustration for a blog post about: "
        f"{title}. Emerald green #10b981 and deep forest green palette on off-white "
        "background, geometric composition, subtle paper grain, generous negative space, "
        "clean and calm, wide horizontal composition, no text, no letters, no watermark."
    )
    url = (
        "https://image.pollinations.ai/prompt/" + quote(prompt)
        + "?width=1120&height=800&nologo=true&seed=" + str(uuid.uuid4().int % 1_000_000)
    )
    for _ in range(2):
        try:
            res = requests.get(url, timeout=(10, 150))
            if res.ok and res.headers.get("content-type", "").startswith("image/"):
                COVERS.mkdir(parents=True, exist_ok=True)
                dest = COVERS / f"{slug}.webp"
                with Image.open(io.BytesIO(res.content)) as img:
                    img = img.convert("RGB")
                    w, h = img.size
                    if w > COVER_MAX_WIDTH:
                        img = img.resize(
                            (COVER_MAX_WIDTH, max(1, round(h * COVER_MAX_WIDTH / w))),
                            Image.LANCZOS,
                        )
                    img.save(dest, "WEBP", quality=86, method=6)
                return dest
        except Exception as exc:  # noqa: BLE001
            print(f"  封面生成失败: {exc}")
    return None


def build_frontmatter(title: str, body: str, cover: str | None) -> str:
    excerpt = plain_text(body)[:120] + "…"
    lines = [
        "---",
        f"title: {yaml_str(title)}",
        f"date: {TODAY}",
        "tags: []",
        f"excerpt: {yaml_str(excerpt)}",
    ]
    if cover:
        lines.append(f"cover: {cover}")
    lines.append("---")
    return "\n".join(lines) + "\n\n"


def process(entry: pathlib.Path, cover_src: pathlib.Path | None) -> None:
    stem = entry.stem
    slug = unique_slug(slugify(stem))
    ext = entry.suffix.lower()

    print(f"→ {entry.name}")
    if ext in MD_EXT:
        md = read_text(entry)
    elif ext in PANDOC_EXT:
        md = convert_pandoc(entry, slug)
    elif ext in MARKITDOWN_EXT:
        md = convert_markitdown(entry)
    else:
        print(f"  跳过不支持的格式 {ext}")
        return

    md = rewrite_media_paths(md)

    has_frontmatter = md.lstrip().startswith("---")
    if has_frontmatter:
        end = md.find("\n---", 3)
        front = md[: end + 4] if end != -1 else ""
        body = md[end + 4:] if end != -1 else md
    else:
        front = ""
        body = md

    h1_title, body = strip_leading_h1(body.lstrip("\n"))
    title = h1_title or stem
    if has_frontmatter:
        tm = re.search(r"^title\s*:\s*[\"']?(.+?)[\"']?\s*$", front, flags=re.M)
        if tm:
            title = tm.group(1).strip()

    cover_path = None
    cover_meta = None
    if cover_src is not None:
        convert_image_to_webp(cover_src, slug)
        cover_path = f"assets/covers/{slug}.webp"
        cover_meta = cover_path
        print(f"  封面: {cover_src.name} → {cover_meta}")
    elif has_frontmatter:
        cm = re.search(r"^cover\s*:\s*(.+?)\s*$", front, flags=re.M)
        if cm:
            cover_meta = cm.group(1).strip().strip('"').strip("'")
            print(f"  封面: 沿用 frontmatter ({cover_meta})")
        else:
            generated = generate_cover(title, slug)
            if generated:
                cover_meta = f"assets/covers/{slug}.webp"
                print("  封面: AI 生成")
    else:
        generated = generate_cover(title, slug)
        if generated:
            cover_meta = f"assets/covers/{slug}.webp"
            print("  封面: AI 生成")

    if has_frontmatter:
        front = re.sub(r"^date\s*:\s*.+$", f"date: {TODAY}", front, flags=re.M)
        if cover_meta and not re.search(r"^cover\s*:", front, flags=re.M):
            front = front.rstrip()
            front = front[:-3] + f"cover: {cover_meta}\n---" if front.endswith("---") else front + f"\ncover: {cover_meta}"
        content = front + "\n" + body.lstrip("\n")
        if not content.endswith("\n"):
            content += "\n"
    else:
        content = build_frontmatter(title, body, cover_meta) + body.lstrip("\n")
        if not content.endswith("\n"):
            content += "\n"

    POSTS.mkdir(parents=True, exist_ok=True)
    (POSTS / f"{slug}.md").write_text(content, encoding="utf-8")
    print(f"  ✓ content/posts/{slug}.md")

    entry.unlink()
    if cover_src is not None and cover_src.exists():
        cover_src.unlink()


def main() -> int:
    if not INBOX.exists():
        print("inbox/ 不存在")
        return 0
    files = [
        p for p in sorted(INBOX.iterdir())
        if p.is_file() and not p.name.startswith(".") and p.suffix.lower() in (MD_EXT | PANDOC_EXT | MARKITDOWN_EXT | IMAGE_EXT)
    ]
    docs = [p for p in files if p.suffix.lower() not in IMAGE_EXT]
    images = [p for p in files if p.suffix.lower() in IMAGE_EXT]
    if not docs:
        print("inbox/ 里没有待转换的文档")
        return 0

    image_by_stem = {p.stem: p for p in images}
    failed = 0
    for doc in docs:
        cover = image_by_stem.pop(doc.stem, None)
        try:
            process(doc, cover)
        except Exception as exc:  # noqa: BLE001
            print(f"  ✗ 转换失败: {exc}")
            failed += 1
            continue

    # 只有图片、没有对应文档的，忽略并保留在 inbox
    if image_by_stem:
        print("以下图片没有同名文档，已忽略：" + ", ".join(p.name for p in image_by_stem.values()))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
