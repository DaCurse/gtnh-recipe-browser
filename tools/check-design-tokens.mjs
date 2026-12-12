#!/usr/bin/env node
// Keeps colors in src/styles/tokens.css. Fails when a stylesheet or Svelte <style> block
// writes a hex color literal, or reads a custom property that nothing defines.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const sourceRoot = join(root, 'src');
const tokensFile = join(sourceRoot, 'styles', 'tokens.css');
const hexColor = /#[0-9a-fA-F]{3,8}\b/g;
const definition = /(--[\w-]+)\s*:/g;
const reference = /var\(\s*(--[\w-]+)/g;
// Custom properties set from script (style:--x or element.style.setProperty).
const scriptProperty = /(?:style:|setProperty\(\s*['"`])(--[\w-]+)/g;

function* walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (/\.(css|svelte)$/.test(entry.name)) yield path;
  }
}

function cssRegions(path, text) {
  if (path.endsWith('.css')) return [{ start: 0, css: text }];
  const regions = [];
  for (const match of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    regions.push({ start: match.index + match[0].indexOf(match[1]), css: match[1] });
  }
  // Inline style attributes and style: directives can also carry colors.
  for (const match of text.matchAll(/\sstyle(?::[\w-]+)?=(["'])([\s\S]*?)\1/g)) {
    regions.push({ start: match.index + match[0].indexOf(match[2]), css: match[2] });
  }
  return regions;
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

const defined = new Set();
const references = [];
const violations = [];

for (const path of walk(sourceRoot)) {
  const text = readFileSync(path, 'utf8');
  for (const match of text.matchAll(scriptProperty)) defined.add(match[1]);
  for (const { start, css } of cssRegions(path, text)) {
    for (const match of css.matchAll(definition)) defined.add(match[1]);
    for (const match of css.matchAll(reference)) {
      references.push({ path, line: lineOf(text, start + match.index), name: match[1] });
    }
    if (path === tokensFile) continue;
    // Selectors such as #app are not colors; only declaration values are checked.
    for (const declaration of css.matchAll(/[\w-]+\s*:\s*([^;{}]*)/g)) {
      for (const color of declaration[1].matchAll(hexColor)) {
        const index =
          start + declaration.index + declaration[0].indexOf(declaration[1]) + color.index;
        violations.push(
          `${relative(root, path)}:${lineOf(text, index)}: color ${color[0]} belongs in src/styles/tokens.css`,
        );
      }
    }
  }
}

for (const { path, line, name } of references) {
  if (!defined.has(name)) {
    violations.push(`${relative(root, path)}:${line}: ${name} is not defined`);
  }
}

if (violations.length > 0) {
  console.error(violations.join('\n'));
  console.error(
    `\n${violations.length} design token problem(s). Use a semantic token such as var(--color-text); see "UI conventions" in AGENTS.md.`,
  );
  process.exit(1);
}
console.log(`Design tokens OK (${references.length} token references).`);
