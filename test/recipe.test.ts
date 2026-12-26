/**
 * The guide's "When the build has no PostCSS": its two files, taken from guide.md and run by Node in an empty folder,
 * write what PostCSS followed by Lightning CSS writes. The one thing changed in them is where the packages are found.
 */

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import postcssMixins from '@csstools/postcss-mixins';
import { Features, transform } from 'lightningcss';
import { load, Resolver } from '@toghen/lib';
import toghenPlugin from '../src/index.js';

const GUIDE = readFileSync(new URL('../guide.md', import.meta.url), 'utf8');
const EXAMPLE = dirname(fileURLToPath(import.meta.resolve('@toghen/lib/example/ds.resolver.json')));
const SHEET = readFileSync(new URL('./example-output/tutorial.in.css', import.meta.url), 'utf8');

/** The guide's code block that starts with `// <file>`, its packages found from here and the plugin in `src`. */
function block(file: string): string {
  const found = [...GUIDE.matchAll(/```javascript\n([\s\S]*?)```/g)]
    .map((match) => match[1])
    .filter((code) => code.startsWith(`// ${file}\n`));
  assert.equal(found.length, 1, `guide.md has ${found.length} blocks named ${file}`);
  return found[0].replace(/from '([^.'][^']*)'/g, (_, name) => {
    const url = name === '@toghen/postcss' ? new URL('../src/index.ts', import.meta.url).href : import.meta.resolve(name);
    return `from '${url}'`;
  });
}

it("the guide's script writes what PostCSS followed by Lightning CSS writes", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'toghen-recipe-'));
  try {
    cpSync(EXAMPLE, join(dir, 'tokens'), { recursive: true });
    // A path that ends in a number, which Lightning CSS cuts when it reads the text first.
    const resolver = join(dir, 'tokens/ds.resolver.json');
    const example = JSON.parse(readFileSync(resolver, 'utf8'));
    const orange = { $type: 'color', $value: { colorSpace: 'srgb', components: [1, 0.8, 0.6] } };
    example.sets.base.sources.push({ palette: { orange: { 100: orange } } });
    writeFileSync(resolver, JSON.stringify(example));

    const label =
      '.label { color: t(palette.orange.100); background: light-dark(#fff, #000); }\n' +
      // A token and a mixin that are not there: one warning from each half of the script.
      '.wrong { color: t(no.such); @apply --none; }\n';
    mkdirSync(join(dir, 'styles'));
    writeFileSync(join(dir, 'styles/label.css'), label);
    writeFileSync(join(dir, 'styles/app.css'), `@import './label.css';\n${SHEET}`);
    writeFileSync(join(dir, 'package.json'), '{ "type": "module" }');
    writeFileSync(
      join(dir, 'tokens/system.js'),
      `import { readFile } from 'node:fs/promises';
import { load, Resolver } from '${import.meta.resolve('@toghen/lib')}';
const { document } = await load('tokens/ds.resolver.json', { read: (path) => readFile(path, 'utf8') });
export const system = new Resolver(document).resolveContextsToDesignSystem();
`,
    );
    writeFileSync(join(dir, 'compile.js'), block('compile.js'));

    const { document } = await load(resolver, { read: async (path) => readFileSync(path, 'utf8') });
    const system = new Resolver(document).resolveContextsToDesignSystem();
    const { css } = await postcss([toghenPlugin({ system }), postcssMixins()]).process(label + SHEET, { from: undefined });

    const build = block('build.js');
    const safari = 16 << 16;
    // As the guide writes it, then with targets older than light-dark(), where `exclude` counts.
    for (const [script, setting] of [
      [build, {}],
      [build.replace('minify: true,', `minify: true, targets: { safari: ${safari} },`), { targets: { safari } }],
    ] as const) {
      writeFileSync(join(dir, 'build.js'), script);
      const args = ['--import', import.meta.resolve('tsx/esm'), 'build.js'];
      const { status, stderr } = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8' });
      assert.equal(status, 0, stderr);
      assert.match(stderr, /label\.css:2:\d+: .*Cannot resolve token "ds\.no\.such"/);
      assert.match(stderr, /label\.css:2: Unknown at rule: @apply/);
      const expected = transform({ filename: 'app.css', code: Buffer.from(css), minify: true, exclude: Features.LightDark, ...setting });
      const written = readFileSync(join(dir, 'dist/app.css'), 'utf8');
      assert.equal(written, Buffer.from(expected.code).toString());
      assert.match(written, /\.label\{color:var\(--palette-orange-100,#fc9\);background:light-dark\(#fff,#000\)\}/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
