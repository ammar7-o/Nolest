#!/usr/bin/env node
'use strict';

/**
 * Build a single-file nolest-standalone.html from index.html and local assets.
 * Uses only Node.js built-in modules (no external packages).
 *
 * Usage: node build-standalone.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const INDEX = path.join(ROOT, 'index.html');
const OUTPUT = path.join(ROOT, 'nolest-standalone.html');

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function dataUri(filePath, mime) {
  const base64 = fs.readFileSync(filePath).toString('base64');
  return `data:${mime};base64,${base64}`;
}

function mimeFor(target) {
  const ext = path.extname(target).toLowerCase();
  const map = {
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg'
  };
  return map[ext] || 'application/octet-stream';
}

function inlineCss(cssPath) {
  const css = read(cssPath);
  const cssDir = path.dirname(cssPath);
  return css.replace(/url\(([^)]*)\)/g, (match, rawUrl) => {
    const url = rawUrl.trim().replace(/^['"]|['"]$/g, '');
    if (url.startsWith('data:') || url.startsWith('http')) {
      return match;
    }
    const target = path.normalize(path.join(cssDir, url));
    if (!fs.existsSync(target)) {
      return 'url("")';
    }
    return `url("${dataUri(target, mimeFor(target))}")`;
  });
}

function main() {
  let html = read(INDEX);

  // Remove PWA manifest (not meaningful for a single file opened by path).
  html = html.replace(/\s*<link rel="manifest"[^>]*>/g, '');

  // Inline icon & apple-touch-icon as data URIs.
  html = html.replace(
    /<link[^>]+rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"[^>]*>/g,
    (tag, href) => {
      const target = path.normalize(path.join(ROOT, href));
      if (!fs.existsSync(target)) return tag;
      return tag.replace(href, dataUri(target, mimeFor(target)));
    }
  );

  // Inline local <img src="./assets/..."> tags.
  html = html.replace(/<img[^>]+src="(\.\/assets\/[^"]+)"[^>]*>/g, (tag, src) => {
    const target = path.normalize(path.join(ROOT, src));
    if (!fs.existsSync(target)) return tag;
    return tag.replace(src, dataUri(target, mimeFor(target)));
  });

  // Inline stylesheets, preserving the disabled attribute for the inactive hljs theme.
  html = html.replace(/<link rel="stylesheet"[^>]*>/g, (tag) => {
    const hrefMatch = tag.match(/href="([^"]+)"/);
    if (!hrefMatch) return tag;
    const href = hrefMatch[1];
    const target = path.normalize(path.join(ROOT, href));
    if (!fs.existsSync(target)) return tag;
    const css = inlineCss(target);
    const disabled = /\bdisabled\b/.test(tag) ? ' disabled' : '';
    return `<style data-source="${href}"${disabled}>\n${css}\n</style>`;
  });

  // Inline scripts in order, preserving the src as a comment marker.
  html = html.replace(/<script src="([^"]+)"><\/script>/g, (tag, src) => {
    const target = path.normalize(path.join(ROOT, src));
    if (!fs.existsSync(target)) return tag;
    const code = read(target).replace(/<\/script>/g, '<\\/script>');
    return `<script data-source="${src}">\n${code}\n</script>`;
  });

  fs.writeFileSync(OUTPUT, html, 'utf8');
  console.log(`Wrote ${OUTPUT} (${fs.statSync(OUTPUT).size} bytes)`);
}

main();
