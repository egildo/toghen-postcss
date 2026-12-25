import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import postcss from 'postcss';
import { Resolver, type ResolverDocument } from '@toghen/lib';
import toghenPlugin, { type ToghenPluginOptions } from '../src/index.js';

// A family name is quoted when it has a space, is not one identifier, or is a reserved keyword.
// Synthetic names, in the three shapes a family is written in: a string, an array, a comma string.

const rem = (n: number) => ({ value: n, unit: 'rem' });
const text = (fontFamily: unknown) => ({ fontFamily, fontSize: rem(1), fontWeight: 400, lineHeight: 1.5 });

const doc: ResolverDocument = {
  version: '2025-11-01',
  name: 'ds',
  sets: {
    base: {
      sources: [
        {
          font: {
            $type: 'fontFamily',
            single: { $value: 'Zeta' },
            spaced: { $value: 'Alpha Beta' },
            array: { $value: ['Alpha Beta', 'Zeta', 'sans-serif'] },
            commas: { $value: "Alpha Beta, 'Gamma Delta', Zeta, serif" },
            generics: {
              $value: [
                'serif',
                'sans-serif',
                'monospace',
                'cursive',
                'fantasy',
                'system-ui',
                'ui-serif',
                'ui-sans-serif',
                'ui-monospace',
                'ui-rounded',
                'math',
                'emoji',
                'fangsong',
              ],
            },
            odd: { $value: ['3Dumb', 'Dot.Name', 'Say "Hi"', 'Zeta'] },
            keywords: { $value: ['inherit', 'initial', 'unset', 'revert', 'revert-layer', 'default', 'Zeta'] },
            escapes: { $value: ['Alpha Beta\\', 'Say \\"Hi\\"', 'Alpha\nBeta', 'Alpha\r\fBeta', 'serif'] },
            alias: { $value: '{font.spaced}' },
            comma: { $value: ['Alpha, Beta', 'serif'] },
            stack: { $value: ['{font.spaced}', 'serif'] },
            nested: { $value: ['Zeta', '{font.array}', 'serif'] },
            inText: { $value: '"{font.single}", serif' },
          },
          text: {
            $type: 'typography',
            spaced: { $value: text('Alpha Beta') },
            list: { $value: text(['Alpha Beta', 'Zeta', 'sans-serif']) },
            plain: { $value: text(['Zeta', 'sans-serif']) },
            ref: { $value: text('{font.array}') },
            nested: { $value: text(['{font.array}', 'serif']) },
          },
        },
      ],
    },
  },
  resolutionOrder: [{ $ref: '#/sets/base' }],
};

async function run(css: string, options: Partial<ToghenPluginOptions> = {}) {
  const system = new Resolver(doc).resolveAllToDesignSystem();
  return (await postcss([toghenPlugin({ system, onUnresolved: 'throw', ...options })]).process(css, { from: undefined })).css
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

const fontFamily = async (path: string) =>
  (await run(`p { font-family: toghen(${path}); }`)).replace(/^p \{ font-family: (.*?);? \}$/, '$1');

describe('a family name is quoted when it has a space', () => {
  it('quotes a name with a space, whatever shape the family is written in', async () => {
    assert.equal(await fontFamily('ds.font.spaced'), 'var(--font-spaced, "Alpha Beta")');
    assert.equal(await fontFamily('ds.font.array'), 'var(--font-array, "Alpha Beta", Zeta, sans-serif)');
    assert.equal(await fontFamily('ds.font.commas'), 'var(--font-commas, "Alpha Beta", "Gamma Delta", Zeta, serif)');
  });

  it('leaves a single identifier and every generic family as it was', async () => {
    assert.equal(await fontFamily('ds.font.single'), 'var(--font-single, Zeta)');
    assert.equal(
      await fontFamily('ds.font.generics'),
      'var(--font-generics, serif, sans-serif, monospace, cursive, fantasy, system-ui, ui-serif, ui-sans-serif, ui-monospace, ui-rounded, math, emoji, fangsong)',
    );
    assert.equal(await fontFamily('ds.text.plain.fontFamily'), 'var(--text-plain-font-family, Zeta, sans-serif)');
  });

  it('quotes a name that is not an identifier, and escapes a double quote in it', async () => {
    assert.equal(await fontFamily('ds.font.odd'), 'var(--font-odd, "3Dumb", "Dot.Name", "Say \\"Hi\\"", Zeta)');
  });

  it('escapes a backslash and a line break, which a CSS string cannot hold as they are', async () => {
    const css = await run(':root { @toghen declare ds.font.escapes; }');
    // The written text: PostCSS reads a raw line break in a string back without a word, and a browser drops the declaration.
    assert.equal(css, String.raw`:root { --font-escapes: "Alpha Beta\\", "Say \\\"Hi\\\"", "Alpha\a Beta", "Alpha\d \c Beta", serif; }`);
    assert.equal(postcss.parse(css).toString(), css);
  });

  it('quotes a reserved keyword taken as a whole name', async () => {
    assert.equal(
      await fontFamily('ds.font.keywords'),
      'var(--font-keywords, "inherit", "initial", "unset", "revert", "revert-layer", "default", Zeta)',
    );
  });

  it('spells a reference to a family the same way', async () => {
    assert.equal(await fontFamily('ds.font.alias'), 'var(--font-alias, "Alpha Beta")');
  });
});

describe('the same spelling in every place a family is written', () => {
  it('a typography member read on its own', async () => {
    assert.equal(await fontFamily('ds.text.list.fontFamily'), 'var(--text-list-font-family, "Alpha Beta", Zeta, sans-serif)');
    assert.equal(await fontFamily('ds.text.ref.fontFamily'), 'var(--text-ref-font-family, "Alpha Beta", Zeta, sans-serif)');
  });

  it('one name read by its index, of a family token and of a typography member: a name, not a list', async () => {
    assert.equal(await fontFamily('ds.font.odd.0'), '"3Dumb"');
    assert.equal(await fontFamily('ds.font.comma.0'), '"Alpha, Beta"');
    assert.equal(await fontFamily('ds.font.array.2'), 'sans-serif');
    assert.equal(await fontFamily('ds.text.list.fontFamily.0'), '"Alpha Beta"');
    assert.equal(await fontFamily('ds.text.ref.fontFamily.0'), '"Alpha Beta"');
    assert.equal(await run('p { font-family: toghen(ds.font.stack.0); }', { references: 'var' }), 'p { font-family: var(--font-spaced); }');
  });

  it('the font shorthand, read and declared', async () => {
    assert.equal(
      await run('p { font: toghen(ds.text.list); }', { typography: 'font' }),
      'p { font: var(--text-list, 400 1rem/1.5 "Alpha Beta", Zeta, sans-serif); }',
    );
    assert.equal(
      await run('p { font: toghen(ds.text.plain); }', { typography: 'font' }),
      'p { font: var(--text-plain, 400 1rem/1.5 Zeta, sans-serif); }',
    );
    assert.equal(
      await run(':root { @toghen declare ds.text.spaced; }', { typography: 'font' }),
      ':root { --text-spaced: 400 1rem/1.5 "Alpha Beta"; }',
    );
  });

  it('the longhand a typography mixin writes, and a declared family token', async () => {
    const mixin = (await run('@toghen mixins;')).match(/@mixin --text-list \{ (.*?) \}/)?.[1];
    assert.equal(
      mixin,
      'font-family: var(--text-list-font-family, "Alpha Beta", Zeta, sans-serif); font-size: var(--text-list-font-size, 1rem); font-weight: var(--text-list-font-weight, 400); line-height: var(--text-list-line-height, 1.5)',
    );
    assert.equal(
      await run(':root { @toghen declare ds.font.commas; }'),
      ':root { --font-commas: "Alpha Beta", "Gamma Delta", Zeta, serif; }',
    );
  });

  it('a family kept as a reference stays a var()', async () => {
    assert.equal(
      await run('p { font-family: toghen(ds.font.alias); }', { references: 'var' }),
      'p { font-family: var(--font-alias, var(--font-spaced)); }',
    );
  });

  it('a list kept with a reference to another list does not repeat that list', async () => {
    const kept = (css: string, more: Partial<ToghenPluginOptions> = {}) => run(css, { references: 'var', ...more });
    assert.equal(await kept(':root { @toghen declare ds.font.nested; }'), ':root { --font-nested: Zeta, var(--font-array), serif; }');
    assert.match(await kept(':root { @toghen declare ds.text.nested; }'), /--text-nested-font-family: var\(--font-array\), serif;/);
    assert.equal(
      await kept(':root { @toghen declare ds.text.nested; }', { typography: 'font' }),
      ':root { --text-nested: 400 1rem/1.5 var(--font-array), serif; }',
    );
    // an index counts in the list as it is read, where the names are the other list's own
    const names = await kept('p { a: t(font.nested.1); b: t(font.nested.3); c: t(font.nested.4); d: t(text.nested.fontFamily.3); }');
    assert.equal(names, 'p { a: "Alpha Beta"; b: sans-serif; c: serif; d: serif; }');
    assert.equal(await kept('p { a: t(font.inText.0); b: t(font.inText.1); }'), 'p { a: Zeta; b: serif; }');
  });
});

describe('a family written as one string with a reference in it', () => {
  const family = ($value: unknown) => ({ $type: 'fontFamily', $value });
  const system = () => {
    const font = {
      brand: family('Brand Sans'),
      beside: family('{font.brand}, 3D Font'),
      text: family('{font.brand}, Inter'),
      stack: family(['{font.text}', 'serif']),
      again: family(['Zeta', '{font.stack}', '{font.comma}']),
      alias: family('{font.stack}'),
      comma: family(['Alpha, Beta']),
    };
    const text = {
      body: { $type: 'typography', $value: { fontFamily: ['{font.text}', 'serif'], fontSize: rem(1), fontWeight: 400, lineHeight: 1.5 } },
    };
    const copy = { $type: 'typography', $value: '{text.body}' };
    return new Resolver({
      version: '2025-11-01',
      name: 'ds',
      sets: { base: { sources: [{ font, text, copy }] } },
      resolutionOrder: [{ $ref: '#/sets/base' }],
    } as ResolverDocument).resolveAllToDesignSystem();
  };
  const css = async (input: string, options: Partial<ToghenPluginOptions> = {}) =>
    (await postcss([toghenPlugin({ system: system(), onUnresolved: 'throw', ...options })]).process(input, { from: undefined })).css
      .replace(/\s+/g, ' ')
      .trim();

  it("quotes the name beside the reference under references: 'var'", async () => {
    assert.equal(
      await css(':root { @toghen declare ds.font.beside; }', { references: 'var' }),
      ':root { --font-beside: var(--font-brand), "3D Font"; }',
    );
  });

  it('writes each of its names as a name in a list that refers to it', async () => {
    const out = await css(':root { @toghen declare ds; }', { typography: 'font' });
    for (const line of [
      '--font-stack: "Brand Sans", Inter, serif;',
      '--font-again: Zeta, "Brand Sans", Inter, serif, "Alpha, Beta";',
      '--font-alias: "Brand Sans", Inter, serif;',
      '--text-body: 400 1rem/1.5 "Brand Sans", Inter, serif;',
      '--copy: 400 1rem/1.5 "Brand Sans", Inter, serif;',
    ])
      assert.ok(out.includes(line), `${line} in ${out}`);
    assert.match(await css('p { a: t(copy.fontFamily as value); }'), /a: "Brand Sans", Inter, serif;/);
  });

  it('reads the names apart in an entry of a list too', async () => {
    const entry = new Resolver({
      version: '2025-11-01',
      name: 'ds',
      sets: { base: { sources: [{ brand: family('Brand Sans'), stack: family(['Zeta, {brand}, 3D Font', 'serif', 'Alpha, Beta']) }] } },
      modifiers: {
        theme: {
          default: 'light',
          contexts: { light: [], dark: [{ stack: family(['{brand}, 4D Font']) }] },
          $extensions: { 'com.toghen': { css: { selector: "[data-theme='{context}']" } } },
        },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }],
    } as ResolverDocument).resolveContextsToDesignSystem();
    for (const bind of [undefined, 'chain'] as const) {
      const [kept, resolved] = await Promise.all(
        (['var', 'resolve'] as const).map((references) => css('@toghen contexts;', { system: entry, references, bind })),
      );
      for (const line of ['Zeta, var(--brand), "3D Font", serif, "Alpha, Beta"', 'var(--brand), "4D Font"'])
        assert.ok(kept.includes(line), `${line} in ${kept}`);
      for (const line of ['Zeta, "Brand Sans", "3D Font", serif, "Alpha, Beta"', '"Brand Sans", "4D Font"'])
        assert.ok(resolved.includes(line), `${line} in ${resolved}`);
    }
    for (const references of ['var', 'resolve'] as const)
      assert.equal(
        await css('p { a: t(stack.1 as value); b: t(stack.2); c: t(stack.4); }', { system: entry, references }),
        'p { a: "Brand Sans"; b: "3D Font"; c: "Alpha, Beta"; }',
      );
  });

  it('counts an index in the list as it is written', async () => {
    const names = 'p { a: t(font.stack.0 as value); b: t(font.stack.1 as value); c: t(font.stack.2 as value); }';
    for (const references of ['resolve', 'var'] as const)
      assert.equal(await css(names, { references }), 'p { a: "Brand Sans"; b: Inter; c: serif; }');
    // under 'var' an entry that stands for two names is no name of its own
    assert.equal(await css('p { a: t(font.stack.0); b: t(font.stack.1); }', { references: 'var' }), 'p { a: "Brand Sans"; b: Inter; }');
  });
});
