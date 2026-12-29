import { transform } from 'lightningcss';
import type { Plugin } from 'vite';

/**
 * Astryx ships one stylesheet for all of its components and we use about ten. Its class names (`x1a2b3c`) are
 * written out in the JavaScript of the component that uses them, so a class that is in no script of this build
 * can never be on a page: its rules are removed. Nothing else is touched.
 */
export const unusedCssPlugin = (): Plugin => ({
  name: 'katha-unused-css',
  apply: 'build',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const scripts = Object.values(bundle)
      .map((f) => (f.type === 'chunk' ? f.code : ''))
      .join('\n');
    const used = new Set(scripts.match(/\bx[0-9a-z]{4,}\b/g));
    for (const file of Object.values(bundle)) {
      if (file.type !== 'asset' || !file.fileName.endsWith('.css')) continue;
      const css = String(file.source);
      const classes = new Set([...css.matchAll(/\.(x[0-9a-z]{4,})\b/g)].map((m) => m[1]!));
      const unused = [...classes].filter((c) => !used.has(c));
      if (!unused.length) continue;
      file.source = transform({
        filename: file.fileName,
        code: Buffer.from(css),
        minify: true,
        unusedSymbols: unused,
      }).code;
    }
  },
});
