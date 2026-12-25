import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import postcss from 'postcss';
import { Resolver, cssPropertyName, type ResolverDocument } from '@toghen/lib';
import toghenPlugin, { type ToghenPluginOptions } from '../src/index.js';

// `bind: 'chain'`: see reference.md, "`bind` (option)". Every document here is synthetic and spells its values in the
// W3C structured shapes.
const srgb = (r: number, g: number, b: number) => ({ colorSpace: 'srgb', components: [r / 255, g / 255, b / 255] });
const px = (value: number) => ({ value, unit: 'px' });
const color = (value: unknown) => ({ $type: 'color', $value: value });

type Contexts = Record<string, object | null>;
const attribute = (name: string) => ({ 'com.toghen': { css: { selector: `[data-${name}='{context}']` } } });

/** A modifier: its default, then each context with the tokens it overrides (`null` defines nothing). */
function modifier(name: string, def: string, contexts: Contexts, extensions: object = attribute(name)) {
  return {
    default: def,
    contexts: Object.fromEntries(Object.entries(contexts).map(([context, tokens]) => [context, tokens ? [tokens] : []])),
    $extensions: extensions,
  };
}

function world(sources: object, modifiers: Record<string, ReturnType<typeof modifier>>): ResolverDocument {
  return {
    version: '2025-11-01',
    name: 'ds',
    sets: { base: { sources: [sources] } },
    modifiers,
    resolutionOrder: [{ $ref: '#/sets/base' }, ...Object.keys(modifiers).map((m) => ({ $ref: `#/modifiers/${m}` }))],
  } as ResolverDocument;
}

/** The declarations of the block under a selector. */
const block = (css: string, selector: string) => css.split(`${selector} { `)[1].split(' }')[0].split('; ');

const flat = (css: string) => css.replace(/\s+/g, ' ').trim();

async function run(
  css: string,
  document: ResolverDocument,
  options: Partial<ToghenPluginOptions> = {},
  tweak: (system: ReturnType<Resolver['resolveContextsToDesignSystem']>) => void = () => {},
) {
  const system = new Resolver(document).resolveContextsToDesignSystem();
  tweak(system);
  const result = await postcss([toghenPlugin({ system, onUnresolved: 'warn', ...options })]).process(css, { from: undefined });
  return { css: flat(result.css), raw: result.css, warnings: result.warnings().map((w) => w.text) };
}

const CHAIN = { references: 'var', bind: 'chain' } as const;

// `alert` is a fixed red in the dark scheme and otherwise follows `base`, which contrast changes; `copy` is a pure alias.
const twoAxes = (copy = false) =>
  world(
    { tone: { base: color(srgb(17, 17, 17)), alert: color('{tone.base}'), ...(copy ? { copy: color('{tone.alert}') } : {}) } },
    {
      scheme: modifier('scheme', 'light', { light: null, dark: { tone: { alert: { $value: srgb(170, 0, 0) } } } }),
      contrast: modifier('contrast', 'normal', { normal: null, high: { tone: { base: { $value: srgb(34, 34, 34) } } } }),
    },
  );

// The conditional reference of the reference's worked example: `t` is `{y}` under scheme=dark and a literal otherwise;
// `y` varies on contrast. Top-level tokens, so the properties are `--y` and `--t`.
const conditional = (under: 'dark' | 'light' = 'dark') =>
  world(
    { y: color(srgb(17, 17, 17)), t: color(srgb(170, 170, 170)) },
    {
      scheme: modifier(
        'scheme',
        'light',
        under === 'dark'
          ? { light: null, dark: { t: { $value: '{y}' } } }
          : { light: { t: { $value: '{y}' } }, dark: { t: { $value: srgb(0, 170, 0) } } },
      ),
      contrast: modifier('contrast', 'normal', { normal: null, high: { y: { $value: srgb(34, 34, 34) } } }),
    },
  );

// Two literal links and a base; `light` and `neutral` define nothing.
const twoLinks = () =>
  world(
    { button: { bg: color(srgb(230, 230, 230)) } },
    {
      scheme: modifier('scheme', 'light', { light: null, dark: { button: { bg: { $value: srgb(51, 51, 51) } } } }),
      tone: modifier('tone', 'neutral', { neutral: null, primary: { button: { bg: { $value: srgb(26, 102, 230) } } } }),
    },
  );

describe("bind: 'chain' — what is written", () => {
  it('writes a link per link, a head that composes them, and a base that is a reference as the last fallback (layered)', async () => {
    const out = await run('@layer tokens { @toghen contexts ds; }', twoAxes(), CHAIN);
    const head = 'var(--tone-alert--scheme, var(--tone-base))';
    assert.equal(
      out.css,
      [
        '@layer tokens { @layer defaults, scheme, contrast;',
        `@layer defaults { :root { --tone-base: #111111; --tone-alert: ${head} } }`,
        '@layer scheme {',
        // `light` defines nothing, so it resets the link: a light island inside a dark panel must not inherit its red.
        `[data-scheme='light'] { --tone-alert--scheme: initial; --tone-alert: ${head} }`,
        `[data-scheme='dark'] { --tone-alert--scheme: #aa0000; --tone-alert: ${head} } }`,
        // `contrast` is a modifier the token depends on only through its base: it has no link, so it writes the head alone.
        '@layer contrast {',
        `[data-contrast='normal'] { --tone-base: #111111; --tone-alert: ${head} }`,
        `[data-contrast='high'] { --tone-base: #222222; --tone-alert: ${head} } } }`,
      ].join(' '),
    );
    assert.deepEqual(out.warnings, []);
  });

  it('writes a token with two links and a base, sparse contexts resetting their link, in the order the resolver makes them win', async () => {
    const out = await run('@toghen contexts ds;', twoLinks(), CHAIN);
    const head = 'var(--button-bg--tone, var(--button-bg--scheme, #e6e6e6))';
    assert.equal(
      out.css,
      [
        `:root { --button-bg: ${head} }`,
        `[data-scheme='light'] { --button-bg--scheme: initial; --button-bg: ${head} }`,
        `[data-scheme='dark'] { --button-bg--scheme: #333333; --button-bg: ${head} }`,
        `[data-tone='neutral'] { --button-bg--tone: initial; --button-bg: ${head} }`,
        `[data-tone='primary'] { --button-bg--tone: #1a66e6; --button-bg: ${head} }`,
      ].join(' '),
    );
  });

  it('writes a link in the defaults when its modifier has a default context that defines it', async () => {
    const d = world(
      { button: { bg: color(srgb(230, 230, 230)) } },
      {
        scheme: modifier('scheme', 'dark', { light: null, dark: { button: { bg: { $value: srgb(51, 51, 51) } } } }),
        tone: modifier('tone', 'neutral', { neutral: null, primary: { button: { bg: { $value: srgb(26, 102, 230) } } } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.match(
      out.css,
      /^:root \{ --button-bg--scheme: #333333; --button-bg: var\(--button-bg--tone, var\(--button-bg--scheme, #e6e6e6\)\) \}/,
    );
  });

  it('writes a pure alias of a chained token as the alias it is, in the blocks of every modifier it depends on through', async () => {
    const out = await run('@toghen contexts ds;', twoAxes(true), CHAIN);
    // `copy` has no link, and depends on scheme and contrast through `alert`.
    assert.match(
      out.css,
      /\[data-scheme='dark'\] \{ --tone-alert--scheme: #aa0000; --tone-alert: var\(--tone-alert--scheme, var\(--tone-base\)\); --tone-copy: var\(--tone-alert\) \}/,
    );
    assert.match(
      out.css,
      /\[data-contrast='high'\] \{ --tone-base: #222222; --tone-alert: var\(--tone-alert--scheme, var\(--tone-base\)\); --tone-copy: var\(--tone-alert\) \}/,
    );
    assert.doesNotMatch(out.css, /--tone-copy--/);
  });

  it("puts a token a modifier is behind a default in that modifier's blocks, which comparing values at the defaults misses", async () => {
    // scheme defaults to `dark`, which fixes `alert`: with the defaults hiding it, contrast changes neither
    // `alert` nor `copy` as resolved values, and both still depend on it.
    const d = world(
      { tone: { base: color(srgb(17, 17, 17)), alert: color('{tone.base}'), copy: color('{tone.alert}') } },
      {
        scheme: modifier('scheme', 'dark', { dark: { tone: { alert: { $value: srgb(170, 0, 0) } } }, light: null }),
        contrast: modifier('contrast', 'normal', { normal: null, high: { tone: { base: { $value: srgb(34, 34, 34) } } } }),
      },
    );
    const without = await run('@toghen contexts ds;', d, { references: 'var' });
    assert.match(without.css, /\[data-contrast='high'\] \{ --tone-base: #222222 \}/);
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.match(out.css, /\[data-contrast='high'\] \{ --tone-base: #222222; --tone-alert: [^}]*--tone-copy: var\(--tone-alert\) \}/);
  });

  it("writes a conditional link in the flag form: the reference's worked output, whitespace aside", async () => {
    const out = await run('@toghen contexts ds;', conditional(), CHAIN);
    const guarded = '--t--scheme--dark: var(--scheme--dark) var(--y); --t--scheme: var(--t--scheme--dark); --t: var(--t--scheme, #aaaaaa)';
    assert.equal(
      out.css,
      [
        `:root { --y: #111111; ${guarded} }`,
        `[data-scheme='light'] { --scheme--light: ; --scheme--dark: initial; ${guarded} }`,
        `[data-scheme='dark'] { --scheme--light: initial; --scheme--dark: ; ${guarded} }`,
        `[data-contrast='normal'] { --y: #111111; ${guarded} }`,
        `[data-contrast='high'] { --y: #222222; ${guarded} }`,
      ].join(' '),
    );
    assert.deepEqual(out.warnings, []);
  });

  it('writes an empty flag as a declaration that survives serialisation and parses back empty', async () => {
    const out = await run('@toghen contexts ds;', conditional(), CHAIN);
    assert.match(out.raw, /--scheme--dark:\s*;/);
    const empty: string[] = [];
    postcss.parse(out.raw).walkDecls(/^--scheme--/, (decl) => {
      if (decl.value.trim() === '') empty.push(decl.prop);
    });
    // `dark` is on in its own block and `light` in its: one empty flag per block of the modifier.
    assert.deepEqual(empty, ['--scheme--light', '--scheme--dark']);
  });

  it("turns on the default context's flag in the defaults when its step is defined, which no element otherwise says", async () => {
    const out = await run('@toghen contexts ds;', conditional('light'), CHAIN);
    // The reference refers to y under the default context, `light`; with nothing setting scheme, that is the context.
    assert.match(
      out.css,
      /^:root \{ --scheme--light: ; --y: #111111; --t--scheme--light: var\(--scheme--light\) var\(--y\); --t--scheme--dark: var\(--scheme--dark\) #00aa00;/,
    );
    // and a dark subtree turns it off again
    assert.match(out.css, /\[data-scheme='dark'\] \{ --scheme--light: initial; --scheme--dark: ; /);
  });

  it('writes a link plain when its values are literals or follow only a token of its own modifier', async () => {
    const d = world(
      { s: color(srgb(17, 17, 17)), t: color(srgb(170, 170, 170)) },
      {
        scheme: modifier('scheme', 'light', { light: null, dark: { s: { $value: srgb(0, 0, 0) }, t: { $value: '{s}' } } }),
        tone: modifier('tone', 'neutral', { neutral: null, primary: { t: { $value: srgb(0, 0, 170) } } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.match(
      out.css,
      /\[data-scheme='dark'\] \{ --s: #000000; --t--scheme: var\(--s\); --t: var\(--t--tone, var\(--t--scheme, #aaaaaa\)\) \}/,
    );
    assert.doesNotMatch(out.css, /--scheme--dark/);
  });

  it('names a link by the head and the modifier, escaping what an identifier cannot hold', async () => {
    const d = world(
      { tone: { a: color(srgb(170, 170, 170)) } },
      {
        'c:d': modifier('c:d', 'light', { light: null, dark: { tone: { a: { $value: srgb(0, 0, 0) } } } }, attribute('cd')),
        'a.b': modifier('a.b', 'x', { x: null, y: { tone: { a: { $value: srgb(0, 0, 170) } } } }, attribute('ab')),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.match(
      out.css,
      /\[data-cd='dark'\] \{ --tone-a--c\\:d: #000000; --tone-a: var\(--tone-a--a\\\.b, var\(--tone-a--c\\:d, #aaaaaa\)\) \}/,
    );
    assert.match(out.css, /\[data-ab='y'\] \{ --tone-a--a\\\.b: #0000aa;/);
  });
});

describe("bind: 'chain' — values", () => {
  it('spells a step through its type: structured colour, dimension, fontFamily array, and a hex string normalised', async () => {
    const d = world(
      {
        ink: color(srgb(17, 17, 17)),
        size: { gap: { $type: 'dimension', $value: px(8) } },
        face: { $type: 'fontFamily', $value: ['Inter', 'sans-serif'] },
        // a document may spell a colour as a string: it is normalised before it is spelled
        tint: color('#abc'),
      },
      {
        scheme: modifier('scheme', 'light', {
          light: null,
          dark: { size: { gap: { $value: px(12) } }, face: { $value: ['Mono', 'monospace'] }, tint: { $value: '#ABCDEF' } },
        }),
        tone: modifier('tone', 'neutral', {
          neutral: null,
          primary: { size: { gap: { $value: px(16) } }, face: { $value: ['Serif', 'serif'] }, tint: { $value: srgb(0, 0, 170) } },
        }),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.match(
      out.css,
      /\[data-scheme='dark'\] \{[^}]*--size-gap--scheme: 12px; --size-gap: var\(--size-gap--tone, var\(--size-gap--scheme, 8px\)\)/,
    );
    assert.match(out.css, /--face--scheme: Mono, monospace; --face: var\(--face--tone, var\(--face--scheme, Inter, sans-serif\)\)/);
    assert.match(out.css, /--face--tone: Serif, serif;/);
    assert.match(out.css, /--tint--scheme: #abcdef; --tint: var\(--tint--tone, var\(--tint--scheme, #aabbcc\)\)/);
    assert.doesNotMatch(out.css, /object Object|toghen\(/);
  });

  it('spells the steps the core gives in the stored shape: hex and dimension strings, typed by their group', async () => {
    const d = world(
      { ui: { $type: 'color', fill: { $value: '#eeeeee' } }, gap: { $type: 'dimension', md: { $value: '8px' } } },
      {
        scheme: modifier('scheme', 'light', {
          light: null,
          dark: { ui: { fill: { $value: '#222222' } }, gap: { md: { $value: '0.75rem' } } },
        }),
        tone: modifier('tone', 'neutral', {
          neutral: null,
          primary: { ui: { fill: { $value: '#0000AA' } }, gap: { md: { $value: '12px' } } },
        }),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.match(
      out.css,
      /\[data-scheme='dark'\] \{[^}]*--ui-fill--scheme: #222222; --ui-fill: var\(--ui-fill--tone, var\(--ui-fill--scheme, #eeeeee\)\)/,
    );
    assert.match(out.css, /--ui-fill--tone: #0000aa;/);
    assert.match(out.css, /--gap-md--scheme: 0\.75rem; --gap-md: var\(--gap-md--tone, var\(--gap-md--scheme, 8px\)\)/);
    assert.match(out.css, /--gap-md--tone: 12px;/);
    assert.doesNotMatch(out.css, /object Object|toghen\(/);
  });

  it('writes a composite link whole, a reference inside a member as a var() in place', async () => {
    const shadow = (color: unknown, blur: number) => ({ color, offsetX: px(0), offsetY: px(4), blur: px(blur) });
    const d = world(
      { shade: color(srgb(0, 0, 0)), card: { $type: 'shadow', $value: shadow(srgb(0, 0, 0), 4) } },
      {
        scheme: modifier('scheme', 'light', { light: null, dark: { card: { $value: shadow('{shade}', 12) } } }),
        tone: modifier('tone', 'neutral', { neutral: null, primary: { card: { $value: shadow(srgb(0, 0, 170), 8) } } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.match(out.css, /--card--scheme: 0px 4px 12px var\(--shade\);/);
    assert.match(out.css, /--card--tone: 0px 4px 8px #0000aa;/);
    assert.match(out.css, /--card: var\(--card--tone, var\(--card--scheme, 0px 4px 4px #000000\)\)/);
  });

  it("writes a reference as the target's value under references: resolve, where the target depends on nothing", async () => {
    const d = world(
      { ink: color(srgb(17, 17, 17)), t: color(srgb(170, 170, 170)) },
      {
        scheme: modifier('scheme', 'light', { light: null, dark: { t: { $value: '{ink}' } } }),
        tone: modifier('tone', 'neutral', { neutral: null, primary: { t: { $value: srgb(0, 0, 170) } } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, { references: 'resolve', bind: 'chain' });
    assert.match(out.css, /\[data-scheme='dark'\] \{ --t--scheme: #111111; --t: var\(--t--tone, var\(--t--scheme, #aaaaaa\)\) \}/);
    assert.deepEqual(out.warnings, []);
  });

  it('refuses a value with no CSS spelling as it does elsewhere, through onUnresolved, naming the token', async () => {
    const gradient = (stop: number) => ({
      $type: 'gradient',
      $value: [
        { color: srgb(0, 0, 0), position: 0 },
        { color: srgb(255, 255, 255), position: stop },
      ],
    });
    const d = world(
      { g: gradient(1) },
      {
        scheme: modifier('scheme', 'light', { light: null, dark: { g: gradient(0.5) } }),
        tone: modifier('tone', 'neutral', { neutral: null, primary: { g: gradient(0.2) } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.match(out.warnings[0], /^\[@toghen\/postcss\] Cannot write token "ds\.g"/);
    assert.match(out.css, /@toghen contexts ds/);
  });
});

describe("bind: 'chain' with registerProperties", () => {
  it("registers a token's own head, never a link or a flag", async () => {
    const out = await run('@toghen contexts ds;', twoAxes(), { ...CHAIN, registerProperties: true });
    assert.match(out.css, /@property --tone-alert \{/);
    assert.match(out.css, /@property --tone-base \{/);
    assert.doesNotMatch(out.css, /@property --tone-alert--/);
    const flags = await run('@toghen contexts ds;', conditional(), { ...CHAIN, registerProperties: true });
    assert.doesNotMatch(flags.css, /@property --(?:t--|scheme--)/);
    assert.match(flags.css, /@property --t \{/);
  });

  it('writes no @property, and the flags and links as they are, by default', async () => {
    const out = await run('@toghen contexts ds;', conditional(), CHAIN);
    assert.doesNotMatch(out.css, /@property/);
    assert.match(out.css, /\[data-scheme='light'\] \{ --scheme--light: ; --scheme--dark: initial;/);
  });
});

describe("bind: 'chain' — not chained", () => {
  const shadow = (blur: number) => ({ color: srgb(0, 0, 0), offsetX: px(0), offsetY: px(4), blur: px(blur) });
  const card = (compact: object) =>
    world(
      { card: { $type: 'shadow', $value: shadow(4) } },
      { density: modifier('density', 'regular', { regular: null, compact: { card: { $value: compact } } }) },
    );

  it('writes a composite that one context gives again whole as without the option, and says nothing', async () => {
    const without = await run('@toghen contexts ds;', card(shadow(2)), { references: 'var' });
    const out = await run('@toghen contexts ds;', card(shadow(2)), CHAIN);
    assert.equal(out.raw, without.raw);
    assert.match(out.css, /\[data-density='compact'\] \{ --card: 0px 4px 2px #000000 \}/);
    assert.deepEqual(out.warnings, []);
    // one given in part never reaches the plugin
    await assert.rejects(run('@toghen contexts ds;', card({ blur: px(2) }), CHAIN), /color is required/);
  });

  it('writes a token as without the option under references: resolve when it refers to a token that moves, and warns instead of the two-modifier warning', async () => {
    const without = await run('@toghen contexts ds;', twoAxes(true), { references: 'resolve' });
    assert.match(without.warnings[0], /--tone-alert changes under 'scheme' and 'contrast'/);

    const out = await run('@toghen contexts ds;', twoAxes(true), { references: 'resolve', bind: 'chain' });
    assert.equal(out.raw, without.raw);
    // `alert` follows `base`, which contrast changes, so it gets this warning and not the two-modifier one.
    // `copy` has no link: it is written as today, and its warning is today's.
    assert.deepEqual(out.warnings, [
      `[@toghen/postcss] Cannot chain "ds.tone.alert": it refers to "ds.tone.base", which depends on contrast, and references: 'resolve' writes that value bound early. Use references: 'var'.`,
      without.warnings[1],
    ]);
    assert.match(without.warnings[1], /--tone-copy changes under/);
    assert.match(without.warnings[0], /--tone-alert changes under/);
  });

  it('warns of a hole, and writes the head without a final fallback', async () => {
    // x is defined by no set: only scheme=dark and tone=primary give it a value
    const d = world(
      { a: color(srgb(17, 17, 17)) },
      {
        scheme: modifier('scheme', 'light', { light: null, dark: { x: color(srgb(170, 0, 0)) } }),
        tone: modifier('tone', 'neutral', { neutral: null, primary: { x: color(srgb(0, 0, 170)) } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.deepEqual(out.warnings, [
      `[@toghen/postcss] "ds.x" has no value where scheme=light and tone=neutral. The head is written without a final fallback there.`,
    ]);
    assert.match(out.css, /^:root \{ --a: #111111; --x: var\(--x--tone, var\(--x--scheme\)\) \}/);
    // the default's world has no such token, and the head is written there and in the blocks of both modifiers all the same
    assert.match(out.css, /\[data-tone='neutral'\] \{ --x--tone: initial; --x: var\(--x--tone, var\(--x--scheme\)\) \}/);
    assert.match(out.css, /\[data-scheme='dark'\] \{ --x--scheme: #aa0000; --x: var\(--x--tone, var\(--x--scheme\)\) \}/);
  });

  it('writes no value for an inherited token where the one it comes from has none, whatever the options', async () => {
    // `kit.x` exists in dark alone, and `small` inherits it; `loud` gives `small.y` a value of its own
    const d = world(
      { kit: { w: color(srgb(17, 17, 17)) }, small: { $extends: '{kit}' } },
      {
        scheme: modifier('scheme', 'light', { light: null, dark: { kit: { x: color(srgb(170, 0, 0)), y: color(srgb(0, 170, 0)) } } }),
        tone: modifier('tone', 'neutral', { neutral: null, loud: { small: { y: color(srgb(0, 0, 170)) } } }),
      },
    );
    for (const references of ['var', 'resolve'] as const) {
      for (const bind of ['chain', undefined] as const) {
        const { css } = await run('@toghen contexts ds;', d, { references, bind });
        const said = `${references} ${bind}: ${css}`;
        // nothing of it in the defaults but, in a chain, the reference to a property the defaults leave out too
        const root = block(css, ':root');
        assert.ok(!root.some((w) => /^--(kit|small)-x:|^--kit-y:/.test(w)), said);
        const y = root.find((w) => w.startsWith('--small-y:'));
        assert.equal(y, bind && references === 'var' ? '--small-y: var(--small-y--tone, var(--kit-y))' : undefined, said);
        const dark = block(css, "[data-scheme='dark']");
        assert.ok(dark.includes('--kit-x: #aa0000'), said);
        assert.ok(dark.includes(references === 'var' ? '--small-x: var(--kit-x)' : '--small-x: #aa0000'), said);
        assert.ok(!block(css, "[data-tone='loud']").some((w) => w.startsWith('--small-x')), said);
        assert.doesNotMatch(css, /undefined|null|object Object|toghen\(/);
      }
    }
  });
});

// A text style and a composite's members get properties of their own, and those are never chained.
describe("bind: 'chain' — text styles and members", () => {
  const text = (more: object = {}) => ({
    $type: 'typography',
    $value: { fontFamily: ['Alpha', 'serif'], fontSize: px(12), fontWeight: 400, lineHeight: 1.5, ...more },
  });
  const border = (tint: unknown, width = 1) => ({ $type: 'border', $value: { width: px(width), style: 'solid', color: tint } });
  const RED = srgb(255, 0, 0);
  const BLUE = srgb(0, 0, 255);
  const said = (token: string, at: string, modifiers = 'theme, density') =>
    `[@toghen/postcss] Cannot chain "${token}" (${at}): only a token's own property is chained, not a text style or a member of a composite. Modifiers: ${modifiers}. Each block writes it whole, bound early: where two of them apply, one wins whole.`;

  it('writes a member that is a reference in the blocks of every modifier that changes it', async () => {
    // `t` and `lead` are references under scheme=dark, to tokens that contrast varies: at the defaults, contrast changes neither
    const d = world(
      {
        y: color(srgb(17, 17, 17)),
        t: color(srgb(170, 170, 170)),
        gap: { $type: 'dimension', $value: px(1) },
        lead: { $type: 'dimension', $value: px(9) },
        card: { border: border('{t}') },
        body: text({ fontSize: '{lead}' }),
      },
      {
        scheme: modifier('scheme', 'light', { light: null, dark: { t: { $value: '{y}' }, lead: { $value: '{gap}' } } }),
        contrast: modifier('contrast', 'normal', {
          normal: null,
          high: { y: { $value: srgb(34, 34, 34) }, gap: { $value: px(2) } },
        }),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    for (const selector of ["[data-scheme='dark']", "[data-contrast='normal']", "[data-contrast='high']"]) {
      const written = block(out.css, selector);
      assert.ok(written.includes('--card-border: 1px solid var(--t)'), selector);
      assert.ok(written.includes('--card-border-color: var(--t)'), selector);
      assert.ok(written.includes('--body-font-size: var(--lead)'), selector);
      // a literal member is the same everywhere, so no block writes it
      assert.ok(!written.some((w) => /--card-border-width|--body-font-weight/.test(w)), selector);
    }
    assert.deepEqual(out.warnings, []);
  });

  it('leaves a literal member that one modifier changes out of the blocks of another, which would undo it on one element', async () => {
    const d = world(
      { t: color(RED), lead: { $type: 'dimension', $value: px(12) }, card: { border: border('{t}') }, body: text({ fontSize: '{lead}' }) },
      {
        theme: modifier('theme', 'light', {
          light: null,
          dark: { card: { border: border('{t}', 3) }, body: text({ fontSize: '{lead}', fontWeight: 700 }) },
        }),
        density: modifier('density', 'cosy', { cosy: null, compact: { t: { $value: BLUE }, lead: { $value: px(10) } } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    const dark = block(out.css, "[data-theme='dark']");
    assert.ok(dark.includes('--card-border-width: 3px') && dark.includes('--body-font-weight: 700'), out.css);
    const compact = block(out.css, "[data-density='compact']");
    assert.ok(compact.includes('--card-border-color: var(--t)') && compact.includes('--body-font-size: var(--lead)'), out.css);
    assert.ok(!compact.some((w) => /--card-border-width|--body-font-weight/.test(w)), out.css);
    // each member is right as it is: nothing to say
    assert.deepEqual(out.warnings, []);
  });

  it('warns of a text style and of members that two modifiers change, always as a warning', async () => {
    const d = world(
      { body: text(), card: { border: border(srgb(17, 17, 17)) } },
      {
        theme: modifier('theme', 'light', { light: null, dark: { body: text({ fontWeight: 300 }), card: { border: border(RED) } } }),
        density: modifier('density', 'cosy', { cosy: null, compact: { body: text({ fontWeight: 700 }), card: { border: border(BLUE) } } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, { ...CHAIN, onUnresolved: 'throw' });
    assert.match(out.css, /--card-border: var\(--card-border--density, var\(--card-border--theme, 1px solid #111111\)\)/);
    assert.deepEqual(out.warnings, [said('ds.body', 'fontWeight'), said('ds.card.border', 'color')]);

    // under the shorthand the style is one property, and it is the whole that both change
    const short = await run('@toghen contexts ds;', d, { ...CHAIN, typography: 'font' });
    assert.deepEqual(short.warnings, [said('ds.body', '$value'), said('ds.card.border', 'color')]);

    // with no member properties there is nothing to say of a chained border
    const whole = await run('@toghen contexts ds;', d, { ...CHAIN, composites: 'shorthand' });
    assert.deepEqual(whole.warnings, [said('ds.body', 'fontWeight')]);

    // under 'resolve' the two-modifier warning says it already
    const resolved = await run('@toghen contexts ds;', d, { references: 'resolve', bind: 'chain' });
    assert.equal(resolved.warnings.length, 2);
    for (const warning of resolved.warnings) assert.match(warning, /changes under 'theme' and 'density'/);
  });

  it('warns where one modifier changes the text and another varies what the text refers to', async () => {
    const d = world(
      { lead: { $type: 'dimension', $value: px(12) }, body: text() },
      {
        theme: modifier('theme', 'light', { light: null, dark: { body: text({ fontSize: '{lead}' }) } }),
        density: modifier('density', 'cosy', { cosy: null, compact: { lead: { $value: px(10) } } }),
      },
    );
    assert.deepEqual((await run('@toghen contexts ds;', d, CHAIN)).warnings, [said('ds.body', 'fontSize')]);
    assert.deepEqual((await run('@toghen contexts ds;', d, { ...CHAIN, typography: 'font' })).warnings, [said('ds.body', '$value')]);
  });

  it('warns of a member that a later modifier gives again as it is by default, since a composite is given whole', async () => {
    const d = world(
      { card: { border: border(BLUE) } },
      {
        theme: modifier('theme', 'light', { light: null, dark: { card: { border: border(RED) } } }),
        density: modifier('density', 'cosy', { cosy: null, compact: { card: { border: border(BLUE, 3) } } }),
      },
    );
    // under dark and compact the resolver says blue, and only the dark block writes the colour; the width is compact's alone
    assert.deepEqual((await run('@toghen contexts ds;', d, CHAIN)).warnings, [said('ds.card.border', 'color')]);
  });

  it("warns under references: 'resolve' too, where the block of the modifier that gives the default back does not write it", async () => {
    const RESOLVE = { references: 'resolve', bind: 'chain' } as const;
    const d = world(
      { body: text(), card: { border: border(BLUE) } },
      {
        theme: modifier('theme', 'light', { light: null, dark: { body: text({ fontWeight: 300 }), card: { border: border(RED) } } }),
        density: modifier('density', 'cosy', {
          cosy: null,
          compact: { body: text({ fontSize: px(10) }), card: { border: border(BLUE, 3) } },
        }),
      },
    );
    const out = await run('@toghen contexts ds;', d, { ...RESOLVE, onUnresolved: 'throw' });
    const compact = block(out.css, "[data-density='compact']");
    assert.ok(!compact.some((w) => /--body-font-weight|--card-border-color/.test(w)), out.css);
    assert.deepEqual(out.warnings, [said('ds.body', 'fontWeight'), said('ds.card.border', 'color')]);

    // a style that compact gives again whole: as a shorthand, only dark's block writes it
    const again = world(
      { body: text() },
      {
        theme: modifier('theme', 'light', { light: null, dark: { body: text({ fontWeight: 300 }) } }),
        density: modifier('density', 'cosy', { cosy: null, compact: { body: text() } }),
      },
    );
    assert.deepEqual((await run('@toghen contexts ds;', again, { ...RESOLVE, typography: 'font' })).warnings, [said('ds.body', '$value')]);

    // one modifier for each member: every value is right, and there is nothing to say
    const apart = world(
      { card: { border: border('{t}') }, t: color(BLUE), w: { $type: 'dimension', $value: px(1) }, line: border(BLUE) },
      {
        theme: modifier('theme', 'light', { light: null, dark: { t: { $value: RED } } }),
        density: modifier('density', 'cosy', { cosy: null, compact: { w: { $value: px(3) }, line: border(BLUE, 3) } }),
      },
    );
    assert.deepEqual((await run('@toghen contexts ds;', apart, RESOLVE)).warnings, []);
  });

  it("warns under references: 'resolve' of a member that the default leaves out, where a later modifier leaves it out again", async () => {
    // a style given whole by reference drops the letter spacing that dark brings; no block can write that
    const d = world(
      { plain: text(), body: text() },
      {
        theme: modifier('theme', 'light', { light: null, dark: { body: text({ letterSpacing: px(1) }) } }),
        density: modifier('density', 'cosy', { cosy: null, compact: { body: { $value: '{plain}' } } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, { references: 'resolve', bind: 'chain' });
    assert.deepEqual(
      [...out.css.matchAll(/--body-letter-spacing: [^;}]*/g)].map(([w]) => w.trim()),
      ['--body-letter-spacing: normal', '--body-letter-spacing: normal', '--body-letter-spacing: 1px'],
    );
    assert.deepEqual(out.warnings, [said('ds.body', 'letterSpacing')]);
  });

  it("warns under references: 'resolve' of a token that refers to one a later modifier gives back as it is by default", async () => {
    const d = (compact: object) =>
      world(
        { t: color(BLUE), copy: color('{t}'), card: { boxShadow: shade('{t}') } },
        {
          theme: modifier('theme', 'light', { light: null, dark: { t: { $value: RED } } }),
          density: modifier('density', 'cosy', { cosy: null, compact }),
        },
      );
    const shade = (tint: unknown) => ({ $type: 'shadow', $value: { color: tint, offsetX: px(0), offsetY: px(1), blur: px(2) } });
    const refers = (token: string) =>
      `[@toghen/postcss] Cannot chain "${token}": it refers to "ds.t", which depends on theme, density, and references: 'resolve' writes that value bound early. Use references: 'var'.`;
    const RESOLVE = { references: 'resolve', bind: 'chain' } as const;

    const out = await run('@toghen contexts ds;', d({ t: { $value: BLUE } }), RESOLVE);
    assert.ok(!block(out.css, "[data-density='compact']").some((w) => w.startsWith('--copy')), out.css);
    assert.deepEqual(out.warnings, [refers('ds.copy'), refers('ds.card.boxShadow')]);

    // where the blocks of both write it, the two-modifier warning says it already; where one modifier changes it, it is right
    const both = await run('@toghen contexts ds;', d({ t: { $value: srgb(0, 255, 0) } }), RESOLVE);
    assert.equal(both.warnings.length, 2);
    for (const warning of both.warnings) assert.match(warning, /changes under 'theme' and 'density'/);
    assert.deepEqual((await run('@toghen contexts ds;', d({ w: color(RED) }), RESOLVE)).warnings, []);
  });

  it("says nothing under references: 'resolve' where one modifier alone changes the token and what it refers to", async () => {
    // both follow dark, and dark's block holds the value of each
    const both = (density: object | null) =>
      world(
        { t: color(BLUE), u: color(RED), copy: color('{t}') },
        {
          theme: modifier('theme', 'light', {
            light: null,
            dark: { t: { $value: RED }, copy: { $value: '{u}' }, u: { $value: srgb(0, 255, 0) } },
          }),
          density: modifier('density', 'cosy', { cosy: null, compact: density }),
        },
      );
    const RESOLVE = { references: 'resolve', bind: 'chain' } as const;
    const out = await run('@toghen contexts ds;', both({ other: color(RED) }), RESOLVE);
    assert.ok(block(out.css, "[data-theme='dark']").includes('--copy: #00ff00'), out.css);
    assert.deepEqual(out.warnings, []);
    // a second modifier changes what it refers to: each block has the value for its own modifier alone
    const two = await run('@toghen contexts ds;', both({ t: { $value: srgb(9, 9, 9) } }), RESOLVE);
    assert.equal(two.warnings.length, 1);
    assert.match(two.warnings[0], /^\[@toghen\/postcss\] Cannot chain "ds\.copy": it refers to "ds\.[tu]"/);
  });

  it('warns of a member of a token that refers to a whole composite, where no property holds that member of the composite', async () => {
    // `line.thin` has no property for its colour: `border-color` is a longhand of `border`, and `thin` names none
    const d = (dark: object, compact: object | null) =>
      world(
        { line: { thin: border(BLUE) }, card: { border: { $type: 'border', $value: '{line.thin}' } } },
        {
          theme: modifier('theme', 'light', { light: null, dark: { line: { thin: dark } } }),
          density: modifier('density', 'cosy', { cosy: null, compact: compact && { line: { thin: compact } } }),
        },
      );
    const out = await run('@toghen contexts ds;', d(border(RED), border(BLUE, 3)), { ...CHAIN, onUnresolved: 'throw' });
    assert.ok(block(out.css, "[data-theme='dark']").includes('--card-border-color: #ff0000'), out.css);
    assert.deepEqual(out.warnings, [said('ds.card.border', 'color')]);
    // one modifier for all of it: each block is right
    assert.deepEqual((await run('@toghen contexts ds;', d(border(RED, 2), null), CHAIN)).warnings, []);
  });

  it('counts for a member only the modifiers that change that member', async () => {
    // theme gives another style, and density changes the size of both: each member of `body` has one modifier
    const styles = world(
      { type: { a: text(), b: text({ fontWeight: 700 }) }, body: { $type: 'typography', $value: '{type.a}' } },
      {
        theme: modifier('theme', 'light', { light: null, dark: { body: { $value: '{type.b}' } } }),
        density: modifier('density', 'cosy', {
          cosy: null,
          compact: { type: { a: text({ fontSize: px(10) }), b: text({ fontSize: px(10), fontWeight: 700 }) } },
        }),
      },
    );
    assert.deepEqual((await run('@toghen contexts ds;', styles, CHAIN)).warnings, []);

    // the colour is a reference that theme alone changes, so density's blocks do not write it, nor theme's the width
    const line = world(
      {
        t: color(RED),
        w: { $type: 'dimension', $value: px(1) },
        card: { border: { $type: 'border', $value: { width: '{w}', style: 'solid', color: '{t}' } } },
      },
      {
        theme: modifier('theme', 'light', { light: null, dark: { t: { $value: BLUE } } }),
        density: modifier('density', 'cosy', { cosy: null, compact: { w: { $value: px(2) } } }),
      },
    );
    const out = await run('@toghen contexts ds;', line, CHAIN);
    const compact = block(out.css, "[data-density='compact']");
    assert.ok(compact.includes('--card-border-width: var(--w)') && !compact.some((w) => w.startsWith('--card-border-color')), out.css);
    const dark = block(out.css, "[data-theme='dark']");
    assert.ok(dark.includes('--card-border-color: var(--t)') && !dark.some((w) => w.startsWith('--card-border-width')), out.css);
    assert.deepEqual(out.warnings, []);
  });

  it('writes a text style in the blocks of the modifiers that change its shorthand, not of one that changes its letter spacing', async () => {
    const d = world(
      { gap: { $type: 'dimension', $value: px(1) }, body: text({ letterSpacing: '{gap}' }) },
      {
        theme: modifier('theme', 'light', { light: null, dark: { body: text({ letterSpacing: '{gap}', fontWeight: 700 }) } }),
        density: modifier('density', 'cosy', { cosy: null, compact: { gap: { $value: px(2) } } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, { ...CHAIN, typography: 'font' });
    // on one element with dark and compact, a `--body` in compact's block would undo dark's
    const compact = block(out.css, "[data-density='compact']");
    assert.ok(compact.includes('--body-letter-spacing: var(--gap)') && !compact.some((w) => w.startsWith('--body:')), out.css);
    assert.deepEqual(out.warnings, []);
  });
});

describe("bind: 'chain' — errors", () => {
  it('is an error for a collection that was not built from a resolver, and leaves the directive in place', async () => {
    const unbuilt = (system: ReturnType<Resolver['resolveContextsToDesignSystem']>) => {
      system.getCollection('ds')!.resolver = undefined;
    };
    const out = await run('@toghen contexts ds;', twoAxes(), CHAIN, unbuilt);
    assert.deepEqual(out.warnings, [
      `[@toghen/postcss] Cannot write chains for "ds": collection 'ds' was not built from a resolver document, so it cannot say which modifier a token falls through to. Build it with resolveContextsToDesignSystem(), or leave out bind: 'chain'.`,
    ]);
    assert.equal(out.css, '@toghen contexts ds;');
    await assert.rejects(
      run('@toghen contexts ds;', twoAxes(), { ...CHAIN, onUnresolved: 'throw' }, unbuilt),
      /Cannot write chains for "ds"/,
    );
    // without the option the same collection is written as it always was
    assert.match((await run('@toghen contexts ds;', twoAxes(), { references: 'var' }, unbuilt)).css, /^:root/);
  });

  it("is an error when a link's property is the property of another token, and writes nothing", async () => {
    // `bg--tone` is a legal token name, and its head is the link `bg` writes for the modifier `tone`.
    const d = world(
      { button: { bg: color(srgb(230, 230, 230)), 'bg--tone': color(srgb(0, 0, 0)) } },
      {
        scheme: modifier('scheme', 'light', { light: null, dark: { button: { bg: { $value: srgb(51, 51, 51) } } } }),
        tone: modifier('tone', 'neutral', { neutral: null, primary: { button: { bg: { $value: srgb(26, 102, 230) } } } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.deepEqual(out.warnings, [
      `[@toghen/postcss] Cannot write the chain of "ds.button.bg": its link property --button-bg--tone is also the property of "ds.button.bg--tone". Rename one of them, or give propertyName an injective rule.`,
    ]);
    assert.equal(out.css, '@toghen contexts ds;');
    await assert.rejects(
      run('@toghen contexts ds;', d, { ...CHAIN, onUnresolved: 'throw' }),
      /link property --button-bg--tone is also the property of "ds\.button\.bg--tone"/,
    );
  });

  it("names a flag the same way when its property is another token's", async () => {
    const propertyName = (path: string) => (path === 'ds.k' ? '--scheme--dark' : cssPropertyName(path));
    const d = conditional();
    (d.sets as any).base.sources[0].k = color(srgb(1, 2, 3));
    const out = await run('@toghen contexts ds;', d, { ...CHAIN, propertyName });
    assert.match(
      out.warnings[0],
      /^\[@toghen\/postcss\] Cannot write the chain of "ds\.t": its flag property --scheme--dark is also the property of "ds\.k"\./,
    );
  });
});

describe("bind: 'chain' — with the rest of the plugin", () => {
  it('is the same output as today when the option is unset', async () => {
    const out = await run('@layer tokens { @toghen contexts ds; }', twoAxes(true), { references: 'var' });
    assert.equal(
      out.raw,
      "@layer tokens { @layer defaults, scheme, contrast; @layer defaults { :root { --tone-base: #111111; --tone-alert: var(--tone-base); --tone-copy: var(--tone-alert) } } @layer scheme { [data-scheme='light'] { --tone-alert: var(--tone-base); --tone-copy: var(--tone-alert) } [data-scheme='dark'] { --tone-alert: #aa0000; --tone-copy: var(--tone-alert) } } @layer contrast { [data-contrast='normal'] { --tone-base: #111111; --tone-alert: var(--tone-base); --tone-copy: var(--tone-alert) } [data-contrast='high'] { --tone-base: #222222; --tone-alert: var(--tone-base); --tone-copy: var(--tone-alert) } } }",
    );
    assert.deepEqual(out.warnings, [
      "[@toghen/postcss] --tone-alert changes under 'scheme' and 'contrast', and the later block wins where both apply, with a value that is not the one of the two together. Use bind: 'chain', or declare the combination yourself.",
    ]);
    const resolved = await run('@toghen contexts ds;', twoAxes(true));
    assert.match(resolved.warnings[0], /--tone-alert changes under 'scheme' and 'contrast'/);
  });

  it('changes only @toghen contexts: toghen(), @toghen path, @toghen declare and :toghen() are as they were', async () => {
    const css =
      '.a { color: toghen(ds.tone.alert, scheme=dark); } .b { @toghen declare ds.tone; } .c:toghen(scheme=dark) { color: toghen(ds.tone.copy); }';
    const without = await run(css, twoAxes(true), { references: 'var' });
    const out = await run(css, twoAxes(true), CHAIN);
    assert.equal(out.raw, without.raw);
  });

  it('reads the head by its own name, never a link', async () => {
    const out = await run('@layer tokens { @toghen contexts ds; } .a { color: toghen(ds.tone.alert); }', twoAxes(), CHAIN);
    assert.match(out.css, /--tone-alert--scheme: #aa0000;/);
    assert.match(out.css, /\.a \{ color: var\(--tone-alert, var\(--tone-base\)\); \}$/);
    assert.doesNotMatch(out.css, /\.a[^}]*--scheme/);
  });

  it('wraps a context spelled as an at-rule as it does today, and fills it with the same declarations', async () => {
    const d = twoAxes();
    (d.modifiers as any).scheme.$extensions = {
      'com.toghen': { css: { contexts: { dark: { atRule: '@media (prefers-color-scheme: dark)' } } } },
    };
    const out = await run('@toghen contexts ds;', d, CHAIN);
    const head = 'var(--tone-alert--scheme, var(--tone-base))';
    assert.equal(
      out.css,
      [
        `:root { --tone-base: #111111; --tone-alert: ${head} }`,
        // `light`, the default, has no spelling and no block
        `@media (prefers-color-scheme: dark) { :root { --tone-alert--scheme: #aa0000; --tone-alert: ${head} } }`,
        `[data-contrast='normal'] { --tone-base: #111111; --tone-alert: ${head} }`,
        `[data-contrast='high'] { --tone-base: #222222; --tone-alert: ${head} }`,
      ].join(' '),
    );
  });

  it("puts a description above the head and never above a link; a group's above the first thing written for its first token", async () => {
    const d = twoAxes();
    const tone = (d.sets as any).base.sources[0].tone;
    tone.$description = 'The tone group.';
    tone.alert.$description = 'The alert tone.';
    const out = await run('@toghen contexts ds;', d, { ...CHAIN, descriptions: 'comment' });
    const head = 'var(--tone-alert--scheme, var(--tone-base))';
    // defaults: the group's description above its first token (`base`), the alert's above the head
    assert.match(
      out.css,
      new RegExp(
        `^:root \\{ /\\* The tone group\\. \\*/ --tone-base: #111111; /\\* The alert tone\\. \\*/ --tone-alert: ${head.replace(/[()]/g, '\\$&')} \\}`,
      ),
    );
    // a context block repeats nothing the defaults said
    assert.match(out.css, /\[data-scheme='dark'\] \{ --tone-alert--scheme: #aa0000; --tone-alert: var/);
    assert.doesNotMatch(out.css, /\*\/ --tone-alert--scheme/);
  });

  it('writes a token with no link, no dependency and no chain as it is written without the option', async () => {
    const d = twoAxes();
    (d.sets as any).base.sources[0].tone.plain = color(srgb(1, 2, 3));
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.match(
      out.css,
      /^:root \{ --tone-base: #111111; --tone-alert: var\(--tone-alert--scheme, var\(--tone-base\)\); --tone-plain: #010203 \}/,
    );
    assert.doesNotMatch(out.css.slice(out.css.indexOf('[data-scheme')), /--tone-plain/);
  });
});

describe("bind: 'chain' — a link's name", () => {
  it('is the core link name: the modifier as written, so a camel-case modifier keeps its capitals', async () => {
    const d = world(
      { surface: { raised: color(srgb(255, 255, 255)) } },
      {
        colorScheme: modifier('colorScheme', 'light', { light: null, dark: { surface: { raised: { $value: srgb(43, 43, 43) } } } }),
        tone: modifier('tone', 'neutral', { neutral: null, loud: { surface: { raised: { $value: srgb(230, 0, 0) } } } }),
      },
    );
    const out = await run('@toghen contexts ds;', d, CHAIN);
    assert.match(out.css, /--surface-raised--colorScheme: #2b2b2b/);
    assert.match(out.css, /--surface-raised: var\(--surface-raised--tone, var\(--surface-raised--colorScheme, #ffffff\)\)/);
    assert.doesNotMatch(out.css, /--color-scheme|object Object|toghen\(/);
  });
});

describe("bind: 'chain' and a font family that refers to another", () => {
  // `stack` refers to `list` in its base and in one link; the other link is a list of its own. Nothing referred to moves.
  const family = (value: unknown) => ({ $type: 'fontFamily', $value: value });
  const families = (base: unknown, dark: unknown = base) =>
    world(
      {
        font: {
          list: family(['Foo Bar', 'Inter']),
          name: family('Foo Bar'),
          odd: family(['Say "Hi"', 'Alpha, Beta']),
          alias: family('{font.list}'),
          stack: family(base),
        },
        text: {
          body: { $type: 'typography', $value: { fontFamily: base, fontSize: px(16), fontWeight: 400, lineHeight: 1.5 } },
        },
      },
      {
        scheme: modifier('scheme', 'light', { light: null, dark: { font: { stack: { $value: dark } } } }),
        tone: modifier('tone', 'calm', { calm: null, loud: { font: { stack: { $value: ['Zeta', 'serif'] } } } }),
      },
    );
  const link = (css: string) => /\[data-scheme='dark'\] \{ --font-stack--scheme: ([^;]*);/.exec(css)?.[1];
  const base = (css: string) => /--font-stack: var\(--font-stack--tone, var\(--font-stack--scheme, (.*?)\)\);/.exec(css)?.[1];

  it("writes each name of the other list as a name under references: 'resolve', as the ordinary output does", async () => {
    const cases: [unknown, string][] = [
      [['{font.list}', 'serif'], '"Foo Bar", Inter, serif'],
      [['Zeta', '{font.alias}', 'serif'], 'Zeta, "Foo Bar", Inter, serif'],
      [['{font.name}', 'serif'], '"Foo Bar", serif'],
      [['{font.odd}', 'serif'], '"Say \\"Hi\\"", "Alpha, Beta", serif'],
      ['{font.odd}', '"Say \\"Hi\\"", "Alpha, Beta"'],
      ['"{font.name}", serif', '"Foo Bar", serif'],
    ];
    for (const [value, expected] of cases) {
      const plain = await run(':root { @toghen declare ds.font.stack; }', families(value));
      assert.equal(plain.css, `:root { --font-stack: ${expected}; }`);
      const { css, warnings } = await run('@toghen contexts ds;', families(value), { references: 'resolve', bind: 'chain' });
      assert.deepEqual(warnings, []);
      assert.equal(base(css), expected, 'the base');
      const linked = await run('@toghen contexts ds;', families('Inter', value), { references: 'resolve', bind: 'chain' });
      assert.equal(link(linked.css), expected, 'a link');
    }
  });

  it("keeps the reference in its place under references: 'var', and a text style is written as without the option", async () => {
    const d = families(['{font.list}', 'serif']);
    assert.equal(base((await run('@toghen contexts ds;', d, CHAIN)).css), 'var(--font-list), serif');
    for (const [references, expected] of [
      ['var', 'var(--font-list), serif'],
      ['resolve', '"Foo Bar", Inter, serif'],
    ] as const) {
      const members = await run('@toghen contexts ds;', d, { references, bind: 'chain' });
      assert.ok(members.css.includes(`--text-body-font-family: ${expected};`), members.css);
      const font = await run('@toghen contexts ds;', d, { references, bind: 'chain', typography: 'font' });
      assert.ok(font.css.includes(`--text-body: 400 16px/1.5 ${expected} }`), font.css);
    }
  });
});
