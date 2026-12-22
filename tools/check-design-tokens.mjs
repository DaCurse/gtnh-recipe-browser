#!/usr/bin/env node
// Keeps colors in src/styles/tokens.css. Fails when a stylesheet, Svelte <style> block,
// inline style or SVG paint attribute writes a hex, rgb() or hsl() color literal, or when
// a custom property is read that nothing defines, or when a palette color is no longer used.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const sourceRoot = join(root, 'src');
const tokensFile = join(sourceRoot, 'styles', 'tokens.css');
const colorLiteral = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)(?=\(\s*[\d.])/g;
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

/**
 * Stylesheet text to check. `inline` regions are attribute values (no selectors), so every
 * color literal in them counts, including ones inside {expressions} and style: directives.
 */
function cssRegions(path, text) {
  if (path.endsWith('.css')) return [{ start: 0, css: text, inline: false }];
  const regions = [];
  for (const match of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    regions.push({ start: match.index + match[0].indexOf(match[1]), css: match[1], inline: false });
  }
  const markup = text.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, (block) =>
    ' '.repeat(block.length),
  );
  // style="…", style:prop="…", style={…} and style:prop={…}; SVG paint attributes too.
  const attribute =
    /\s(?:style(?::[\w-]+)?|fill|stroke|stop-color|flood-color|lighting-color|color)=(?:(["'])([\s\S]*?)\1|\{((?:[^{}]|\{[^{}]*\})*)\})/g;
  for (const match of markup.matchAll(attribute)) {
    const value = match[2] ?? match[3];
    regions.push({ start: match.index + match[0].lastIndexOf(value), css: value, inline: true });
  }
  return regions;
}

/** Color literals in declaration values; inline regions are values throughout. */
function* colorLiterals(css, inline) {
  if (inline) {
    for (const color of css.matchAll(colorLiteral)) yield { index: color.index, text: color[0] };
    return;
  }
  // Selectors such as #app are not colors; only declaration values are checked.
  for (const declaration of css.matchAll(/[\w-]+\s*:\s*([^;{}]*)/g)) {
    const offset = declaration.index + declaration[0].indexOf(declaration[1]);
    for (const color of declaration[1].matchAll(colorLiteral)) {
      yield { index: offset + color.index, text: color[0] };
    }
  }
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

const defined = new Set();
const references = [];
const violations = [];
/** Colors of the palette, below the tokens that give them a meaning. */
const palette = [];

for (const path of walk(sourceRoot)) {
  const text = readFileSync(path, 'utf8');
  for (const match of text.matchAll(scriptProperty)) defined.add(match[1]);
  for (const { start, css, inline } of cssRegions(path, text)) {
    for (const match of css.matchAll(definition)) defined.add(match[1]);
    for (const match of css.matchAll(reference)) {
      references.push({ path, line: lineOf(text, start + match.index), name: match[1] });
    }
    if (path === tokensFile) {
      const start = css.indexOf('/* Palette */');
      if (start < 0) throw new Error('src/styles/tokens.css has no "Palette" section');
      for (const match of css.slice(start).matchAll(definition))
        palette.push({ name: match[1], line: lineOf(css, start + match.index) });
      continue;
    }
    for (const color of colorLiterals(css, inline)) {
      violations.push(
        `${relative(root, path)}:${lineOf(text, start + color.index)}: color ${color.text.startsWith('#') ? color.text : `${color.text}()`} belongs in src/styles/tokens.css`,
      );
    }
  }
}

for (const { path, line, name } of references) {
  if (!defined.has(name)) {
    violations.push(`${relative(root, path)}:${line}: ${name} is not defined`);
  }
}

const used = new Set(references.map(({ name }) => name));
for (const { name, line } of palette) {
  if (!used.has(name)) {
    violations.push(`${relative(root, tokensFile)}:${line}: ${name} is unused; remove it`);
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
