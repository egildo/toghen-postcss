import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import postcss from 'postcss';
import { Resolver, type ResolverDocument } from '@toghen/lib';
import toghenPlugin, { type ToghenPluginOptions } from '../src/index.js';
import { evaluate, flatten, worldScope } from './cascade.js';

const px = (value: number) => ({ value, unit: 'px' });
// With its `hex`, so a reference to it can be interpolated into a string.
const srgb = (v: number) => {
  const byte = Math.round(v * 255)
    .toString(16)
    .padStart(2, '0');
  return { colorSpace: 'srgb', components: [v, v, v], hex: `#${byte}${byte}${byte}` };
};

// Two independent modifiers: theme switches by media query (and one context by
// class), density by attribute. `card.border` depends on both.
function doc(css: Record<string, unknown> = {}): ResolverDocument {
  return {
    version: '2025-11-01',
    name: 'ds',
    sets: {
      base: {
        sources: [
          {
            color: { $type: 'color', line: { $value: srgb(0.8) }, bg: { $value: srgb(1) } },
            border: { width: { $type: 'dimension', $value: px(2) } },
            gap: { $type: 'dimension', $value: px(8) },
            card: { border: { $type: 'string', $value: '{border.width} solid {color.line}' } },
          },
        ],
      },
    },
    modifiers: {
      theme: {
        default: 'light',
        contexts: {
          light: [],
          dark: [{ color: { line: { $value: srgb(0.2) }, bg: { $value: srgb(0) } } }],
          contrast: [{ color: { line: { $value: srgb(0) } } }],
        },
        // `light`, the default, has no spelling: it gets no block and no error.
        $extensions: {
          'com.toghen': {
            css: {
              contexts: { dark: { atRule: '@media (prefers-color-scheme: dark)' }, contrast: { selector: '.high-contrast' } },
            },
          },
        },
      },
      density: {
        default: 'cosy',
        contexts: { cosy: [], compact: [{ gap: { $value: px(4) }, border: { width: { $value: px(1) } } }] },
        ...css,
      },
    },
    resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }, { $ref: '#/modifiers/density' }],
  };
}

const DENSITY = { $extensions: { 'com.toghen': { css: { selector: "[data-density='{context}']" } } } };

async function run(css: string, document: ResolverDocument, options: Partial<ToghenPluginOptions> = {}) {
  const system = new Resolver(document).resolveContextsToDesignSystem();
  const result = await postcss([toghenPlugin({ system, onUnresolved: 'throw', ...options })]).process(css, { from: undefined });
  // New rules come out over several lines; what matters is what is in them.
  return { css: result.css.replace(/\s+/g, ' ').trim(), warnings: result.warnings().map((w) => w.text) };
}

describe('a mode named by one context', () => {
  it('works in toghen() and in @toghen declare, against the defaults or a named base', async () => {
    const out = await run(
      'a { margin: toghen(ds.gap, density=compact); } .c { @toghen declare ds, density=compact; } .d { @toghen declare ds.color, theme=light from theme=dark; }',
      doc(DENSITY),
    );
    assert.equal(
      out.css,
      'a { margin: 4px; } .c { --border-width: 1px; --gap: 4px; --card-border: 1px solid #cccccc; } .d { --color-line: #cccccc; --color-bg: #ffffff; }',
    );
  });
});

describe('a mode argument', () => {
  it('matches modifier and context names regardless of case', async () => {
    const out = await run(
      'a { margin: toghen(ds.gap, Density=COMPACT); } .c { @toghen declare ds.gap, DENSITY=compact; } .d { @toghen declare ds.color, Theme=Light from THEME=Dark; }',
      doc(DENSITY),
    );
    assert.equal(out.css, 'a { margin: 4px; } .c { --gap: 4px; } .d { --color-line: #cccccc; --color-bg: #ffffff; }');
  });

  it('still refuses a name that matches in no case, as written', async () => {
    await assert.rejects(
      run('a { margin: toghen(ds.gap, Density=tight); }', doc(DENSITY)),
      /\(mode: Density=tight\).*modifier 'density' has no context 'tight'/,
    );
  });

  it('is the whole text after the first comma, or the first from, in @toghen declare: nothing after it is lost', async () => {
    for (const [mode, refusal] of [
      ['theme=dark, density=compact', /\(mode: theme=dark, density=compact\).*modifier 'theme' has no context 'dark,'/],
      ['theme=dark,', /modifier 'theme' has no context 'dark,'/],
      ['theme=light from theme=dark from density=compact', /Mode 'theme=dark from density=compact'/],
    ] as const) {
      await assert.rejects(run(`.c { @toghen declare ds, ${mode}; }`, doc(DENSITY)), refusal, mode);
    }
  });
});

describe('@toghen contexts', () => {
  it('writes the defaults, then a complete block for every context that has a spelling, the default included', async () => {
    const out = await run('@toghen contexts ds;', doc(DENSITY), { references: 'var' });
    assert.equal(
      out.css,
      [
        ':root { --color-line: #cccccc; --color-bg: #ffffff; --border-width: 2px; --gap: 8px; --card-border: var(--border-width) solid var(--color-line) }',
        // theme: `light` has no spelling, so no block. `dark` holds every token theme varies, `bg` included.
        '@media (prefers-color-scheme: dark) { :root { --color-line: #333333; --color-bg: #000000; --card-border: var(--border-width) solid var(--color-line) } }',
        // `contrast` leaves `bg` at the default's value, and writes it anyway: the block is complete.
        '.high-contrast { --color-line: #000000; --color-bg: #ffffff; --card-border: var(--border-width) solid var(--color-line) }',
        // density: the default `cosy` is spelled, so it has a block.
        "[data-density='cosy'] { --border-width: 2px; --gap: 8px; --card-border: var(--border-width) solid var(--color-line) }",
        "[data-density='compact'] { --border-width: 1px; --gap: 4px; --card-border: var(--border-width) solid var(--color-line) }",
      ].join(' '),
    );
    assert.deepEqual(out.warnings, []);
  });

  it('writes a dependent of a varied token with its own value, and nothing for a modifier that varies nothing', async () => {
    const d = doc(DENSITY);
    // `calm` changes nothing the tokens say.
    (d.modifiers as any).calm = { default: 'on', contexts: { on: [], off: [] }, ...DENSITY };
    (d.resolutionOrder as any).push({ $ref: '#/modifiers/calm' });
    const out = await run('@toghen contexts ds.card;', d);
    assert.doesNotMatch(out.css, /data-calm/);
    // resolved values: the dependent is a different string in each density
    assert.match(out.css, /\[data-density='compact'\] \{ --card-border: 1px solid #cccccc \}/);
    assert.match(out.css, /\[data-density='cosy'\] \{ --card-border: 2px solid #cccccc \}/);
  });

  it('writes the W3C structured shapes: colour, dimension and a fontFamily array', async () => {
    const d: ResolverDocument = {
      version: '2025-11-01',
      name: 'ds',
      sets: {
        base: {
          sources: [
            {
              bg: { $type: 'color', $value: srgb(1) },
              pad: { $type: 'dimension', $value: px(8) },
              face: { $type: 'fontFamily', $value: ['Inter', 'sans-serif'] },
            },
          ],
        },
      },
      modifiers: {
        mood: {
          default: 'calm',
          contexts: {
            calm: [],
            loud: [{ bg: { $value: srgb(0) }, pad: { $value: { value: 0.5, unit: 'rem' } }, face: { $value: ['Mono', 'monospace'] } }],
          },
          $extensions: { 'com.toghen': { css: { selector: '.mood-{context}' } } },
        },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/mood' }],
    };
    const out = await run('@toghen contexts ds;', d);
    assert.equal(
      out.css,
      `:root { --bg: #ffffff; --pad: 8px; --face: Inter, sans-serif } .mood-calm { --bg: #ffffff; --pad: 8px; --face: Inter, sans-serif } .mood-loud { --bg: #000000; --pad: 0.5rem; --face: Mono, monospace }`,
    );
    assert.doesNotMatch(out.css, /object Object|toghen\(/);
  });

  it('warns, under resolved values, about a token that changes under two modifiers', async () => {
    const out = await run('@toghen contexts ds;', doc(DENSITY));
    assert.deepEqual(out.warnings, [
      "[@toghen/postcss] --card-border changes under 'theme' and 'density'. Written as resolved values, the later block wins where both apply, which is right only if its value does not depend on both. Use references: 'var', or declare the combination yourself.",
    ]);
  });

  it('writes under a root selector of your own', async () => {
    const out = await run('@toghen contexts ds.gap;', doc(DENSITY), { rootSelector: '.ds' });
    assert.equal(out.css, ".ds { --gap: 8px } [data-density='cosy'] { --gap: 8px } [data-density='compact'] { --gap: 4px }");
  });

  it('refuses a context the document gives no selector', async () => {
    await assert.rejects(
      run('@toghen contexts ds;', doc()),
      /Cannot write context 'compact' of modifier 'density': the resolver document gives it no CSS selector/,
    );
  });

  it('reports a non-default context with no spelling, on warn, and writes the rest', async () => {
    const out = await run('@toghen contexts ds;', doc(), { onUnresolved: 'warn' });
    assert.match(out.warnings[0], /Cannot write context 'compact' of modifier 'density'/);
    assert.doesNotMatch(out.css, /data-density/);
  });

  it('refuses to sit inside a rule', async () => {
    await assert.rejects(run('a { @toghen contexts ds; }', doc(DENSITY)), /inside a rule/);
  });

  it('puts a block and a --when- mixin inside an at-rule spelled over two lines, or with no space after its name', async () => {
    for (const [atRule, written] of [
      ['@media (min-width: 10px)\n  and (max-width: 90px)', '@media (min-width: 10px) and (max-width: 90px)'],
      ['@media\n(min-width: 10px)', '@media (min-width: 10px)'],
      ['@media(min-width: 10px)', '@media (min-width: 10px)'],
    ]) {
      const d = doc({ $extensions: { 'com.toghen': { css: { atRule } } } });
      const { css } = await run('@toghen contexts ds.gap; @toghen mixins;', d);
      assert.ok(css.startsWith(`:root { --gap: 8px } ${written} { :root { --gap: 4px } } @mixin`), css);
      assert.ok(css.includes(`@mixin --when-density-compact { ${written} { @contents } }`), css);
    }
  });

  it("keeps the library's sentence for a context whose at-rule does not start with @", async () => {
    const out = await run(
      '@toghen contexts ds;',
      doc({ $extensions: { 'com.toghen': { css: { atRule: 'media (min-width: {context})' } } } }),
      { onUnresolved: 'warn' },
    );
    assert.deepEqual(out.warnings, [
      `[@toghen/postcss] Cannot write the contexts of "ds": The CSS selector of context 'compact' of modifier 'density': atRule must start with '@', got 'media (min-width: compact)'.`,
    ]);
  });

  it('refuses two non-default contexts spelled the same, and writes nothing for that modifier', async () => {
    const document = doc(DENSITY);
    document.modifiers!.theme.$extensions = { 'com.toghen': { css: { selector: '.alt' } } };
    const out = await run('@toghen contexts ds;', document, { onUnresolved: 'warn' });
    assert.deepEqual(out.warnings, [
      "[@toghen/postcss] Cannot write the contexts of modifier 'theme': contexts 'dark' and 'contrast' have the same CSS spelling, so neither block could be told from the other. Give each its own selector or at-rule.",
    ]);
    assert.doesNotMatch(out.css, /\.alt/);
    assert.match(out.css, /\[data-density='compact'\]/);
    await assert.rejects(run('@toghen contexts ds;', document), /contexts 'dark' and 'contrast' have the same CSS spelling/);
  });

  it("says what it was writing, and the library's sentence names the token, for a reference to a non-scalar inside a string", async () => {
    // A fontFamily list cannot be interpolated into a string: the library throws InvalidInterpolationError.
    const document = doc(DENSITY);
    const source = (document.sets as any).base.sources[0];
    source.font = { base: { $type: 'fontFamily', $value: ['Inter', 'Helvetica Neue', 'sans-serif'] } };
    source.card.label = { $type: 'string', $value: 'set in {font.base}' };
    const sentence =
      'Reference {font.base} inside the string value of token "ds.card.label" at $value (mode "light/cosy") resolved to an array, which cannot be interpolated into a string. Use the reference as the entire $value instead.';
    const contexts = await run('@toghen contexts ds;', document, { onUnresolved: 'warn' });
    assert.deepEqual(contexts.warnings, [`[@toghen/postcss] Cannot write the contexts of "ds": ${sentence}`]);
    const mixins = await run('@toghen mixins ds;', document, { onUnresolved: 'warn' });
    assert.deepEqual(mixins.warnings, [`[@toghen/postcss] Cannot write the mixins of "card": ${sentence}`]);
    await assert.rejects(run('@toghen contexts ds;', document), {
      message: /Cannot write the contexts of "ds": Reference \{font\.base\} inside the string value of token "ds\.card\.label"/,
    });
  });
});

describe('a token that points elsewhere in a context, and lands on the same value', () => {
  // dark changes `ink`, and points `line` and the colour of `card.border` at `rule`, which has the value `ink` had
  const border = (tint: string) => ({ $type: 'border', $value: { width: px(1), style: 'solid', color: tint } });
  const pointing = (css: Record<string, unknown>): ResolverDocument => ({
    version: '2025-11-01',
    name: 'ds',
    sets: {
      base: {
        sources: [
          {
            ink: { $type: 'color', $value: srgb(0.2) },
            rule: { $type: 'color', $value: srgb(0.2) },
            twin: { $type: 'color', $value: srgb(0.2) },
            line: { $type: 'color', $value: '{ink}' },
            still: { $type: 'color', $value: '{rule}' },
            card: { border: border('{ink}') },
            fixed: { border: border('{rule}') },
          },
        ],
      },
    },
    modifiers: {
      theme: {
        default: 'light',
        contexts: {
          light: [],
          dark: [
            {
              ink: { $value: srgb(1) },
              line: { $value: '{rule}' },
              still: { $value: '{twin}' },
              card: { border: border('{rule}') },
              fixed: { border: border('{twin}') },
            },
          ],
        },
        $extensions: { 'com.toghen': { css } },
      },
    },
    resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }],
  });
  const BLOCKS = { contexts: { dark: { selector: '.dark' } } };
  // `still` and `fixed` point elsewhere too, and nothing they name changes: their text left standing is right
  const DARK = '--ink: #ffffff; --line: var(--rule); --card-border: 1px solid var(--rule); --card-border-color: var(--rule)';

  it("is written in the context's block, with the member of a border, under references: 'var'", async () => {
    const out = await run('@toghen contexts ds;', pointing(BLOCKS), { references: 'var' });
    assert.equal(out.css.split('.dark { ')[1], `${DARK} }`);
    assert.deepEqual(out.warnings, []);
  });

  it('is written by @toghen declare, with and without from', async () => {
    const out = await run(
      '.dark { @toghen declare ds, theme=dark; } .dark .light { @toghen declare ds.line, theme=light from theme=dark; }',
      pointing(BLOCKS),
      { references: 'var' },
    );
    assert.equal(out.css, `.dark { ${DARK}; } .dark .light { --line: var(--ink); }`);
  });

  it('is a pair for a modifier written with light-dark()', async () => {
    const out = await run(
      '@toghen contexts ds.line; @toghen contexts ds.still;',
      pointing({ lightDark: { light: 'light', dark: 'dark' } }),
      { references: 'var' },
    );
    assert.equal(out.css, ':root { --line: light-dark(var(--ink), var(--rule)) } :root { --still: var(--rule) }');
  });

  it('is written member by member where the whole value is a reference: the member that would follow, and no other', async () => {
    const d = pointing(BLOCKS);
    const base = (d.sets as any).base.sources[0];
    base.frame = { border: border('{rule}') };
    base.mirror = { border: border('{rule}') };
    base.soft = { border: { $type: 'border', $value: '{frame.border}' } };
    const dark = (d.modifiers as any).theme.contexts.dark[0];
    dark.frame = { border: { $value: { ...border('{rule}').$value, width: px(3) } } };
    dark.soft = { border: { $value: '{mirror.border}' } };
    const out = await run('@toghen contexts ds.soft;', d, { references: 'var' });
    assert.match(out.css, /\.dark \{ --soft-border: var\(--mirror-border\); --soft-border-width: var\(--mirror-border-width\) \}$/);
  });

  it("is left out under references: 'resolve', where the value is written", async () => {
    const out = await run('@toghen contexts ds;', pointing(BLOCKS));
    assert.match(out.css, /\.dark \{ --ink: #ffffff \}$/);
  });
});

describe('a text style a context gives without a member', () => {
  const text = (more: object = {}) => ({
    fontFamily: ['Inter', 'sans-serif'],
    fontSize: px(16),
    fontWeight: 400,
    lineHeight: 1.5,
    ...more,
  });
  const styles = (body: unknown, compact: unknown, plain: unknown = text()): ResolverDocument => ({
    version: '2025-11-01',
    name: 'ds',
    sets: {
      base: { sources: [{ plain: { $type: 'typography', $value: plain }, body: { $type: 'typography', $value: body } }] },
    },
    modifiers: {
      density: { default: 'cosy', contexts: { cosy: [], compact: [{ body: { $value: compact } }] }, ...DENSITY },
    },
    resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/density' }],
  });
  const spaced = text({ letterSpacing: px(1) });
  const ALL = ['block', 'font'].flatMap((typography) =>
    ['resolve', 'var'].map((references) => ({ typography, references }) as Partial<ToghenPluginOptions>),
  );
  /** The value of a property in the block under a selector. */
  const at = (css: string, selector: string, prop: string) =>
    css
      .split(`${selector} { `)[1]
      .split(' }')[0]
      .split(/; ?/)
      .find((w) => w.startsWith(`${prop}: `))
      ?.slice(prop.length + 2);
  const COMPACT = "[data-density='compact']";

  it('has its initial value there, given whole or by reference', async () => {
    for (const options of ALL) {
      for (const compact of [text(), '{plain}']) {
        const out = await run('@toghen contexts ds; .c { @toghen declare ds.body, density=compact; }', styles(spaced, compact), options);
        assert.equal(at(out.css, ':root', '--body-letter-spacing'), '1px');
        assert.equal(at(out.css, COMPACT, '--body-letter-spacing'), 'normal', out.css);
        assert.equal(at(out.css, '.c', '--body-letter-spacing'), 'normal', out.css);
        // no style named `plain` has one in any context
        assert.doesNotMatch(out.css, /--plain-letter-spacing/);
        assert.deepEqual(out.warnings, []);
      }
    }
  });

  it('has its initial value in the defaults where a context alone gives it, and the mixin reads it', async () => {
    for (const options of ALL) {
      const out = await run('@toghen contexts ds; @toghen mixins;', styles(text(), spaced), options);
      assert.equal(at(out.css, ':root', '--body-letter-spacing'), 'normal', out.css);
      assert.equal(at(out.css, COMPACT, '--body-letter-spacing'), '1px');
      assert.equal(at(out.css, '@mixin --body', 'letter-spacing'), 'var(--body-letter-spacing, normal)', out.css);
    }
  });

  it("keeps the reference to a style whose own member the contexts change, under references: 'var'", async () => {
    // `body` is `plain` in every context, and compact gives `plain` a letter spacing
    const d = styles('{plain}', '{plain}');
    (d.modifiers as any).density.contexts.compact = [{ plain: { $value: spaced } }];
    const out = await run('@toghen contexts ds;', d, { references: 'var' });
    assert.equal(at(out.css, ':root', '--plain-letter-spacing'), 'normal');
    assert.equal(at(out.css, ':root', '--body-letter-spacing'), 'var(--plain-letter-spacing)');
    assert.equal(at(out.css, COMPACT, '--body-letter-spacing'), 'var(--plain-letter-spacing)');
  });

  it('is read as its initial value, and a member that no context gives stays an error', async () => {
    const read = 'a { letter-spacing: t(ds.body.letterSpacing); } b { letter-spacing: t(ds.body.letterSpacing, density=compact); }';
    const out = await run(read, styles(spaced, text()));
    assert.equal(out.css, 'a { letter-spacing: var(--body-letter-spacing, 1px); } b { letter-spacing: normal; }');
    await assert.rejects(run('a { letter-spacing: t(ds.plain.letterSpacing); }', styles(spaced, text())), /Cannot resolve token/);
    await assert.rejects(run('a { x: t(ds.body.letterSpacng); }', styles(spaced, text())), /Cannot resolve token/);
    await assert.rejects(run('a { x: t(ds.body.letterSpacing.unit, density=compact); }', styles(spaced, text())), /Cannot resolve token/);
  });

  it('keeps the value of the default, and says nothing, where CSS gives a member no one initial value', async () => {
    const out = await run('@toghen contexts ds;', styles(text({ textAlign: 'end' }), text()));
    assert.equal(at(out.css, ':root', '--body-text-align'), 'end');
    assert.doesNotMatch(out.css.split(COMPACT)[1] ?? '', /text-align/);
  });
});

describe('a token one modifier changes and a second gives back', () => {
  const ink = (v: number) => ({ $type: 'color', $value: srgb(v) });
  const attribute = (name: string) => ({ 'com.toghen': { css: { selector: `[data-${name}='{context}']` } } });
  type Contexts = Record<string, Record<string, unknown>>;
  /** Two modifiers, theme (light, dark) before density (cosy, compact), or the other way round. */
  const two = (
    base: Record<string, unknown>,
    dark: object,
    compact: object,
    more: Record<string, Contexts> = {},
    order = ['theme', 'density'],
  ) =>
    ({
      version: '2025-11-01',
      name: 'ds',
      sets: { base: { sources: [base] } },
      modifiers: {
        theme: { default: 'light', contexts: { light: [], dark: [dark] }, $extensions: attribute('theme'), ...more.theme },
        density: { default: 'cosy', contexts: { cosy: [], compact: [compact] }, $extensions: attribute('density'), ...more.density },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, ...order.map((name) => ({ $ref: `#/modifiers/${name}` }))],
    }) as unknown as ResolverDocument;
  const warnings = async (document: ResolverDocument, options: Partial<ToghenPluginOptions> = {}) =>
    (await run('@toghen contexts ds;', document, { onUnresolved: 'warn', ...options })).warnings;
  const said = (props: string, advice: string, writer = 'theme', silent = 'density') =>
    `[@toghen/postcss] ${props} under '${writer}', and '${silent}' gives ${props.endsWith('change') ? 'them' : 'it'} back as by default, so the block of '${silent}' leaves ${props.endsWith('change') ? 'them' : 'it'} out: where both apply, the value of '${writer}' stays. ${advice}`;
  const CHAINED = "Use bind: 'chain', or declare the combination yourself.";
  const VARS = "Use references: 'var' with bind: 'chain', or declare the combination yourself.";
  const APART =
    "bind: 'chain' does not chain a text style or a member: give the member a token of its own, or declare the combination yourself.";
  const SPELLED = "Spell the modifiers with a selector or an at-rule and use bind: 'chain', or declare the combination yourself.";
  const given = () => two({ t: ink(0.2) }, { t: { $value: srgb(1) } }, { t: { $value: srgb(0.2) } });

  it("is warned of, naming bind: 'chain', and stops the build under throw", async () => {
    for (const references of ['resolve', 'var'] as const) {
      assert.deepEqual(await warnings(given(), { references }), [said('--t changes', CHAINED)]);
      await assert.rejects(run('@toghen contexts ds;', given(), { references }), /--t changes under 'theme', and 'density' gives it back/);
      assert.deepEqual(await warnings(given(), { references, onUnresolved: 'ignore' }), []);
      // the chain it names is right, and says nothing
      const chained = await run('@toghen contexts ds;', given(), { references, bind: 'chain' });
      assert.deepEqual(chained.warnings, []);
      assert.match(chained.css, /--t: var\(--t--density, var\(--t--theme, #333333\)\)/);
    }
  });

  it('is not warned of where the later modifier is the one that changes it: its block comes last and is right', async () => {
    for (const references of ['resolve', 'var'] as const) {
      const document = two({ t: ink(0.2) }, { t: { $value: srgb(1) } }, { t: { $value: srgb(0.2) } }, {}, ['density', 'theme']);
      assert.deepEqual(await warnings(document, { references }), []);
      // nor where the second says nothing of it
      assert.deepEqual(await warnings(two({ t: ink(0.2) }, { t: { $value: srgb(1) } }, { u: ink(0) }), { references }), []);
    }
  });

  it('is warned of where the earlier modifier alone gives it, and the later only changes what it refers to', async () => {
    // dark points `line` at `rule`, which has the value `ink` has by default; compact changes `ink`, and writes `line` for it
    const document = two(
      { ink: ink(0.2), rule: ink(0.2), line: { $type: 'color', $value: '{ink}' } },
      { line: { $value: '{rule}' } },
      { ink: { $value: srgb(1) } },
    );
    for (const references of ['resolve', 'var'] as const) {
      assert.deepEqual(await warnings(document, { references }), [
        said('--line changes', references === 'var' ? CHAINED : VARS, 'density', 'theme'),
      ]);
    }
  });

  it("is warned of under 'var' in a context where the later modifier only changes what it refers to", async () => {
    // compact gives `line` what `ink` has by default; dim gives `line` itself, and dark only `ink`, which the text in its block follows
    const line = (dim: object) =>
      two(
        { ink: ink(0.2), line: { $type: 'color', $value: '{ink}' } },
        {},
        { line: { $value: srgb(0.2) } },
        { theme: { contexts: { light: [], dark: [{ ink: { $value: srgb(1) } }], dim: [dim] } } as unknown as Contexts },
        ['density', 'theme'],
      );
    const both = await warnings(line({ line: { $value: srgb(0) } }), { references: 'var' });
    assert.deepEqual(both, [said('--line changes', CHAINED)]);
  });

  it('is warned of where the other modifier alone changes nothing, and the two together do', async () => {
    // compact refers `t` to `rule`, which has the value `t` has by default; dark changes `rule`, and dim writes `t` for the theme
    const document = two(
      { t: ink(0.2), rule: ink(0.2) },
      { rule: { $value: srgb(0) } },
      { t: { $value: '{rule}' } },
      {
        theme: { contexts: { light: [], dark: [{ rule: { $value: srgb(0) } }], dim: [{ t: { $value: srgb(1) } }] } } as unknown as Contexts,
      },
      ['density', 'theme'],
    );
    assert.deepEqual(await warnings(document), [said('--t changes', VARS)]);
    // the chain alone would not do, and with both nothing is left to say
    assert.match((await warnings(document, { bind: 'chain' })).join(), /references: 'var'/);
    assert.deepEqual(await warnings(document, { bind: 'chain', references: 'var' }), []);
  });

  it("is warned of under 'resolve' for a token that only refers to it, and under 'var' for the token itself alone", async () => {
    const document = two(
      { t: ink(0.2), copy: { $type: 'color', $value: '{t}' } },
      { t: { $value: srgb(1) } },
      { t: { $value: srgb(0.2) } },
    );
    assert.deepEqual(await warnings(document, { references: 'var' }), [said('--t changes', CHAINED)]);
    assert.deepEqual(await warnings(document), [said('--t changes', CHAINED), said('--copy changes', VARS)]);
  });

  it('has another advice for a member and for a text style, which are never chained', async () => {
    const card = (v: number) => ({ border: { $type: 'border', $value: { width: px(1), style: 'solid', color: srgb(v) } } });
    const border = await warnings(two({ card: card(0.2) }, { card: card(1) }, { card: card(0.2) }));
    assert.deepEqual(border, [said('--card-border changes', CHAINED), said('--card-border-color changes', APART)]);

    const body = (more: object) => ({
      body: { $type: 'typography', $value: { fontFamily: ['Inter'], fontSize: px(16), fontWeight: 400, lineHeight: 1.5, ...more } },
    });
    const text = two(body({}), body({ fontSize: px(18), letterSpacing: px(1) }), body({}));
    // one message for the style, whatever the number of its members
    assert.deepEqual(await warnings(text), [said('--body-font-size and --body-letter-spacing change', APART)]);
    assert.deepEqual(await warnings(text, { typography: 'font' }), [said('--body and --body-letter-spacing change', APART)]);
  });

  it('has another advice for a modifier written with light-dark(), which cannot be chained', async () => {
    const lightDark = (light: string, dark: string) => ({ $extensions: { 'com.toghen': { css: { lightDark: { light, dark } } } } });
    const theme = { theme: lightDark('light', 'dark') as unknown as Contexts };
    const document = two({ t: ink(0.2) }, { t: { $value: srgb(1) } }, { t: { $value: srgb(0.2) } }, theme);
    assert.deepEqual(await warnings(document), [said('--t changes', SPELLED)]);
    // two of them are one pair, taken together
    const both = two(
      { t: ink(0.2) },
      { t: { $value: srgb(1) } },
      { t: { $value: srgb(0.2) } },
      {
        ...theme,
        density: lightDark('cosy', 'compact') as unknown as Contexts,
      },
    );
    assert.deepEqual(await warnings(both), []);
  });

  it("is not warned of under 'var' where the text left standing follows what the second changes", async () => {
    // compact says again that `line` is `{ink}`, and changes `rule`, where dark points `ink`: `var(--ink)` gives that value
    const document = two(
      { rule: ink(0.2), ink: ink(0.6), line: { $type: 'color', $value: '{ink}' } },
      { ink: { $value: '{rule}' } },
      { rule: { $value: srgb(1) }, line: { $value: '{ink}' } },
    );
    assert.deepEqual(await warnings(document, { references: 'var' }), []);
    assert.deepEqual(await warnings(document), [said('--ink changes', VARS), said('--line changes', VARS)]);
    // nor of a value the core computes, which compact says again, or which dark gives and wins
    const mix = (name: string) => ({ $type: 'color', $value: `color-mix(in srgb, {${name}} 50%, white)` });
    const again = two(
      { rule: ink(0.2), ink: ink(0.6), tint: mix('ink') },
      { ink: { $value: '{rule}' } },
      { rule: { $value: srgb(1) }, tint: mix('ink') },
    );
    assert.deepEqual(await warnings(again, { references: 'var' }), []);
    const last = two({ ink: ink(0.6), tint: ink(0.3) }, { tint: mix('ink') }, { ink: { $value: srgb(0) }, tint: ink(0.3) }, {}, [
      'density',
      'theme',
    ]);
    assert.deepEqual(await warnings(last, { references: 'var' }), []);
  });

  it('is asked of two light-dark() modifiers as of one, since one color-scheme sets both', async () => {
    const lightDark = (light: string, dark: string) =>
      ({ $extensions: { 'com.toghen': { css: { lightDark: { light, dark } } } } }) as unknown as Contexts;
    const scheme = (base: Record<string, unknown>, dark: object, compact: object, high: object, sides = lightDark('light', 'dark')) => {
      const document = two(base, dark, compact, { theme: sides, density: lightDark('cosy', 'compact') });
      (document.modifiers as any).contrast = {
        default: 'low',
        contexts: { low: [], high: [high] },
        $extensions: attribute('contrast'),
      };
      return { ...document, resolutionOrder: [...document.resolutionOrder, { $ref: '#/modifiers/contrast' }] } as ResolverDocument;
    };
    // high gives `t` back in dark alone; compact, which the same color-scheme sets, has it so already: right as written
    const right = scheme(
      { t: ink(0.2), u: ink(0.2) },
      { t: { $value: srgb(1) } },
      { t: { $value: srgb(0.2) }, u: { $value: srgb(0.8) } },
      { t: { $value: srgb(0.2) } },
    );
    assert.deepEqual(await warnings(right), []);
    // light is the side of dark: `t` is white on both sides, and high gives it back
    const wrong = scheme(
      { t: ink(0.2) },
      { t: { $value: srgb(1) } },
      { t: { $value: srgb(1) } },
      { t: { $value: srgb(0.2) } },
      lightDark('dark', 'light'),
    );
    assert.match((await run('@toghen contexts ds;', wrong, { onUnresolved: 'warn' })).css, /:root { --t: #ffffff }/);
    assert.match((await warnings(wrong)).join(), /--t changes under 'theme', and 'contrast' gives it back/);
  });

  it('says nothing more of a context refused for its spelling', async () => {
    const unspelled = two(
      { t: ink(0.2) },
      { t: { $value: srgb(1) } },
      { t: { $value: srgb(0.2) } },
      {
        density: { $extensions: {} } as unknown as Contexts,
      },
    );
    const out = await warnings(unspelled);
    assert.equal(out.length, 1);
    assert.match(out[0], /Cannot write context 'compact' of modifier 'density'/);
  });
});

describe("a line that wins over an earlier block, under references: 'var'", () => {
  const DARK = "[data-theme='dark']";
  const document = (base: object, compact: object, dark: object): ResolverDocument =>
    ({
      version: '2025-11-01',
      name: 'ds',
      sets: { base: { sources: [base] } },
      modifiers: {
        density: {
          default: 'cosy',
          contexts: { cosy: [], compact: [compact] },
          $extensions: { 'com.toghen': { css: { contexts: { compact: { selector: '.compact' } } } } },
        },
        theme: {
          default: 'light',
          contexts: { light: [], dark: [dark] },
          $extensions: { 'com.toghen': { css: { selector: "[data-theme='{context}']" } } },
        },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/density' }, { $ref: '#/modifiers/theme' }],
    }) as unknown as ResolverDocument;
  const color = (v: number) => ({ $type: 'color', $value: srgb(v) });
  const CHAINED = "Use bind: 'chain', or declare the combination yourself.";
  const APART =
    "bind: 'chain' does not chain a text style or a member: give the member a token of its own, or declare the combination yourself.";
  const said = (props: string, advice: string) =>
    `[@toghen/postcss] ${props} under 'density' and 'theme', and the later block wins where both apply, with a value that is not the one of the two together. ${advice}`;

  it('is warned of, never an error, where the token only points elsewhere in the later one', async () => {
    // dark points `line` at `rule`, so the block of light holds `line` too, and takes the value of compact away
    const d = document(
      { ink: color(0.2), rule: color(0.2), line: { $type: 'color', $value: '{ink}' } },
      { line: { $value: srgb(0) } },
      { ink: { $value: srgb(1) }, line: { $value: '{rule}' } },
    );
    const out = await run('@toghen contexts ds;', d, { references: 'var' });
    assert.match(out.css, /\[data-theme='light'\] \{ --ink: #333333; --line: var\(--ink\) \}/);
    assert.deepEqual(out.warnings, [
      "[@toghen/postcss] --line changes under 'density' and 'theme', and the later block wins where both apply, with a value that is not the one of the two together. Use bind: 'chain', or declare the combination yourself.",
    ]);
    assert.deepEqual((await run('@toghen contexts ds;', d, { references: 'var', bind: 'chain' })).warnings, []);
  });

  it('is warned of where the later one leaves out a member of a text style', async () => {
    const body = (more: object) => ({
      body: { $type: 'typography', $value: { fontFamily: ['Inter'], fontSize: px(16), fontWeight: 400, lineHeight: 1.5, ...more } },
    });
    const d = document(body({}), body({ letterSpacing: px(1) }), body({ letterSpacing: px(2) }));
    const out = await run('@toghen contexts ds;', d, { references: 'var' });
    assert.match(out.css, new RegExp(`${DARK.replace(/[[\]]/g, '\\$&')} \\{ --body-letter-spacing: 2px`));
    assert.deepEqual(out.warnings, [
      "[@toghen/postcss] --body-letter-spacing changes under 'density' and 'theme', and the later block wins where both apply, with a value that is not the one of the two together. bind: 'chain' does not chain a text style or a member: give the member a token of its own, or declare the combination yourself.",
    ]);
  });

  it('is warned of, never an error, where both blocks write a value of their own', async () => {
    // the block of light gives back the value by default, and takes the one of compact away
    const base = { t: color(0.2), copy: { $type: 'color', $value: '{t}' } };
    const d = document(base, { t: { $value: srgb(0) } }, { t: { $value: srgb(1) } });
    const out = await run('@toghen contexts ds;', d, { references: 'var' });
    // once, and not for `copy`, which follows it
    assert.deepEqual(out.warnings, [said('--t changes', CHAINED)]);
    assert.deepEqual((await run('@toghen contexts ds;', d, { references: 'var', bind: 'chain' })).warnings, []);
  });

  it('says nothing where each of the two values stands where it is the right one', async () => {
    // light has no block: where both apply, dark comes last, as in the resolver
    const d = document({ t: color(0.2) }, { t: { $value: srgb(0) } }, { t: { $value: srgb(1) } });
    (d.modifiers as any).theme.$extensions = { 'com.toghen': { css: { contexts: { dark: { selector: '.dark' } } } } };
    assert.deepEqual((await run('@toghen contexts ds;', d, { references: 'var' })).warnings, []);
  });

  it('is said once for a composite and its members', async () => {
    const card = (width: number, v: number) => ({
      card: { border: { $type: 'border', $value: { width: px(width), style: 'solid', color: srgb(v) } } },
    });
    const d = document(card(1, 0.2), card(2, 0), card(3, 1));
    assert.deepEqual((await run('@toghen contexts ds;', d, { references: 'var' })).warnings, [
      said('--card-border and --card-border-width and --card-border-color change', APART),
    ]);
  });

  it('says nothing where another text has the same value, computed or not', async () => {
    const calc = (name: string, by: number) => ({ $type: 'dimension', $value: `calc({${name}} * ${by})` });
    const gap = (v: number) => ({ $type: 'dimension', $value: px(v) });
    const d = document({ a: gap(4), b: gap(8), t: calc('a', 2) }, { t: calc('b', 1) }, { t: gap(1) });
    assert.deepEqual((await run('@toghen contexts ds;', d, { references: 'var' })).warnings, []);
    const larger = { $type: 'dimension', $value: 'max({b}, 1px)' };
    const max = document({ a: gap(4), b: gap(8), t: larger }, { t: calc('b', 1) }, { t: gap(1) });
    assert.deepEqual((await run('@toghen contexts ds;', max, { references: 'var' })).warnings, []);
    // a number's calc() is left to the browser, and is a value all the same
    const n = ($value: unknown) => ({ $type: 'number', $value });
    const numbers = document({ a: n(4), b: n(8), t: n('calc({a} * 2)') }, { t: n('calc({b} * 1)') }, { t: n(1) });
    assert.deepEqual((await run('@toghen contexts ds;', numbers, { references: 'var' })).warnings, []);
    (d.sets as any).base.sources[0].b = gap(9);
    assert.deepEqual((await run('@toghen contexts ds;', d, { references: 'var' })).warnings, [said('--t changes', CHAINED)]);
  });

  it('names a spelling first where a third modifier is written with light-dark(), which refuses the chain', async () => {
    const d = document({ t: color(0.2) }, { t: { $value: srgb(0) } }, { t: { $value: srgb(1) } });
    (d.modifiers as any).scheme = {
      default: 'day',
      contexts: { day: [], night: [] },
      $extensions: { 'com.toghen': { css: { lightDark: { light: 'day', dark: 'night' } } } },
    };
    (d.resolutionOrder as any).push({ $ref: '#/modifiers/scheme' });
    assert.deepEqual((await run('@toghen contexts ds;', d, { references: 'var' })).warnings, [
      said('--t changes', "Spell the modifiers with a selector or an at-rule and use bind: 'chain', or declare the combination yourself."),
    ]);
  });

  it('says nothing where the later block has the value of the two together', async () => {
    // compact and dark both leave the letter spacing out, each for the whole style
    const body = (more: object) => ({
      body: { $type: 'typography', $value: { fontFamily: ['Inter'], fontSize: px(16), fontWeight: 400, lineHeight: 1.5, ...more } },
    });
    const d = document(body({ letterSpacing: px(1) }), body({}), body({}));
    (d.modifiers as any).theme.$extensions = { 'com.toghen': { css: { contexts: { dark: { selector: '.dark' } } } } };
    assert.deepEqual((await run('@toghen contexts ds;', d, { references: 'var' })).warnings, []);
  });
});

describe('a token that no modifier changes alone, and two together do', () => {
  const color = (v: number) => ({ $type: 'color', $value: srgb(v) });
  /** Compact refers to `rule`, which has the value by default of what refers to it, and dark changes `rule`. */
  const document = (base: object, compact: object, theme: object = { selector: "[data-theme='{context}']" }) =>
    ({
      version: '2025-11-01',
      name: 'ds',
      sets: { base: { sources: [{ rule: color(0.2), ...base }] } },
      modifiers: {
        density: {
          default: 'cosy',
          contexts: { cosy: [], compact: [compact] },
          $extensions: { 'com.toghen': { css: { selector: "[data-density='{context}']" } } },
        },
        theme: { default: 'light', contexts: { light: [], dark: [{ rule: color(1) }] }, $extensions: { 'com.toghen': { css: theme } } },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/density' }, { $ref: '#/modifiers/theme' }],
    }) as unknown as ResolverDocument;
  const said = (prop: string, advice: string) =>
    `[@toghen/postcss] ${prop} changes where 'density' and 'theme' both apply, and under neither alone, so the blocks of both leave it out: where both apply, the value without the two stays. ${advice}, or declare the combination yourself.`;
  const pointed = () => document({ t: color(0.2), copy: { $type: 'color', $value: '{t}' } }, { t: { $value: '{rule}' } });

  it("is warned of, never an error, and bind: 'chain' puts it right", async () => {
    const out = await run('@toghen contexts ds;', pointed(), { references: 'var' });
    assert.equal(out.css.match(/--t:/g)?.length, 1);
    assert.deepEqual(out.warnings, [said('--t', "Use bind: 'chain'")]);
    const chained = await run('@toghen contexts ds;', pointed(), { references: 'var', bind: 'chain' });
    assert.deepEqual(chained.warnings, []);
    assert.match(chained.css, /--t: var\(--t--density, #333333\)/);
  });

  it("is warned of under 'resolve' too, for what refers to it as well, naming references: 'var'", async () => {
    const advice = "Use references: 'var' with bind: 'chain'";
    const out = await run('@toghen contexts ds;', pointed(), { references: 'resolve' });
    assert.deepEqual(out.warnings, [said('--t', advice), said('--copy', advice)]);
  });

  it('has another advice for a member, and for a modifier written with light-dark()', async () => {
    const card = (color: unknown) => ({ card: { border: { $type: 'border', $value: { width: px(1), style: 'solid', color } } } });
    const border = await run('@toghen contexts ds;', document(card(srgb(0.2)), card('{rule}')), { references: 'var' });
    assert.deepEqual(border.warnings, [
      "[@toghen/postcss] --card-border and --card-border-color change where 'density' and 'theme' both apply, and under neither alone, so the blocks of both leave them out: where both apply, the value without the two stays. bind: 'chain' does not chain a text style or a member: give the member a token of its own, or declare the combination yourself.",
    ]);
    const lit = document({ t: color(0.2) }, { t: { $value: '{rule}' } }, { lightDark: { light: 'light', dark: 'dark' } });
    assert.deepEqual((await run('@toghen contexts ds;', lit, { references: 'var' })).warnings, [
      said('--t', "Spell the modifiers with a selector or an at-rule and use bind: 'chain'"),
    ]);
  });

  it("is warned of under 'resolve' where the text left standing is a calc(), which follows nothing there", async () => {
    const advice = "Use references: 'var' with bind: 'chain'";
    for (const [$type, of] of [
      ['number', (v: number) => v],
      ['duration', (value: number) => ({ value, unit: 'ms' })],
    ] as const) {
      const token = ($value: unknown) => ({ $type, $value });
      const d = document({ o: token(of(4)), r: token(of(4)), t: token('calc({o} * 2)') }, { o: { $value: '{r}' } });
      (d.modifiers as any).theme.contexts.dark = [{ r: token(of(8)) }];
      const out = await run('@toghen contexts ds;', d, { references: 'resolve' });
      assert.match(out.css, /--t: calc\(4(ms)? \* 2\)/);
      assert.deepEqual(out.warnings, [said('--o', advice), said('--t', advice)]);
      assert.deepEqual((await run('@toghen contexts ds;', d, { references: 'var' })).warnings, [said('--o', "Use bind: 'chain'")]);
    }
  });

  it('says nothing of a colour in a string, which the core spells in its own way there', async () => {
    const plain = (v: number) => ({ $type: 'color', $value: { colorSpace: 'srgb', components: [v, v, v] } });
    const width = (v: number) => ({ $type: 'dimension', $value: px(v) });
    const line = { $type: 'string', $value: '{w} solid {c}' };
    // each modifier gives `line` a part of the same value: no block writes it, and it is right
    const d = document({ w: width(1), c: plain(0), line }, { w: width(1), line });
    (d.modifiers as any).theme.contexts.dark = [{ c: plain(0) }];
    assert.deepEqual((await run('@toghen contexts ds;', d, { references: 'var' })).warnings, []);
  });

  it('is reported too where the block of one writes it with the text by default', async () => {
    // light gives `t` its value by default again, so compact shows only beside dark, whose block writes `t` for `dim`
    const d = document({ t: color(0.2) }, { t: color(0) });
    (d.modifiers as any).theme.contexts = { light: [{ t: color(0.2) }], dark: [{ rule: color(1) }], dim: [{ t: color(0.5) }] };
    for (const references of ['resolve', 'var'] as const) {
      const system = new Resolver(d).resolveContextsToDesignSystem();
      const result = await postcss([toghenPlugin({ system, references, onUnresolved: 'warn' })]).process('@toghen contexts ds;', {
        from: undefined,
      });
      assert.equal(
        result.warnings().filter((w) => /--t changes under 'theme', and 'density' gives it back/.test(w.text)).length,
        1,
        references,
      );
    }
  });

  it('says nothing where the value by default is right in every combination', async () => {
    const d = document({ t: color(0.2), other: color(0.2) }, { t: { $value: '{other}' } });
    for (const references of ['resolve', 'var'] as const)
      assert.deepEqual((await run('@toghen contexts ds;', d, { references })).warnings, []);
  });
});

describe('a token with no value in a context of the modifier that writes it, and another modifier gives it one there', () => {
  const color = (v: number) => ({ $type: 'color', $value: srgb(v) });
  const attribute = (name: string) => ({ 'com.toghen': { css: { selector: `[data-${name}='{context}']` } } });
  /** `t` has a value under light, and none under dark, where compact gives it one. */
  const document = (order = ['density', 'theme'], base: object = {}, compact: object = { t: color(1) }) =>
    ({
      version: '2025-11-01',
      name: 'ds',
      sets: { base: { sources: [{ x: color(0.5), ...base }] } },
      modifiers: {
        density: { default: 'cosy', contexts: { cosy: [], compact: [compact] }, $extensions: attribute('density') },
        theme: { default: 'light', contexts: { light: [{ t: color(0.2) }], dark: [] }, $extensions: attribute('theme') },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, ...order.map((name) => ({ $ref: `#/modifiers/${name}` }))],
    }) as unknown as ResolverDocument;
  const said = (prop: string, advice: string) =>
    `[@toghen/postcss] ${prop} has no value in context 'dark' of 'theme' alone, so no block writes it there. Where a context of 'density' that gives it one applies too, another value stays. ${advice}, or declare the combination yourself.`;

  it("is warned of, never an error, and bind: 'chain' puts it right", async () => {
    for (const references of ['resolve', 'var'] as const) {
      // `run` builds under 'throw': the value at :root is what dark and compact show together
      const out = await run('@toghen contexts ds;', document(), { references });
      assert.equal(out.css.match(/--t: [^;}]*/g)?.join(), '--t: #333333 ,--t: #333333 ');
      assert.deepEqual(out.warnings, [said('--t', "Use bind: 'chain'")]);
    }
    const chained = await run('@toghen contexts ds;', document(), { references: 'var', bind: 'chain' });
    assert.match(chained.css, /\[data-density='compact'\] \{ --t--density: #ffffff; --t: var\(--t--theme, var\(--t--density\)\)/);
    assert.ok(!chained.warnings.some((w) => w.includes('so no block writes it there')));
  });

  it('is said the same way where the default context has no spelling, and so no block', async () => {
    const d = document();
    (d.modifiers as any).theme.$extensions = { 'com.toghen': { css: { contexts: { dark: { selector: '.dark' } } } } };
    assert.deepEqual((await run('@toghen contexts ds;', d, { references: 'var' })).warnings, [said('--t', "Use bind: 'chain'")]);
  });

  it('says nothing where the value that stands is the right one, or where no context gives one', async () => {
    for (const references of ['resolve', 'var'] as const) {
      // compact comes last, and its block writes the value
      const last = await run('@toghen contexts ds;', document(['theme', 'density']), { references });
      assert.ok(!last.warnings.some((w) => w.includes('has no value')), last.warnings.join());
      const same = await run('@toghen contexts ds;', document(undefined, {}, { t: color(0.2) }), { references });
      assert.deepEqual(same.warnings, []);
      const none = await run('@toghen contexts ds;', document(undefined, {}, { x: color(1) }), { references });
      assert.deepEqual(none.warnings, []);
      // `u` has no value under dark either, so its line at :root stays, and `t` reads the right value there
      const through = document(undefined, {}, { t: color(0.2) });
      (through.modifiers as any).theme.contexts.light = [{ u: color(0.2), t: { $type: 'color', $value: '{u}' } }];
      assert.deepEqual((await run('@toghen contexts ds;', through, { references })).warnings, []);
    }
  });
});

describe("a context named 'default'", () => {
  it('is read by its name where another context is the default', async () => {
    const d = doc(DENSITY);
    (d.modifiers as any).density = {
      default: 'high',
      contexts: { high: [], default: [{ gap: { $value: px(4) } }] },
      ...DENSITY,
    };
    const out = await run('@toghen contexts ds.gap; a { margin: t(ds.gap, density=default); padding: t(ds.gap); }', d);
    assert.equal(
      out.css,
      ":root { --gap: 8px; } [data-density='high'] { --gap: 8px; } [data-density='default'] { --gap: 4px; } a { margin: 4px; padding: var(--gap, 8px); }",
    );
    // the only modifier: the mode has the context's name alone
    delete (d.modifiers as any).theme;
    (d.resolutionOrder as any).splice(1, 1);
    const alone = await run('@toghen contexts ds.gap; a { margin: t(ds.gap, default); padding: t(ds.gap); }', d);
    assert.equal(alone.css, out.css);
  });
});

describe('@toghen contexts — the order of the modifiers', () => {
  // Declared density first, applied theme first: the cascade follows the order modifiers win in; a list, the declared order.
  const declaredOtherwise = (): ResolverDocument => {
    const d = doc(DENSITY);
    return { ...d, modifiers: { density: d.modifiers!.density, theme: d.modifiers!.theme } };
  };

  it('writes the layers and the blocks in the order modifiers win in, and the mixins and the spellings in the declared order', async () => {
    const out = await run('@layer tokens { @toghen contexts ds; } @toghen mixins ds; @toghen spellings ds;', declaredOtherwise());
    const at = (s: string) => out.css.indexOf(s);
    assert.match(out.css, /@layer tokens \{ @layer defaults, theme, density;/);
    assert.ok(at('@layer defaults {') < at('@layer theme {') && at('@layer theme {') < at('@layer density {'));
    assert.ok(at('--when-density-cosy') < at('--when-density-compact'));
    assert.ok(at('--when-density-compact') < at('--when-theme-dark') && at('--when-theme-dark') < at('--when-theme-contrast'));
    assert.ok(at(':--density-compact') < at(':--theme-contrast'));
    assert.match(
      out.css,
      /@custom-selector :--density-cosy \[data-density='cosy'\]; @custom-selector :--density-compact \[data-density='compact'\]; @custom-selector :--theme-contrast \.high-contrast; @custom-media --theme-dark \(prefers-color-scheme: dark\);/,
    );
    assert.doesNotMatch(out.css, /object Object|toghen\(/);
  });
});

describe('a token with no value by default, whose type only a context tells', () => {
  const attribute = (name: string) => ({ 'com.toghen': { css: { selector: `[data-${name}='{context}']` } } });
  /** Compact alone gives what refers to `f`, and dark gives `f` again. */
  const document = (compact: object, dark: unknown) =>
    ({
      version: '2025-11-01',
      name: 'ds',
      sets: { base: { sources: [{ f: { $type: 'fontFamily', $value: 'Foo Bar' } }] } },
      modifiers: {
        theme: { default: 'light', contexts: { light: [], dark: [{ f: { $value: dark } }] }, $extensions: attribute('theme') },
        density: { default: 'cosy', contexts: { cosy: [], compact: [compact] }, $extensions: attribute('density') },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }, { $ref: '#/modifiers/density' }],
    }) as unknown as ResolverDocument;
  const family = { t: { $type: 'fontFamily', $value: '{f}' } };

  it('is not said to be given back where a font family whose name needs quotes is right', async () => {
    // `run` builds under 'throw', which this stopped
    const out = await run('@toghen contexts ds;', document(family, 'Foo Bar'), { references: 'resolve' });
    assert.match(out.css, /\[data-density='compact'\] \{ --t: "Foo Bar" \}/);
    assert.deepEqual(out.warnings, []);
    // and is where it is wrong
    await assert.rejects(
      run('@toghen contexts ds;', document(family, 'Baz Qux'), { references: 'resolve' }),
      /--t changes under 'density', and 'theme' gives it back as by default/,
    );
  });

  it("is warned of where a text style is wrong, under references: 'resolve' and typography: 'font'", async () => {
    const style = {
      body: { $type: 'typography', $value: { fontFamily: '{f}', fontSize: px(16), fontWeight: 400, lineHeight: 1.5 } },
    };
    const options = { references: 'resolve', typography: 'font', onUnresolved: 'warn' } as const;
    const out = await run('@toghen contexts ds;', document(style, 'Baz Qux'), options);
    assert.match(out.css, /\[data-density='compact'\] \{ --body: 400 16px\/1.5 "Foo Bar" \}/);
    assert.deepEqual(out.warnings, [
      "[@toghen/postcss] --body changes under 'density', and 'theme' gives it back as by default, so the block of 'theme' leaves it out: where both apply, the value of 'density' stays. bind: 'chain' does not chain a text style or a member: give the member a token of its own, or declare the combination yourself.",
    ]);
    assert.deepEqual((await run('@toghen contexts ds;', document(style, 'Foo Bar'), options)).warnings, []);
  });
});

describe("a member that one modifier takes from a composite with no property for it, and a second changes there, under 'var'", () => {
  type Tokens = Record<string, unknown>;
  const attribute = (name: string) => ({ 'com.toghen': { css: { selector: `[data-${name}='{context}']` } } });
  const color = (v: number) => ({ $type: 'color', $value: srgb(v) });
  const border = (width: unknown, ink: unknown) => ({ $type: 'border', $value: { width, style: 'solid', color: ink } });
  const to = (path: string) => ({ $type: 'border', $value: `{${path}}` });
  // `thin` and `thick` are no border properties, so `line.thick` has no property for its colour
  const lines = { line: { thin: border(px(1), srgb(0.2)), thick: border(px(2), srgb(0.4)) }, card: { border: to('line.thin') } };
  const points = { card: { border: to('line.thick') } };
  const document = (compact: Tokens, order = ['theme', 'density'], base: Tokens = lines, dark: Tokens = points) =>
    ({
      version: '2025-11-01',
      name: 'ds',
      sets: { base: { sources: [base] } },
      modifiers: {
        theme: { default: 'light', contexts: { light: [], dark: [dark] }, $extensions: attribute('theme') },
        density: { default: 'cosy', contexts: { cosy: [], compact: [compact] }, $extensions: attribute('density') },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, ...order.map((name) => ({ $ref: `#/modifiers/${name}` }))],
    }) as unknown as ResolverDocument;
  const said = (props: string) => {
    const [it, holds, stays] = props.endsWith('change') ? ['them', 'values', 'they stay'] : ['it', 'value', 'it stays'];
    return `[@toghen/postcss] ${props} under 'theme', which takes ${it} from a composite that has no property for ${it}, and 'density' changes that composite: the block of 'theme' holds the ${holds} without 'density', and ${stays} where both apply. Write that composite out member by member, with a token for each value that changes, or declare the combination yourself.`;
  };
  /** The warnings, and what dark and compact give together: the blocks are in the order they win in. */
  const both = async (d: ResolverDocument) => {
    const { css, warnings } = await run('@toghen contexts ds;', d, { references: 'var' });
    const world = worldScope(flatten(css), [':root', "[data-theme='dark']", "[data-density='compact']"]);
    return { warnings, shown: (prop: string) => evaluate(world[prop], world).trim() };
  };
  const orders = [
    ['theme', 'density'],
    ['density', 'theme'],
  ];

  it('is warned of, never an error, and the way out it names is right', async () => {
    for (const order of orders) {
      const wrong = await both(document({ line: { thick: border(px(2), srgb(1)) } }, order));
      assert.equal(wrong.shown('--card-border-color'), '#666666');
      assert.deepEqual(wrong.warnings, [said('--card-border-color changes')]);
      const two = await both(document({ line: { thick: border(px(3), srgb(1)) } }, order));
      assert.deepEqual(two.warnings, [said('--card-border-width and --card-border-color change')]);

      const written = { ...lines, ink: color(0.4), line: { ...lines.line, thick: border(px(2), '{ink}') } };
      const right = await both(document({ ink: color(1) }, order, written));
      assert.equal(right.shown('--card-border-color'), '#ffffff');
      assert.deepEqual(right.warnings, []);
    }
  });

  it('is warned of where the first takes it from the composite by leaving the token as the base gives it', async () => {
    // light gives a border of its own, so dark is what points at `line.thick`
    const base = { ...lines, card: { border: to('line.thick') } };
    for (const order of orders) {
      const d = document({ line: { thick: border(px(2), srgb(1)) } }, order, base, {});
      (d.modifiers as any).theme.contexts.light = [{ card: { border: border(px(1), srgb(0.2)) } }];
      const wrong = await both(d);
      assert.equal(wrong.shown('--card-border-color'), '#666666');
      assert.deepEqual(wrong.warnings, [said('--card-border-color changes')]);
    }
  });

  it('is warned of where the first points a token on the way there, which has no property for it either', async () => {
    // `card.frame` is right in its own block, `var(--line-thick)`, so nothing else names the fault of `x.border`
    const base = { ...lines, card: { frame: to('line.thin') }, x: { border: to('card.frame') } };
    const dark = { card: { frame: to('line.thick') } };
    for (const order of orders) {
      const wrong = await both(document({ line: { thick: border(px(2), srgb(1)) } }, order, base, dark));
      assert.equal(wrong.shown('--card-frame'), '2px solid #ffffff');
      assert.equal(wrong.shown('--x-border-color'), '#666666');
      assert.deepEqual(wrong.warnings, [said('--x-border-color changes')]);

      const written = { ...base, ink: color(0.4), line: { ...lines.line, thick: border(px(2), '{ink}') } };
      const right = await both(document({ ink: color(1) }, order, written, dark));
      assert.equal(right.shown('--x-border-color'), '#ffffff');
      assert.deepEqual(right.warnings, []);
    }
  });

  it('is warned of where the block of the second writes the member too, and the one of the first comes last', async () => {
    const compact = { line: { thin: border(px(1), srgb(0)), thick: border(px(2), srgb(1)) } };
    const d = document(compact, ['density', 'theme']);
    // light, the default, has no block, so its line does not take the one of compact away
    (d.modifiers as any).theme.$extensions = { 'com.toghen': { css: { contexts: { dark: { selector: "[data-theme='dark']" } } } } };
    assert.deepEqual((await both(d)).warnings, [said('--card-border-color changes')]);
  });

  it('is warned of where the text has a calc(), which follows what it refers to and not the composite', async () => {
    const w = { $type: 'dimension', $value: px(2) };
    const base = { ...lines, w, line: { ...lines.line, thick: border('calc({w} * 2)', srgb(0.4)) } };
    for (const order of orders) {
      assert.deepEqual((await both(document({ line: { thick: border(px(9), srgb(0.4)) } }, order, base))).warnings, [
        said('--card-border-width changes'),
      ]);
      assert.deepEqual((await both(document({ w: { $value: px(3) } }, order, base))).warnings, []);
    }
  });

  it('says nothing where the value is right', async () => {
    for (const order of orders) {
      // the composite is changed to the values it has
      assert.deepEqual((await both(document({ line: { thick: border(px(2), srgb(0.4)) } }, order))).warnings, []);
      // the composite is `border`, which has a property for each member
      const named = { bold: { border: border(px(2), srgb(0.4)) }, ...lines };
      const compact = { bold: { border: border(px(2), srgb(1)) } };
      const out = await both(document(compact, order, named, { card: { border: to('bold.border') } }));
      assert.equal(out.shown('--card-border-color'), '#ffffff');
      assert.deepEqual(out.warnings, []);
    }
  });
});

describe("a member taken from a composite with no property for it, where the text of the defaults or of another block stays, under 'var'", () => {
  type Tokens = Record<string, unknown>;
  const spelled = (name: string, context: string) => ({
    'com.toghen': { css: { contexts: { [context]: { selector: `[data-${name}='${context}']` } } } },
  });
  const dimension = ($value: unknown) => ({ $type: 'dimension', $value });
  const border = (width: unknown, ink: unknown = srgb(0.2)) => ({ $type: 'border', $value: { width, style: 'solid', color: ink } });
  const to = (path: string) => ({ $type: 'border', $value: `{${path}}` });
  const document = (base: Tokens, dark: Tokens, compact: Tokens = {}, order = ['theme', 'density']) =>
    ({
      version: '2025-11-01',
      name: 'ds',
      sets: { base: { sources: [base] } },
      modifiers: {
        theme: { default: 'light', contexts: { light: [], dark: [dark] }, $extensions: spelled('theme', 'dark') },
        density: { default: 'cosy', contexts: { cosy: [], compact: [compact] }, $extensions: spelled('density', 'compact') },
      },
      resolutionOrder: [{ $ref: '#/sets/base' }, ...order.map((name) => ({ $ref: `#/modifiers/${name}` }))],
    }) as unknown as ResolverDocument;
  const THEME = "[data-theme='dark']";
  const DENSE = "[data-density='compact']";
  const build = async (d: ResolverDocument, options: Partial<ToghenPluginOptions> = {}, css = '@toghen contexts ds;') => {
    const out = await run(css, d, { references: 'var', ...options });
    // `initial` is no value: a var() of it takes its fallback
    const shown = (prop: string, ...on: string[]) => {
      const world = worldScope(flatten(out.css), [':root', ...on]);
      return evaluate(world[prop], Object.fromEntries(Object.entries(world).filter(([, v]) => v.trim() !== 'initial'))).trim();
    };
    return { ...out, shown };
  };
  const orders = [
    ['theme', 'density'],
    ['density', 'theme'],
  ];
  const OUT = 'Write out, member by member, its token and each composite behind it, with a token for each value';
  const CHAINED = `${OUT}, and use bind: 'chain', or declare the combination yourself.`;

  // `thin` is no border property, so `card.border` holds the width of `line.thin` itself
  const lines = { w: dimension(px(2)), line: { thin: border('{w}'), thick: border(px(5)) }, card: { border: to('line.thin') } };
  const halved = { w: dimension(px(1)), line: { thin: border('calc({w} * 2)') } };

  it("is written in the context's block, though its value is the one by default", async () => {
    for (const bind of [undefined, 'chain'] as const) {
      const out = await build(document(lines, halved), { bind });
      assert.equal(out.shown('--card-border-width', THEME), 'calc(1px * 2)');
      assert.match(out.css, / --card-border-width: calc\(var\(--w\) \* 2\) \}$/);
      assert.deepEqual(out.warnings, []);
    }
  });

  it('is written by @toghen declare, with and without from', async () => {
    const { css } = await build(
      document(lines, halved),
      {},
      '.dark { @toghen declare ds.card, theme=dark; } .dark .light { @toghen declare ds.card, theme=light from theme=dark; }',
    );
    assert.equal(css, '.dark { --card-border-width: calc(var(--w) * 2); } .dark .light { --card-border-width: var(--w); }');
  });

  it('is left out where the text of the defaults gives the right value', async () => {
    const larger = { ...lines, line: { thin: border('max({w}, 2px)') } };
    for (const [base, dark] of [
      // the text differs and the token it names changes, and the value it gives is the same
      [larger, { w: dimension(px(1)), line: { thin: border('calc({w} * 2)') } }],
      // the token it names does not change
      [lines, { line: { thin: border(px(2)) } }],
    ] as const) {
      const out = await build(document(base, dark));
      assert.doesNotMatch(out.css.split(THEME)[1] ?? '', /--card-border-width/);
      assert.deepEqual(out.warnings, []);
    }
    const out = await build(document(lines, halved), { references: 'resolve' });
    assert.doesNotMatch(out.css.split(THEME)[1], /--card-border-width/);
  });

  // the text a token takes when its composites are written out as the message says
  const apart = (name: string, width: unknown, ink: unknown) => ({
    [name]: { w: dimension(width), c: { $type: 'color', $value: ink } },
  });
  const own = (name: string) => border(`{own.${name}.w}`, `{own.${name}.c}`);

  it('is left as it was, and warned of, where the line would undo another modifier, and the way out is right', async () => {
    const compact = { card: { border: to('line.thick') } };
    const d = () => document(lines, halved, compact, ['density', 'theme']);
    const message = `[@toghen/postcss] --card-border-width is wrong in context 'dark' of 'theme'. It comes from a composite that has no property for it, has the value by default there, and is written with a token that changes there. No line repairs it: where 'density' applies too, it would take a right value away. ${OUT}, and use bind: 'chain', or declare it yourself.`;
    for (const bind of [undefined, 'chain'] as const) {
      const out = await build(d(), { bind });
      assert.equal(out.shown('--card-border-width', THEME, DENSE), '5px');
      assert.equal(out.shown('--card-border-width', THEME), '1px');
      assert.deepEqual(out.warnings, [message]);
    }
    // where compact comes last its line stands, and the one of dark is written
    const later = await build(document(lines, halved, compact));
    assert.equal(later.shown('--card-border-width', THEME, DENSE), '5px');
    assert.equal(later.shown('--card-border-width', THEME), 'calc(1px * 2)');
    assert.deepEqual(later.warnings, []);

    const written = {
      w: dimension(px(2)),
      own: { ...apart('thin', '{w}', srgb(0.2)), ...apart('thick', px(5), srgb(0.2)), ...apart('card', '{own.thin.w}', '{own.thin.c}') },
      line: { thin: own('thin'), thick: own('thick') },
      card: { border: own('card') },
    };
    const right = await build(
      document(
        written,
        { w: dimension(px(1)), own: { thin: { w: dimension('calc({w} * 2)') } } },
        { own: apart('card', '{own.thick.w}', '{own.thick.c}') },
        ['density', 'theme'],
      ),
      { bind: 'chain' },
    );
    assert.equal(right.shown('--card-border-width', THEME), 'calc(1px * 2)');
    assert.equal(right.shown('--card-border-width', DENSE), '5px');
    assert.equal(right.shown('--card-border-width', THEME, DENSE), '5px');
    assert.deepEqual(right.warnings, []);
  });

  it('is warned of, and no pair is written, for a modifier written with light-dark()', async () => {
    const tint = (v: number) => ({ $type: 'color', $value: srgb(v) });
    const d = document(
      { c: tint(0.2), d: tint(0.4), line: { thin: border(px(1), '{c}') }, card: { border: to('line.thin') } },
      { c: tint(1), d: tint(0.2), line: { thin: border(px(1), '{d}') } },
    );
    (d.modifiers as any).theme.$extensions = { 'com.toghen': { css: { lightDark: { light: 'light', dark: 'dark' } } } };
    const out = await build(d, {}, '@toghen contexts ds.card;');
    assert.match(out.css, /--card-border-color: var\(--c\) \}$/);
    assert.deepEqual(out.warnings, [
      `[@toghen/postcss] --card-border-color is wrong in context 'dark' of 'theme'. It comes from a composite that has no property for it, has the value by default there, and is written with a token that changes there. No line repairs it: light-dark() takes no member. ${OUT}, or declare it yourself.`,
    ]);
  });

  const followed = (prop: string) =>
    `[@toghen/postcss] ${prop} changes under 'density', and comes from a composite that has no property for it. 'theme' changes a composite on the way there, or points to another, and gives it the value by default, so the block of 'theme' leaves it out: where both apply, the value of 'density' stays. ${CHAINED}`;

  it('is warned of where a modifier points a token on the way elsewhere and gives the value by default, and the way out is right', async () => {
    // dark points `card.frame` at `line.thick`, of the same width, and compact changes the width of `line.thin`
    const base = {
      line: { thin: border(px(1)), thick: border(px(1), srgb(0.4)) },
      card: { frame: to('line.thin') },
      x: { border: to('card.frame') },
    };
    const written = {
      own: {
        ...apart('thin', px(1), srgb(0.2)),
        ...apart('thick', px(1), srgb(0.4)),
        ...apart('frame', '{own.thin.w}', '{own.thin.c}'),
        ...apart('x', '{own.frame.w}', '{own.frame.c}'),
      },
      line: { thin: own('thin'), thick: own('thick') },
      card: { frame: own('frame') },
      x: { border: own('x') },
    };
    for (const order of orders) {
      const wrong = await build(document(base, { card: { frame: to('line.thick') } }, { line: { thin: border(px(3)) } }, order));
      assert.equal(wrong.shown('--x-border-width', THEME, DENSE), '3px');
      assert.deepEqual(
        wrong.warnings.filter((w) => w.includes('--x-border')),
        [followed('--x-border-width')],
      );
      const right = await build(
        document(written, { own: apart('frame', '{own.thick.w}', '{own.thick.c}') }, { own: { thin: { w: dimension(px(3)) } } }, order),
        { bind: 'chain' },
      );
      assert.equal(right.shown('--x-border-width', THEME, DENSE), '1px');
      assert.equal(right.shown('--x-border-width', DENSE), '3px');
      assert.deepEqual(right.warnings, []);
    }
  });

  it('is warned of where no modifier points a token, and two change the composite, and the way out is right', async () => {
    const base = { line: { thin: border(px(1)) }, card: { border: to('line.thin') } };
    const written = {
      own: { ...apart('thin', px(1), srgb(0.2)), ...apart('card', '{own.thin.w}', '{own.thin.c}') },
      line: { thin: own('thin') },
      card: { border: own('card') },
    };
    // dark gives the border whole, its width as by default, and comes last
    const wrong = await build(document(base, { line: { thin: border(px(1), srgb(1)) } }, { line: { thin: border(px(3)) } }, orders[1]));
    assert.equal(wrong.shown('--line-thin', THEME, DENSE), '1px solid #ffffff');
    assert.equal(wrong.shown('--card-border-width', THEME, DENSE), '3px');
    assert.deepEqual(wrong.warnings, [followed('--card-border-width')]);
    const right = await build(
      document(written, { own: apart('thin', px(1), srgb(1)) }, { own: { thin: { w: dimension(px(3)) } } }, orders[1]),
      { bind: 'chain' },
    );
    assert.equal(right.shown('--card-border-width', THEME, DENSE), '1px');
    assert.deepEqual(right.warnings, []);
  });

  it('is warned of beside a context with no line of its own, where another context of that modifier has one', async () => {
    const d = document(lines, halved, { line: { thin: border(px(3)) } }, orders[1]);
    const theme = (d.modifiers as any).theme;
    theme.contexts.dim = [{ line: { thin: border('{w}', srgb(1)) } }];
    theme.$extensions['com.toghen'].css.contexts.dim = { selector: "[data-theme='dim']" };
    const out = await build(d);
    assert.equal(out.shown('--card-border-width', THEME, DENSE), 'calc(1px * 2)');
    assert.equal(out.shown('--card-border-width', "[data-theme='dim']", DENSE), '3px');
    assert.deepEqual(out.warnings, [followed('--card-border-width')]);
  });

  it('has the same way out where a line of a later default context takes the new one away', async () => {
    const d = document(lines, halved, { card: { border: to('line.thick') } });
    (d.modifiers as any).density.$extensions = { 'com.toghen': { css: { selector: "[data-density='{context}']" } } };
    const out = await build(d);
    assert.equal(out.shown('--card-border-width', THEME, "[data-density='cosy']"), '1px');
    assert.deepEqual(out.warnings, [
      `[@toghen/postcss] --card-border-width changes under 'theme' and 'density', and the later block wins where both apply, with a value that is not the one of the two together. ${CHAINED}`,
    ]);
    // the chain does not say it, since dark gives the member the value by default
    const chain = await build(d, { bind: 'chain' });
    assert.equal(chain.shown('--card-border-width', THEME, "[data-density='cosy']"), '1px');
    assert.deepEqual(chain.warnings, [
      `[@toghen/postcss] --card-border-width is wrong in context 'dark' of 'theme'. It comes from a composite that has no property for it, has the value by default there, and is written with a token that changes there. No line repairs it: where 'density' writes it too, its later line wins. ${OUT}, and use bind: 'chain', or declare it yourself.`,
    ]);
  });

  it('does not stop a build where the line written for that reason stays beside a second modifier', async () => {
    // dark's line follows `v`, which compact changes, and compact gives `card.border` a width of its own, the one by default
    const base = { ...lines, v: dimension(px(2)) };
    const dark = { w: dimension(px(1)), line: { thin: border('{v}') } };
    const compact = { v: dimension(px(4)), card: { border: border(px(2)) } };
    for (const order of orders) {
      const out = await build(document(base, dark, compact, order), { onUnresolved: 'throw' });
      assert.equal(out.shown('--card-border-width', THEME), '2px');
      assert.equal(out.shown('--card-border-width', THEME, DENSE), '4px');
      assert.deepEqual(
        out.warnings.filter((w) => w.includes('--card-border-width')),
        [
          `[@toghen/postcss] --card-border-width changes under 'theme', and 'density' gives it back as by default, so the block of 'density' leaves it out: where both apply, the value of 'theme' stays. ${CHAINED}`,
        ],
      );
    }
  });

  it('still reports a value given back where another modifier varies the member', async () => {
    const dark = { w: dimension(px(1)), line: { thin: border('{v}') } };
    const d = document({ ...lines, v: dimension(px(2)) }, dark, { v: dimension(px(4)), card: { border: border(px(2)) } });
    (d.modifiers as any).mood = {
      default: 'calm',
      contexts: { calm: [], wild: [{ card: { border: border(px(3)) } }] },
      $extensions: spelled('mood', 'wild'),
    };
    (d.resolutionOrder as any).splice(2, 0, { $ref: '#/modifiers/mood' });
    // what goes through the option is not there without it
    for (const [onUnresolved, writers] of [
      ['warn', ['mood', 'theme']],
      ['ignore', ['theme']],
    ] as const) {
      const { warnings } = await build(d, { onUnresolved });
      const said = warnings.flatMap((w) => /--card-border-width changes under '(\w+)', and 'density' gives it back/.exec(w)?.[1] ?? []);
      assert.deepEqual(said, writers);
    }
  });

  // dark gives `line.thin` again as it is by default, and comes last: no border varies under it
  const tint = (v: number) => ({ $type: 'color', $value: srgb(v) });
  const lit = (compact: Tokens, dark: Tokens = {}) => {
    const thin = { line: { thin: border(px(1), '{c}') } };
    const d = document(
      { bg: tint(1), c: tint(0.2), e: tint(0.2), ...thin, card: { border: to('line.thin') } },
      { bg: tint(0), ...thin, ...dark },
      compact,
      orders[1],
    );
    (d.modifiers as any).theme.$extensions = { 'com.toghen': { css: { lightDark: { light: 'light', dark: 'dark' } } } };
    return d;
  };
  const SPELLED = `${OUT}, spell the modifiers with a selector or an at-rule, and use bind: 'chain'`;

  it('is left as it was where the line would undo a modifier written with light-dark()', async () => {
    // with dark, the colour is `{c}`, which the text of the defaults follows, and compact's line would hold another
    for (const [compact, dark] of [
      [{ c: tint(0.4), line: { thin: border(px(1), '{e}') } }, {}],
      // dark changes `c` too, and still has no line of its own for the member
      [{ c: tint(0.4), line: { thin: border(px(1), srgb(0.2)) } }, { c: tint(0.4) }],
    ]) {
      const out = await build(lit(compact, dark), { onUnresolved: 'warn' });
      assert.doesNotMatch(out.css.split(DENSE)[1], /--card-border-color/);
      assert.ok(
        out.warnings.includes(
          `[@toghen/postcss] --card-border-color is wrong in context 'compact' of 'density'. It comes from a composite that has no property for it, has the value by default there, and is written with a token that changes there. No line repairs it: where 'theme' applies too, it would take a right value away. ${SPELLED}, or declare it yourself.`,
        ),
      );
    }
  });

  it('does not advise the chain alone beside a modifier written with light-dark(), which refuses it', async () => {
    const out = await build(lit({ line: { thin: border(px(1), srgb(0.4)) } }), { onUnresolved: 'warn' });
    assert.deepEqual(
      out.warnings.filter((w) => w.includes('--card-border-color')),
      [followed('--card-border-color').replace(CHAINED, `${SPELLED}, or declare the combination yourself.`)],
    );
  });

  it('is right without the chain where light-dark() takes no member, once written out', async () => {
    const written = {
      c: tint(0.2),
      d: tint(0.4),
      own: { ...apart('thin', px(1), '{c}'), ...apart('card', '{own.thin.w}', '{own.thin.c}') },
      line: { thin: own('thin') },
      card: { border: own('card') },
    };
    const d = document(written, { c: tint(1), d: tint(0.2), own: { thin: { c: tint(0) } } });
    (d.modifiers as any).theme.contexts.dark[0].own.thin.c.$value = '{d}';
    (d.modifiers as any).theme.$extensions = { 'com.toghen': { css: { lightDark: { light: 'light', dark: 'dark' } } } };
    const { css, warnings } = await build(d);
    assert.match(css, /--own-thin-c: light-dark\(var\(--c\), var\(--d\)\)/);
    assert.match(css, /--own-card-c: var\(--own-thin-c\)/);
    assert.match(css, /--card-border-color: var\(--own-card-c\)/);
    assert.deepEqual(warnings, []);
  });

  it('is not said of a property that another message names, for another modifier too', async () => {
    const base = { line: { thin: border(px(1)), thick: border(px(1)) }, card: { border: to('line.thin') } };
    const d = document(base, { line: { thin: border(px(1), srgb(1)) } }, { line: { thin: border(px(3)) } }, orders[1]);
    (d.modifiers as any).mood = {
      default: 'calm',
      contexts: { calm: [], wild: [{ card: { border: to('line.thick') } }] },
      $extensions: spelled('mood', 'wild'),
    };
    (d.resolutionOrder as any).push({ $ref: '#/modifiers/mood' });
    const named = (await build(d, { onUnresolved: 'warn' })).warnings.filter((w) => w.includes('--card-border-width'));
    assert.equal(named.length, 1);
    assert.match(named[0], /'mood' gives (it|them) back as by default/);
  });

  it('names a property once, and says nothing where the value is right', async () => {
    const base = { line: { thin: border(px(1)), thick: border(px(1)) }, card: { border: to('line.thin') } };
    // dark gives `card.border` itself: the message of a token given back names the width already
    const d = document(base, { card: { border: to('line.thick') } }, { line: { thin: border(px(3)) } });
    const out = await build(d, { onUnresolved: 'warn' });
    assert.equal(out.warnings.filter((w) => w.includes('--card-border-width')).length, 1);
    assert.match(out.warnings.find((w) => w.includes('--card-border-width'))!, /gives (it|them) back as by default/);
    // both give the same width
    const same = border(px(3));
    assert.deepEqual((await build(document(base, { line: { thin: same } }, { line: { thin: same } }))).warnings, []);
  });
});
