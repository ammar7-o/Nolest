#!/usr/bin/env python3
"""Build a single-file nolest-standalone.html from index.html and local assets."""
import base64
import os
import re

ROOT = os.path.dirname(os.path.abspath(__file__))
INDEX = os.path.join(ROOT, 'index.html')
OUTPUT = os.path.join(ROOT, 'nolest-standalone.html')


def read(path):
    with open(path, 'r', encoding='utf-8') as f:
        return f.read()


def data_uri(path, mime):
    with open(path, 'rb') as f:
        return f"data:{mime};base64,{base64.b64encode(f.read()).decode('ascii')}"


def mime_for(target):
    ext = os.path.splitext(target)[1].lower()
    return {
        '.woff2': 'font/woff2',
        '.woff': 'font/woff',
        '.ttf': 'font/ttf',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
    }.get(ext, 'application/octet-stream')


def inline_css(css_path):
    css = read(css_path)
    css_dir = os.path.dirname(css_path)

    def repl(match):
        url = match.group(1).strip('\'"')
        if url.startswith('data:') or url.startswith('http'):
            return match.group(0)
        target = os.path.normpath(os.path.join(css_dir, url))
        if not os.path.exists(target):
            return 'url("")'
        return f'url("{data_uri(target, mime_for(target))}")'

    return re.sub(r'url\(([^)]*)\)', repl, css)


def main():
    html = read(INDEX)

    # Remove PWA manifest (not meaningful for a single file opened by path).
    html = re.sub(r'\s*<link rel="manifest"[^>]*>', '', html)

    # Inline icon & apple-touch-icon as data URI.
    def icon_repl(match):
        tag = match.group(0)
        href = match.group(1)
        target = os.path.normpath(os.path.join(ROOT, href))
        if not os.path.exists(target):
            return tag
        return tag.replace(href, data_uri(target, mime_for(target)))

    html = re.sub(r'<link[^>]+rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"[^>]*>', icon_repl, html)

    # Inline local <img src="./assets/..."> tags.
    def img_repl(match):
        src = match.group(1)
        target = os.path.normpath(os.path.join(ROOT, src))
        if not os.path.exists(target):
            return match.group(0)
        return match.group(0).replace(src, data_uri(target, mime_for(target)))

    html = re.sub(r'<img[^>]+src="(\./assets/[^"]+)"[^>]*>', img_repl, html)

    # Inline stylesheets, preserving the disabled attribute for the inactive hljs theme.
    def link_repl(match):
        tag = match.group(0)
        href = re.search(r'href="([^"]+)"', tag).group(1)
        target = os.path.normpath(os.path.join(ROOT, href))
        if not os.path.exists(target):
            return tag
        css = inline_css(target)
        disabled = ' disabled' if re.search(r'\bdisabled\b', tag) else ''
        return f'<style data-source="{href}"{disabled}>\n{css}\n</style>'

    html = re.sub(r'<link rel="stylesheet"[^>]*>', link_repl, html)

    # Inline scripts in order, preserving the src as a comment marker.
    def script_repl(match):
        src = match.group(1)
        target = os.path.normpath(os.path.join(ROOT, src))
        if not os.path.exists(target):
            return match.group(0)
        code = read(target)
        code = code.replace('</script>', '<\\/script>')
        return f'<script data-source="{src}">\n{code}\n</script>'

    html = re.sub(r'<script src="([^"]+)"></script>', script_repl, html)

    with open(OUTPUT, 'w', encoding='utf-8') as f:
        f.write(html)

    print(f'Wrote {OUTPUT} ({os.path.getsize(OUTPUT)} bytes)')


if __name__ == '__main__':
    main()
