import type { AtRule, ChildNode, ChildProps, Declaration, Node, Plugin, Result } from 'postcss';
import {
  type DesignSystem,
  DesignToken,
  PathNotFoundError,
  CollectionNotFoundError,
  InvalidTokenError,
  ResolverValidationError,
  getContextSelector,
  getLightDark,
  cssPropertyName,
  cssIdentifier,
  normalizeColorToSRGB01,
  normalizeLineHeight,
  fontFamilyNames,
  normalizeTokenValue,
  referencesIn,
  literalText,
  referencePath,
  cssLinkName,
  type Chain,
  type Collection,
  type ModeModifier,
  type Step,
  type TokenContexts,
  type TokenReference,
} from '@toghen/lib';
import { createRequire } from 'node:module';

/**
 * MDN's machine-readable CSS data (`mdn-data`, CC0). It says which names are CSS properties, each
 * shorthand's longhands (`computed`, a list for a shorthand and a keyword for the rest), and each property's
 * initial value (`initial`). Read as JSON through `require`, which works the same from the built package and from the sources.
 */
const properties: Record<string, { computed?: string | string[]; initial?: string | string[] }> = createRequire(import.meta.url)(
  'mdn-data/css/properties.json',
);

/** Whether a name is a CSS property (or a custom property, which any `--name` is). */
function isProperty(name: string): boolean {
  return name.startsWith('--') || Object.hasOwn(properties, name);
}

/** The longhands of a shorthand property, or none. */
function longhandsOf(name: string): string[] {
  const computed = Object.hasOwn(properties, name) ? properties[name].computed : undefined;
  return Array.isArray(computed) ? computed : [];
}

/**
 * The CSS initial value of a text style's member, where mdn-data gives one keyword or number. It gives some as prose
 * (`startOrNamelessValueIfLTRRightIfRTL`) or as a list: those have none here.
 */
function initialOf(member: string): string | undefined {
  const name = cssIdentifier(member);
  // A shorthand: mdn-data lists its longhands.
  if (name === 'text-decoration') return 'none';
  const initial = Object.hasOwn(properties, name) ? properties[name].initial : undefined;
  return typeof initial === 'string' && /^[a-z0-9-]+$/.test(initial) ? initial : undefined;
}

/**
 * The longhand that member `member` of a composite at `key` is written at. `key-member` when mdn-data lists
 * it among the key's longhands (`border` and `width` → `border-width`; `borderTop` → `border-top-width`);
 * otherwise a typography member at its own spelling (`fontSize` → `font-size`), wherever the typography
 * token sits; one that is no property mdn-data knows is reported where it is written. Anything else has none: a member's own spelling is a property
 * often enough (`color`, `width`) that taking it for any composite would write the wrong one.
 */
function longhandOf(key: string, type: string | undefined, member: string): string | undefined {
  const property = cssIdentifier(key);
  const own = cssIdentifier(member);
  if (longhandsOf(property).includes(`${property}-${own}`)) return `${property}-${own}`;
  return type === 'typography' ? own : undefined;
}

/**
 * Serialises a resolved token value into a CSS-ready string.
 *
 * `DesignSystem.resolveValue()` returns the token's raw `$value` (with references
 * expanded) — for primitive scalars that is already a CSS-usable string/number, but
 * for the W3C structured shapes it is a plain object. Without this step those objects
 * stringify to `"[object Object]"`. CSS formatting is environment-specific, so it
 * lives here in the adapter rather than in the format-agnostic core.
 *
 * Handled shapes:
 *   - `string` / `number`                  → passed through verbatim
 *   - structured color `{ colorSpace, components, alpha? }` → `#rrggbb` (or `#rrggbbaa`), or its own CSS function outside sRGB
 *   - dimension `{ value, unit }`           → `"16px"`, `"0.5rem"`, …
 *   - shadow `{ color, offsetX, offsetY, blur, spread?, inset? }` → `box-shadow` syntax
 *   - border `{ color, width, style }`     → `1px solid #000000`
 *   - transition `{ duration, delay?, timingFunction }` → `200ms cubic-bezier(…) 0ms`
 *   - arrays (e.g. `fontFamily` lists, multiple shadows) → comma-joined
 *
 * A `cubicBezier` is an array too, and is told apart by its type, not here:
 * the plugin spells it `cubic-bezier(…)` before this is reached.
 *
 * And one shape it refuses: **anything else**.
 *
 * This function used to end in `return String(value)`, which turned every
 * composite type the core supports and this adapter does not — `shadow` until
 * now, `gradient` and `typography` still — into the literal text
 * `[object Object]`, in a stylesheet, silently. That is the same defect the
 * structured-colour serialisation had before this file existed, and a fallback
 * that produces plausible-looking CSS is how it survived being noticed.
 *
 * An unserialisable value now throws {@link UnserializableValueError}, which the
 * plugin reports through `onUnresolved` and leaves the original `toghen(…)` call
 * in place — visible, greppable, and caught by any build step already checking
 * that no directive shipped unresolved. A stylesheet that says it could not
 * write a value is strictly better than one that writes something false.
 */
export function valueToCss(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);

  if (Array.isArray(value)) {
    return value.map((item) => valueToCss(item)).join(', ');
  }

  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;

    // Dimension: { value: number, unit: string } → "16px"
    if (typeof obj.value === 'number' && typeof obj.unit === 'string') {
      return `${obj.value}${obj.unit}`;
    }

    // Color: W3C structured { colorSpace, components, alpha? } → hex, or its own function outside sRGB
    if ('colorSpace' in obj && 'components' in obj) {
      return colorToCss(value as ColorValue);
    }

    // Shadow: { color, offsetX, offsetY, blur, spread?, inset? } → CSS box-shadow.
    // The four required members are the ones the core's own validator demands.
    if ('color' in obj && 'offsetX' in obj && 'offsetY' in obj && 'blur' in obj) {
      return shadowToCss(obj);
    }

    // Border: { color, width, style } → `1px solid #000`, the `border` shorthand's order.
    // An object `style` (dashArray, lineCap) has no CSS spelling and is refused below.
    if ('color' in obj && 'width' in obj && 'style' in obj) {
      return `${valueToCss(obj.width)} ${valueToCss(obj.style)} ${valueToCss(obj.color)}`;
    }

    // Transition: { duration, delay, timingFunction } → `200ms cubic-bezier(…) 0ms`.
    if ('duration' in obj && 'timingFunction' in obj) {
      const delay = obj.delay === undefined ? '' : ` ${valueToCss(obj.delay)}`;
      return `${valueToCss(obj.duration)} ${cubicBezierToCss(obj.timingFunction)}${delay}`;
    }
  }

  throw new UnserializableValueError(value);
}

/**
 * Thrown when a resolved value has no CSS spelling this adapter knows.
 *
 * Carries the shape rather than only the type name, because the useful question
 * when this appears is «what did the token document actually contain».
 */
export class UnserializableValueError extends Error {
  readonly value: unknown;

  constructor(value: unknown) {
    const shape =
      value !== null && typeof value === 'object' && !Array.isArray(value)
        ? `{ ${Object.keys(value as object).join(', ')} }`
        : String(value);
    super(
      `No CSS serialisation for a value of shape ${shape}. ` +
        `Composite types the core resolves but this adapter cannot yet write are ` +
        `\`gradient\` (the DTCG value carries stops but no direction) and ` +
        `\`typography\` (a block of several CSS properties, not one value: ` +
        `write its members instead, \`toghen(path.fontSize)\`, \`toghen(path.lineHeight)\` and so on, ` +
        `or set \`typography: 'font'\`), and a \`strokeStyle\` object (\`dashArray\`, \`lineCap\`: CSS has no dash pattern).`,
    );
    this.name = 'UnserializableValueError';
    this.value = value;
  }
}

/**
 * `{ color, offsetX, offsetY, blur, spread?, inset? }` → `0 4px 12px 0 #0000004d`.
 *
 * Order is CSS's, not the object's: `inset` first when present, then the
 * offsets, blur and spread, then the colour last. `spread` is optional in DTCG
 * and omitted here when absent rather than written as `0` — a shorthand with
 * three lengths and one with four mean the same thing, and writing the shorter
 * one keeps the output closer to what the author typed.
 *
 * Several shadows are an array, which the caller already comma-joins — the same
 * branch that joins a `fontFamily` list, and the same separator `box-shadow`
 * wants.
 */
function shadowToCss(shadow: Record<string, unknown>): string {
  const parts: string[] = [];
  if (shadow.inset === true) parts.push('inset');
  parts.push(valueToCss(shadow.offsetX), valueToCss(shadow.offsetY), valueToCss(shadow.blur));
  if (shadow.spread !== undefined) parts.push(valueToCss(shadow.spread));
  parts.push(valueToCss(shadow.color));
  return parts.join(' ');
}

/**
 * A cubicBezier value, `[x1, y1, x2, y2]`, → `cubic-bezier(x1, y1, x2, y2)`. Its
 * spelling is chosen by type: as an array it is indistinguishable from a list,
 * which is comma-joined. A member kept as `var()` stays one inside it, and a
 * string is a whole reference, already a `var()`.
 */
function cubicBezierToCss(value: unknown): string {
  return Array.isArray(value) ? `cubic-bezier(${value.map((n) => valueToCss(n)).join(', ')})` : valueToCss(value);
}

/**
 * The type of a composite's member, where its spelling depends on it and its
 * shape cannot say: a transition's `timingFunction` is a cubicBezier.
 */
const MEMBER_TYPES: Record<string, Record<string, string>> = {
  transition: { timingFunction: 'cubicBezier' },
  typography: { fontFamily: 'fontFamily' },
};

/**
 * A typography value → the `font` shorthand: `italic 400 1rem/1.5 Inter, sans-serif`.
 *
 * Only the members the shorthand carries, in its order. The core requires
 * `fontWeight`, `fontSize`, `lineHeight` and `fontFamily`, so only `fontStyle`
 * is ever absent. A string is a reference to another text style, kept as its
 * `var()`.
 */
function fontShorthand(value: unknown): string {
  if (typeof value === 'string') return value;
  const v = value as Record<string, unknown>;
  const style = v.fontStyle === undefined ? [] : [valueToCss(v.fontStyle)];
  return [...style, valueToCss(v.fontWeight), `${valueToCss(v.fontSize)}/${valueToCss(v.lineHeight)}`, fontFamilyList(v.fontFamily)].join(
    ' ',
  );
}

/** The generic families, which are keywords and stay bare. */
const GENERIC_FAMILIES = new Set([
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
]);

/** Keywords that would mean something else if a family were named by them bare. */
const RESERVED_FAMILY_NAMES = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer', 'default']);

/** A single CSS identifier: no space, no leading digit, no punctuation (non-ASCII letters allowed). */
const CSS_IDENTIFIER = /^-?(?:[_a-zA-Z]|[^\x00-\x7f])(?:[\w-]|[^\x00-\x7f])*$/;

/**
 * One family name as CSS. Bare: a `var()`, a generic family, and a single
 * identifier that is no reserved keyword. Everything else is quoted (a name with a
 * space, a digit first, punctuation, a keyword as a whole), with a backslash, a
 * double quote and a line break inside it escaped. Every place that spells a family
 * goes through here.
 */
function familyName(name: string): string {
  const lower = name.toLowerCase();
  if (name.startsWith('var(') || GENERIC_FAMILIES.has(lower)) return name;
  if (CSS_IDENTIFIER.test(name) && !RESERVED_FAMILY_NAMES.has(lower)) return name;
  return `"${name.replace(/["\\]/g, '\\$&').replace(/[\n\r\f]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
}

/** The names in an entry of a family list, whose text has its references written out: one, or those of a string with a reference in it. */
function entryNames(entry: unknown, text: string): string[] {
  return referencesIn(entry).some((r) => r.interpolated) ? fontFamilyNames(text) : [text];
}

/** A font-family value as a comma-joined list of {@link familyName}s. An entry may hold several, see {@link entryNames}. */
function fontFamilyList(family: unknown): string {
  const names = typeof family === 'string' ? fontFamilyNames(family) : [family].flat(2);
  return names.map((name) => familyName(String(name))).join(', ');
}

/** The typography members the `font` shorthand carries. The rest are declared beside it. */
const FONT_MEMBERS = new Set(['fontStyle', 'fontWeight', 'fontSize', 'lineHeight', 'fontFamily']);

type ColorValue = Exclude<Parameters<typeof normalizeColorToSRGB01>[0], string>;

/**
 * A structured colour as CSS (ruling 4b of 24 October 2026): hex when it carries a `hex` or lies in sRGB,
 * with the alpha byte when alpha < 1 and exactly black at alpha 0 as `transparent`; otherwise its own CSS
 * function, so a wide-gamut colour is not clamped.
 */
function colorToCss(value: ColorValue): string {
  if (value.hex === undefined && !inSRGB(value)) return ownFunction(value);
  const { r, g, b, a } = normalizeColorToSRGB01(value);
  const channel = (n: number) =>
    Math.round(n * 255)
      .toString(16)
      .padStart(2, '0');
  const base = `#${channel(r)}${channel(g)}${channel(b)}`;
  if (a === 0 && base === '#000000') return 'transparent';
  return a < 1 ? `${base}${channel(a)}` : base;
}

/** CSS Color 4's functions named after their space; every other DTCG space is written `color(<space> …)`. */
const COLOR_FUNCTIONS = new Set(['lab', 'lch', 'oklab', 'oklch']);

/** A structured colour in its own space, in CSS Color 4 syntax. The DTCG space names are CSS's. */
function ownFunction(value: ColorValue, alpha = value.alpha ?? 1): string {
  const c = value.components.map(String);
  const space = value.colorSpace;
  // hsl and hwb store saturation, lightness, whiteness and blackness 0–100, as CSS writes them in %.
  const channels =
    space === 'hsl' || space === 'hwb' ? [c[0], ...c.slice(1).map((n) => (n === 'none' ? n : `${n}%`))].join(' ') : c.join(' ');
  const a = alpha < 1 ? ` / ${alpha}` : '';
  return COLOR_FUNCTIONS.has(space) || space === 'hsl' || space === 'hwb' ? `${space}(${channels}${a})` : `color(${space} ${channels}${a})`;
}

/**
 * Whether a colour lies in sRGB: each channel, unclamped, within half a step of 0–255, so clamping changes no hex digit.
 * `normalizeColorToSRGB01` clamps, so the channels are read through a mix the core computes: 1% of the colour
 * (opaque) into mid-grey, in `srgb`, lands well inside the gamut, and 100 · mix − 49.5 is the unclamped channel.
 * ponytail: the core exports no gamut check and postcss has no culori; if lib exports one, use it here.
 */
function inSRGB(value: ColorValue): boolean {
  const { r, g, b } = normalizeColorToSRGB01(`color-mix(in srgb, ${ownFunction(value, 1)} 1%, color(srgb 0.5 0.5 0.5))`);
  const step = 0.5 / 255;
  return [r, g, b].every((m) => {
    const n = 100 * m - 49.5;
    return n >= -step && n <= 1 + step;
  });
}

/**
 * Options for the Toghen PostCSS plugin.
 */
export interface ToghenPluginOptions {
  /**
   * A fully configured DesignSystem instance containing the token collections
   * to resolve against. The plugin does not load tokens — that is the caller's
   * responsibility, keeping the plugin free of any file-system concerns.
   */
  system: DesignSystem;

  /**
   * Default mode to use when none is specified in the `toghen()` call.
   * Defaults to the collection's default mode: every modifier at its declared default.
   */
  defaultMode?: string;

  /**
   * How to handle unresolvable token references:
   * - `'warn'`   — log a warning and leave the original `toghen(...)` call intact (default)
   * - `'throw'`  — throw an error and abort the PostCSS transform
   * - `'ignore'` — silently leave the original `toghen(...)` call intact
   */
  onUnresolved?: 'warn' | 'throw' | 'ignore';

  /**
   * How a reference in a token's value is written:
   * - `'resolve'` — followed to the end of its chain and written as a value (default)
   * - `'var'`     — written as `var(--<first-hop target>)`, so a layered stylesheet
   *                 keeps each tier pointing at the tier directly below it
   */
  references?: 'resolve' | 'var';

  /**
   * The custom-property name for a token's lookup path. Used for every `var()`
   * that `references: 'var'` writes and for every property `@toghen declare`
   * declares, so the two cannot disagree. Defaults to the core's
   * `cssPropertyName`, which the Figma adapter's code syntax uses too; a
   * custom function gives that agreement up.
   */
  propertyName?: (lookupPath: string) => string;

  /**
   * How a `typography` token is written:
   * - `'block'` — refused as a value; `@toghen mixins` writes a mixin of one longhand per member (default)
   * - `'font'`  — written as the `font` shorthand of the members it can carry.
   *               `@toghen declare` writes that as `--<name>` and each remaining
   *               member as `--<name>-<property>`, so nothing is lost
   */
  typography?: 'block' | 'font';

  /**
   * How a composite (a border, a transition) is declared and read:
   * - `'longhands'` — `@toghen declare` and `@toghen contexts` write the composite's own
   *                   property and one per member that has a longhand (`--card-border-width`) (default)
   * - `'shorthand'` — the composite's own property alone. A longhand read then writes
   *                   the literal, since no property exists to read. Typography follows `typography`.
   */
  composites?: 'longhands' | 'shorthand';

  /**
   * The selector `@toghen contexts` writes the defaults under, and the one a
   * context's block uses when its spelling is an at-rule alone. Defaults to `:root`.
   */
  rootSelector?: string;

  /**
   * Whether `@toghen declare` and `@toghen contexts` write descriptions:
   * - `'none'`    — no comments (default)
   * - `'comment'` — a group's `$description` above its first declaration, a
   *                 token's directly above its own, and a modifier's above its
   *                 first context block. A context block carries only the
   *                 descriptions that differ from the defaults'
   */
  descriptions?: 'none' | 'comment';

  /**
   * Where each token is defined: the `origins` map `load()` of `@toghen/lib` returns (a collection-relative token
   * path to the files that define it). When given, `@toghen mixins` warns once about a group whose mixin
   * holds tokens defined in more than one file (the token's file is the first of its origins). Always a
   * warning, whatever `onUnresolved` says. The plugin reads no file itself; without it nothing is checked.
   */
  origins?: Map<string, string[]>;

  /**
   * Whether `@toghen contexts` registers the custom properties of typed tokens with an `@property` rule,
   * for the types that have one syntax (color, a px dimension, duration, number). Off by default: a registered
   * property has an initial value, so it never takes the fallback of a `var()` and `--x: initial` gives
   * the initial value, not the guaranteed-invalid value `bind: 'chain'` relies on. Even on, the link and flag
   * properties of a chain are not registered, only a token's own property.
   */
  registerProperties?: boolean;

  /**
   * How `@toghen contexts` writes a token that falls through across modifiers.
   * `'chain'` writes one link property per link and a head that composes them,
   * so modifiers set on different elements combine as the resolver's would.
   * It reads the resolver from `collection.resolver`. Unset by default.
   */
  bind?: 'chain';
}

/**
 * Matches `toghen(path)` or `toghen(path, mode)`, and their short form `t(…)`, anywhere
 * inside a declaration value. The name is matched whole: `t(` counts only where a CSS
 * function name can start, never after a letter, a digit, `-` or `_`, so `inset(`,
 * `rect(`, `repeat(` and `format(` are left alone. `toghen(` follows the same boundary.
 * A string and an unquoted `url()` are matched first, whole, so a `t(` inside one is text:
 * `url("img/t(1).png")` is no call. An empty path or mode is matched too, so that it is reported.
 *
 * Capture groups:
 *   1 — a string or an unquoted `url()`, left as it is
 *   2 — token path, with `as value` after it if there is one (e.g. `colors.primary.blue as value`)
 *   3 — mode        (e.g. `dark`, optional)
 */
const TOGHEN_RE =
  /("(?:[^"\\]|\\[\s\S])*"?|'(?:[^'\\]|\\[\s\S])*'?|(?<![\w-])[uU][rR][lL]\((?!\s*["'])[^)]*\)?)|(?<![\w-])(?:toghen|t)\(([^,)]*)(?:,([^)]*))?\)/g;
/** The plugin's own at-rules, in any letter case, as PostCSS matches a visitor's name. */
const DIRECTIVE = /^(?:toghen|t)$/i;
const MIXINS_DIRECTIVE = /^(?:mixins|spellings)(?:\s|$)/;
const RETIRED_SELECTOR = /:(?:toghen|t)\(/;
const HAS_CALL = /(?<![\w-])(?:toghen|t)\(/;
/** An at-rule spelling, split into its name and its parameters, which can run over several lines. */
const AT_RULE = /^@([\w-]+)\s*([\s\S]*)$/;

/**
 * A PostCSS plugin that writes a design system as standard CSS.
 *
 * It receives a pre-built {@link DesignSystem} and touches no file. Four things in a stylesheet are its input:
 *
 * - `toghen(path)` (short `t(path)`) in a declaration value: `var(--name, literal)`, the custom property with the
 *   token's value as fallback; `t(path as value)` and `t(path, mode)` write the literal.
 * - `@toghen contexts [ds];` — the custom properties of every token under the defaults and under each context
 *   (with an `@property` for the types that have a syntax), in the author's `@layer` if there is one.
 * - `@toghen mixins [ds];` — at the top level, the CSS Mixins level 1 definitions a component applies:
 *   `@mixin` per group, per part and per typography token, and `--when-<modifier>-<context>` per context.
 * - `@toghen declare path;` inside a rule — the custom properties of a group, for a scope of your own.
 *
 * @example
 * ```css
 * @toghen mixins;
 * @layer tokens { @toghen contexts; }
 * .button { @apply --button; color: t(color.ink); }
 * ```
 *
 * @example
 * ```js
 * // postcss.config.js
 * import toghenPlugin from '@toghen/postcss';
 * import { system } from './tokens/system.js';
 *
 * export default {
 *   plugins: [toghenPlugin({ system }), mixinsPolyfill()]
 * };
 * ```
 */
export default function toghenPlugin(options: ToghenPluginOptions): Plugin {
  if (!options?.system) {
    throw new Error(
      '@toghen/postcss needs its options: it has no design system to read. Pass { system } at least, e.g. toghenPlugin({ system }); listed bare in a PostCSS config it cannot run.',
    );
  }
  // Replaced for the time it takes to write two light-dark() modifiers together: see `contexts`.
  let { system } = options;
  const {
    defaultMode,
    onUnresolved = 'warn',
    references = 'resolve',
    propertyName = cssPropertyName,
    typography = 'block',
    composites = 'longhands',
    rootSelector = ':root',
    registerProperties = false,
    descriptions = 'none',
    origins,
    bind,
  } = options;

  /** For each stylesheet, the order statement already written in each layer, by the layer's full name. */
  const orders = new WeakMap<Node, Map<string, string>>();
  /** What each node has said, by message: a context block asks again for every context. */
  const reported = new WeakMap<Node, Set<string>>();
  /** The value the plugin wrote at a declaration, rewritten or written by a directive: what it wrote is output, not input. */
  const wrote = new WeakMap<Node, string>();
  /** The `mixins` and `spellings` directives that were in the stylesheet at `Once`. */
  const met = new WeakSet<Node>();
  /** The custom properties a part re-points, by the lookup of the token at rest (see {@link repointed}). */
  let repoints: Map<string, { twin: string; component: string }> | undefined;

  return {
    postcssPlugin: '@toghen/postcss',

    /**
     * The options that retired are said once per stylesheet; they change nothing. Then `@toghen mixins;`, written here and
     * not by a visitor: PostCSS runs every plugin's `Once` before any plugin's node visitors, so the mixins exist when a
     * polyfill listed after this plugin reads the stylesheet in its own `Once`.
     */
    Once(root, { result }) {
      const given = options as unknown as Record<string, unknown>;
      if (given.tokenLayer !== undefined) {
        report(
          root,
          result,
          '[@toghen/postcss] The option "tokenLayer" is retired and ignored: nothing replaces it. t(path) writes var(--name, literal) everywhere, in any layer.',
        );
      }
      if (given.stateLayer !== undefined) {
        report(
          root,
          result,
          '[@toghen/postcss] The option "stateLayer" is retired and ignored: nothing replaces it. A part is nested in the rule that applies its component, in that rule\'s layer.',
        );
      }
      root.walkAtRules(DIRECTIVE, (atRule) => {
        if (!MIXINS_DIRECTIVE.test(atRule.params.trim())) return;
        met.add(raw(atRule));
        atRuleDirective(atRule, { result });
      });
    },

    /** A `:toghen(…)` or `:t(…)` selector is not the plugin's any more. */
    Rule(rule, { result }) {
      if (!RETIRED_SELECTOR.test(rule.selector)) return;
      // Once: PostCSS visits the rule again when a declaration inside it changes.
      reportOnce(
        rule,
        result,
        `[@toghen/postcss] Cannot use "${rule.selector}": the :toghen() and :t() selectors are retired: write the rule for a context with @apply --when-<modifier>-<context> { … } (with @toghen mixins), or select the context's own spelling. The rule is left as written.`,
      );
    },

    /**
     * Walk every CSS declaration. If the value contains at least one `toghen()`
     * call, replace each match with what it reads.
     *
     * `result` is taken from the visitor's second argument and NOT from
     * `decl.root().toResult()`. The two look interchangeable and are not:
     * `toResult()` on a root that is mid-walk re-enters PostCSS's own lazy
     * processing, which waits for the walk that is calling it. The build does
     * not fail — it **hangs**, with no output and no timeout, forever.
     *
     * That was the behaviour of `onUnresolved: 'warn'`, which is the DEFAULT,
     * for as long as this plugin has existed. It was never noticed because no
     * test ever passed `'warn'` as a value: the string appears in the test file
     * only inside the helper's type. Every consumer that took the default and
     * mistyped one token path got a build that stopped and never said why.
     */
    Declaration(decl, { result }) {
      // PostCSS visits a declaration again once its value changes, and visits each one a directive writes: neither is read twice.
      if (wrote.get(raw(decl)) === decl.value || !HAS_CALL.test(decl.value)) return;
      decl.value = directives(decl.value, decl, result);
      wrote.set(raw(decl), decl.value);
    },

    /** `@toghen …;` and its alias `@t …;`: one handler. */
    AtRule: {
      toghen: visited,
      t: visited,
      /** A read in any other at-rule's parameters (`@media (min-width: t(bp.md))`) is never read: it is reported, so 'throw' stops the build. */
      '*'(atRule, { result }) {
        if (DIRECTIVE.test(atRule.name)) return;
        const call = [...atRule.params.matchAll(TOGHEN_RE)].find((m) => m[1] === undefined)?.[0];
        // Once: PostCSS visits the at-rule again when a declaration inside it changes.
        if (call)
          reportOnce(
            atRule,
            result,
            `[@toghen/postcss] Cannot read "${call}" in "@${atRule.name} ${atRule.params}": t() and toghen() are read in declaration values, not in an at-rule's parameters. Write the value itself; the at-rule is left as written.`,
          );
      },
    },
  };

  /**
   * `mixins` and `spellings` were handled in `Once`: one left in the tree was refused there, and has been said. One that
   * `Once` did not meet was added since, by a plugin listed later, and is too late for a polyfill to read what it writes.
   */
  function visited(atRule: AtRule, helpers: { result: Result }): void {
    if (!MIXINS_DIRECTIVE.test(atRule.params.trim())) atRuleDirective(atRule, helpers);
    else if (!met.has(raw(atRule)))
      reportOnce(
        atRule,
        helpers.result,
        `[@toghen/postcss] Cannot write "@${atRule.name} ${atRule.params}": it was added to the stylesheet after the plugin had written its mixins and spellings. List the plugin that adds it, such as an import plugin, before @toghen/postcss.`,
      );
  }

  function atRuleDirective(atRule: AtRule, { result }: { result: Result }): void {
    const params = atRule.params.trim();
    const members = composites === 'longhands';
    const contexting = /^(?:contexts|mixins|spellings)(?:\s|$)/.test(params);
    if (contexting) {
      const word = params.startsWith('mixins') ? 'mixins' : params.startsWith('spellings') ? 'spellings' : 'contexts';
      const writing = word === 'mixins' ? mixins : word === 'spellings' ? spellings : undefined;
      let path = params.replace(/^(?:contexts|mixins|spellings)\s*/, '');
      let outcome: ReturnType<typeof contexts>;
      try {
        path = inCollection(noForm(path));
        if (path === '')
          throw new BaseError(
            `Cannot write the ${word}: name a collection. The name may be left out only when the system has exactly one.`,
          );
        outcome = writing ? writing(atRule, result, path) : contexts(atRule, result, path, members);
      } catch (err) {
        if ((err as Error)?.name === 'CssSyntaxError') throw err;
        outcome = failure(path, undefined, err, word);
      }
      if (typeof outcome === 'string') report(atRule, result, outcome);
      else replace(atRule, outcome);
      return;
    }
    if (!/^declare(?:[\s,]|$)/.test(params)) {
      report(atRule, result, retired(atRule, params));
      return;
    }

    // Split at the first `from` and the first comma, the rest kept, so that lib refuses a mode with more in it.
    const [declaring, from] = params
      .replace(/^declare\s*/, '')
      .split(/\s+from\s+([\s\S]*)/, 2)
      .map((s) => s.trim());
    const [written, rawMode] = declaring.split(/,([\s\S]*)/, 2).map((s) => s.trim());
    const mode = rawMode || defaultMode;

    let path = written;
    let outcome: ChildProps[] | string | undefined;
    try {
      path = noForm(written);
      if (path === '') throw new PathNotFoundError('the path is empty.');
      path = inCollection(path);
      outcome = declare(atRule, result, path, rawMode, from, members);
    } catch (err) {
      // A declaration that `declare` wrote has already been reported, and thrown on 'throw'.
      if ((err as Error)?.name === 'CssSyntaxError') throw err;
      outcome = failure(path, mode, err);
    }

    if (typeof outcome === 'string') report(atRule, result, outcome);
    else if (outcome.length === 0) atRule.remove();
    else replace(atRule, outcome);
  }

  /**
   * Writes a directive's output in its place. Every node written carries the directive's `source`, so a warning and a
   * source map point at the directive, and each declaration is marked as written.
   */
  function replace(atRule: AtRule, nodes: ChildProps[]): void {
    const parent = atRule.parent!;
    const at = parent.index(atRule);
    atRule.replaceWith(...nodes);
    const mark = (node: ChildNode) => {
      raw(node).source = atRule.source;
      if (node.type === 'decl') wrote.set(raw(node), node.value);
    };
    for (const node of parent.nodes.slice(at, at + nodes.length)) {
      mark(node);
      if (node.type !== 'decl' && node.type !== 'comment') node.walk(mark);
    }
  }

  /** A path with no form after it: `contexts`, `mixins`, `spellings` and `declare` take none. */
  function noForm(written: string): string {
    const { path, form } = splitForm(written);
    if (form)
      throw new BaseError(
        `Cannot read "${path}": contexts, mixins, spellings and declare take no form; the composites option says how a composite is declared.`,
      );
    return path;
  }

  /** The sentence for a `@toghen` directive that retired, or is none: it names what replaces it, or how the directive is written. */
  function retired(atRule: AtRule, params: string): string {
    const name = `@${atRule.name} ${params}`;
    const word = /^(\w+)(?:\s|$)/.exec(params)?.[1].toLowerCase();
    if (params === '')
      return `[@toghen/postcss] Cannot read "@${atRule.name}": a word must follow it: contexts, mixins, spellings or declare.`;
    // Read in lower case, a directive does not come here.
    if (/^(?:contexts|mixins|spellings|declare)$/.test(word ?? ''))
      return `[@toghen/postcss] Cannot read "${name}": the word is read in lower case: write "${word}".`;
    const instead =
      word === 'base'
        ? 'write the path in full; the collection segment is optional when the system has one collection'
        : word === 'mode'
          ? 'read a value in a context with t(path, mode); t(path) lets the cascade choose'
          : word === 'states'
            ? "a part is nested in the mixin of its group, placed by the spelling of its vocabulary; place a wrapper's state in your own selector and @apply the part's mixin"
            : word === 'layer'
              ? "a part is nested in the rule that applies its group, in that rule's layer; there is no state layer"
              : (() => {
                  // `@toghen ds.button;` and `@toghen ds.button, mode;`: the group directive. A group or a typography token is
                  // replaced by its mixin; a token that is neither has no mixin, and is read with t().
                  const [written, ...mode] = params.split(',').map((part) => part.trim());
                  let mixin = '--name';
                  try {
                    const path = inCollection(splitForm(written).path);
                    mixin = propertyName(path);
                    const token = system.resolveToken(path, defaultMode);
                    if (token && token.$type !== 'typography') return `use t(${[written, ...mode].join(', ')}) in a declaration`;
                  } catch {
                    /* the sentence stays general */
                  }
                  return `use @apply ${mixin}; with @toghen mixins`;
                })();
    return `[@toghen/postcss] Cannot use "${name}": it is retired: ${instead}.`;
  }

  /**
   * Replaces every `toghen(path[, mode])` in a declaration value. A call that
   * fails goes through `onUnresolved` and, on 'warn' and 'ignore', stays as it
   * was.
   */
  function directives(value: string, node: Node, result: Result): string {
    return value.replace(TOGHEN_RE, (original, text: string | undefined, written: string, rawMode?: string) => {
      if (text !== undefined) return original;
      let path = written.trim();
      const given = rawMode?.trim();
      const mode = given ?? defaultMode;

      let shown = path;
      try {
        const split = splitForm(path);
        if (split.path === '') throw new PathNotFoundError('the path is empty.');
        path = inCollection(split.path);
        // A leading dot is reported as written, not as `ds..x`.
        shown = split.path.startsWith('.') ? split.path : path;
        return read(node, result, path, given, split.form);
      } catch (err) {
        report(node, result, failure(shown, mode, err));
        return original;
      }
    });
  }

  /**
   * What `toghen(path[, mode])` writes at a node: the property read, with the default as its fallback, unless the
   * call asks for the value (`as value`, or a mode of its own) or stands where CSS takes nothing else. Throws; the
   * caller reports.
   */
  function read(node: Node, result: Result, path: string, rawMode: string | undefined, form?: 'value', entry?: Entry): string {
    collectionOf(path);
    const mode = rawMode ?? defaultMode;
    // Resolved first, so a bad path fails with the core's message either way.
    valueAt(path, mode);
    const literal = write(path, mode, false);
    // The value, as asked: the property holds the value of the context it is read in, which a mode of the call is not.
    if (form === 'value' || rawMode !== undefined || inDescriptor(node)) return literal;
    // A member an author reads, of a token some part gives whole: the part sets the local property of the whole alone.
    if (node.type === 'decl') {
      const { owner, rest } = ownerOf(path);
      const whole = rest.length > 0 ? repointed().get(propertyOf(owner, mode) ?? '') : undefined;
      if (whole && !repointed().has(propertyName(path)))
        warnOnce(
          node,
          result,
          `[@toghen/postcss] "${path}" does not follow a part: a part of "${whole.component}" gives "${owner}" whole, and this read keeps the member at rest. Read "${owner}" whole, or give the member a token of its own, in the group and in the part.`,
        );
    }
    // An entry can say which property it reads (a member's); a plain read of a declared member reads that member's.
    const property = entry?.own ?? propertyOf(path, mode);
    // A declaration of the very property it would read (`--a: t(a)`) is not given a `var()` of itself: that is a cycle.
    if (property && (node as Declaration).prop !== property) {
      // The fallback is the token's value as `references` writes it: under 'var', the reference as a var() of its first hop.
      const plain = `var(${property}, ${write(path, defaultMode)})`;
      // A token a part re-points is read through the local property the part sets, and falls through to its own.
      return repointed().has(property) ? `var(${local(property)}, ${plain})` : plain;
    }
    return references === 'var' ? write(path, mode, true) : literal;
  }

  /**
   * The custom properties some part re-points: the twin at rest of every part token, by the lookup it is the twin of, and the
   * component that resets it. A part token's component is the group directly above the first part in its path; when parts of
   * several components re-point one token, the outermost of them. Built once, from every collection in its default mode,
   * and again at each `@toghen mixins`: the system can change between two stylesheets.
   * A path that cannot be split into parts (lib throws) has none.
   */
  function repointed(): Map<string, { twin: string; component: string }> {
    if (!repoints) {
      repoints = new Map();
      for (const name of system.getCollectionNames()) {
        const collection = system.getCollection(name)!;
        const mode = collection.getDefaultMode();
        for (const path of collection.getAllPaths(mode)) {
          try {
            const { parts, rest, restExists, component: at } = collection.partsOf(path, mode);
            if (at === null || !(restExists || path.slice(0, path.lastIndexOf('.')) === parts[parts.length - 1].at)) continue;
            const component = `${name}.${at}`;
            for (const [, to, twin] of twinsOf(`${name}.${path}`, `${name}.${rest}`, mode)) {
              const known = repoints.get(to);
              if (!known || component.split('.').length < known.component.split('.').length) repoints.set(to, { twin, component });
            }
          } catch {
            // a group lib cannot split is reported where it is written
          }
        }
      }
    }
    return repoints;
  }

  /**
   * What a part token re-points at rest, as [the token's lookup, the twin's custom property, the twin's lookup]: the twin of
   * the token itself, then the twin of each member a typography token declares. A member the style at rest lacks has for twin
   * the token beside it that writes the same property, such as a `letterSpacing` beside a `font`, or none. A member only the
   * style at rest has comes last, with the initial value the part gives it: a text style is one whole value.
   * Asked only of a token that has a twin, or that sits directly in its part.
   */
  function twinsOf(lookup: string, twinLookup: string, mode: string | undefined): [string, string, string, string?][] {
    const out: [string, string, string, string?][] = [];
    const own = propertyOf(lookup, mode);
    const twinOwn = system.resolveToken(twinLookup, mode) ? propertyOf(twinLookup, mode) : undefined;
    if (own && twinOwn) out.push([lookup, twinOwn, twinLookup]);
    if (system.resolveToken(lookup, mode)?.$type === 'typography') {
      const twinMembers = applied(twinLookup, mode);
      // Only a style that its group applies, a `font`, has its members written beside the group's other tokens.
      const dot = twinLookup.lastIndexOf('.');
      const beside = isProperty(cssIdentifier(twinLookup.slice(dot + 1))) ? group(twinLookup.slice(0, dot), mode) : [];
      const given = declaredMembers(lookup, mode);
      for (const member of given) {
        const twin = twinMembers.includes(member)
          ? `${twinLookup}.${member}`
          : beside.find((e) => e.prop === cssIdentifier(member))?.lookup;
        if (twin) out.push([`${lookup}.${member}`, propertyName(twin), twin]);
      }
      for (const member of twinMembers) {
        const initial = given.includes(member) ? undefined : initialOf(member);
        const twin = `${twinLookup}.${member}`;
        if (initial !== undefined) out.push([`${lookup}.${member}`, propertyName(twin), twin, initial]);
      }
    }
    return out;
  }

  /** The custom property `@toghen declare` gives a path, or `undefined`: a whole token, or a member of a composite that has a longhand. */
  function propertyOf(path: string, mode: string | undefined): string | undefined {
    if (declarable(path, mode)) return propertyName(path);
    const { owner, rest } = ownerOf(path);
    return rest.length === 1 && declaredMembers(owner, mode).includes(rest[0]) ? propertyName(path) : undefined;
  }

  /** The value `@toghen declare` and `@toghen contexts` write for a path in a mode of their own. */
  function declared(node: Node, result: Result, path: string, mode: string): string {
    try {
      const literal = write(path, mode, false);
      return references === 'var' ? write(path, mode, true) : literal;
    } catch (err) {
      // The defaults and a context's block may ask for the same mode.
      reportOnce(node, result, failure(path, mode, err));
      return `toghen(${path}, ${mode})`;
    }
  }

  /** The CSS for the value at a lookup path, a token or a member of one. */
  function write(path: string, mode: string | undefined, kept = references === 'var'): string {
    // Always resolved first: a missing path, a cycle or a dangling reference
    // fails here with the core's message, in either setting.
    const resolved = valueAt(path, mode);
    // A member the text style leaves out, and every style it refers to, is in no value as written.
    return spellAs(typeAt(path, mode), kept ? (withVars(path, mode) ?? resolved) : resolved);
  }

  /**
   * The value at a lookup path. A member that a text style leaves out, and has in another context, is its CSS initial value:
   * a text style is one whole value, so nothing of another context's stays.
   */
  function valueAt(path: string, mode: string | undefined): unknown {
    try {
      const name = nameAt(path, mode);
      if (name !== undefined) return name;
      const value = system.resolveValue(path, mode) as any;
      if (Array.isArray(value)) return typeAt(path, mode) === 'fontFamily' ? familyAt(path, mode) : value;
      return Array.isArray(value?.fontFamily) ? { ...value, fontFamily: familyAt(`${path}.fontFamily`, mode) } : value;
    } catch (err) {
      const [, owner, member] = /^(.*)\.([^.]*)$/.exec(path) ?? [];
      if (!owner || !leftOut(owner, mode).includes(member)) throw err;
      return initialOf(member);
    }
  }

  /**
   * The names of a family that resolves to a list. Lib puts what an entry refers to in its place as authored, so a family
   * written as one string with a reference in it, `"{font.brand}, Inter"`, would be one name there: its names are read apart,
   * as are those of an entry written that way itself.
   */
  function familyAt(path: string, mode: string | undefined): string[] {
    const { owner, rest } = ownerOf(path);
    const lookup = (to: string) => `${owner.split('.')[0]}.${to}`;
    const wholeOf = (value: unknown) => (typeof value === 'string' ? referencesIn(value).find((r) => !r.interpolated)?.to : undefined);
    const isFamily = (target: string) => typeAt(target, mode) === 'fontFamily';
    const authored = rawValue(owner, mode);
    // A text style that refers to another has that one's family.
    const style = rest.length > 0 ? wholeOf(authored) : undefined;
    if (style !== undefined) return familyAt([lookup(style), ...rest].join('.'), mode);
    const family = getAt(authored, rest.join('.'));
    const target = wholeOf(family);
    if (target !== undefined && isFamily(lookup(target))) return familyAt(lookup(target), mode);
    if (!Array.isArray(family)) return fontFamilyNames(system.resolveValue(path, mode) as string | string[]);
    return family.flatMap((entry) => {
      const to = wholeOf(entry);
      if (to !== undefined) return isFamily(lookup(to)) ? familyAt(lookup(to), mode) : [String(valueAt(lookup(to), mode))];
      const text = referencesIn(entry).reduce((t, r) => t.split(r.written).join(valueToCss(valueAt(lookup(r.to), mode))), entry);
      return entryNames(entry, literalText(text));
    });
  }

  /** The name at an index of a family, or `undefined` where the path is none. */
  function nameAt(path: string, mode: string | undefined): string | undefined {
    const [, list, index] = /^(.+)\.(\d+)$/.exec(path) ?? [];
    if (list === undefined) return undefined;
    try {
      return typeAt(list, mode) === 'fontFamily' ? familyAt(list, mode)[Number(index)] : undefined;
    } catch {
      return undefined; // the core says what is wrong with the path
    }
  }

  /** The members of a text style that `mode` leaves out, some other mode gives, and CSS has an initial value for. */
  function leftOut(lookup: string, mode: string | undefined): string[] {
    const members = (m: string | undefined) => {
      const token = system.getCollection(lookup.split('.')[0]) && system.resolveToken(lookup, m);
      return token?.$type === 'typography' ? Object.keys(token.$value).filter((name) => token.$value[name] !== undefined) : undefined;
    };
    const given = members(mode);
    if (!given) return [];
    const all = new Set(
      collectionOf(lookup)
        .getModes()
        .flatMap((m) => {
          try {
            return members(m) ?? [];
          } catch {
            return []; // a style broken in another mode is reported where that mode is written
          }
        }),
    );
    return [...all].filter((name) => !given.includes(name) && initialOf(name) !== undefined);
  }

  /** Whether `@toghen declare` gives this path a property of its own: a whole token, a typography one only as the `font` shorthand. */
  function declarable(path: string, mode: string | undefined): boolean {
    const type = system.resolveToken(path, mode)?.$type;
    return type !== undefined && (!BLOCK_TYPES.has(type) || typography === 'font');
  }

  /**
   * A value's CSS, where the type decides what the shape cannot: a cubicBezier
   * is a function, and under `typography: 'font'` a typography token is the
   * `font` shorthand.
   */
  function spell(path: string, mode: string | undefined, value: unknown): string {
    return spellAs(typeAt(path, mode), value);
  }

  function spellAs(type: string | undefined, value: unknown, font = typography === 'font'): string {
    if (type === 'cubicBezier') return cubicBezierToCss(value);
    if (type === 'fontFamily') return fontFamilyList(value);
    if (type === 'familyName') return fontFamilyList([value]);
    if (type === 'typography' && font) return fontShorthand(value);
    return valueToCss(value);
  }

  /**
   * The type at a lookup path: a token's, or a member's where `MEMBER_TYPES` knows it. One name of a family,
   * read by its index, is a `familyName`: spelled as a family is, and not split at a comma.
   */
  function typeAt(path: string, mode: string | undefined): string | undefined {
    const token = system.resolveToken(path, mode);
    if (token) return token.$type;
    const { owner, rest } = ownerOf(path);
    const type = system.resolveToken(owner, mode)?.$type;
    const typeOf = (at: string[]) => (at.length === 0 ? type : at.length === 1 ? MEMBER_TYPES[type ?? '']?.[at[0]] : undefined);
    return typeOf(rest) ?? (typeOf(rest.slice(0, -1)) === 'fontFamily' ? 'familyName' : undefined);
  }

  /**
   * The value at a lookup path with its references kept, each written as
   * `var(--<first hop>)`. The resolved value supplies the shape, and
   * `referencesOf` says which members were written as references. This is the
   * same overlay the Figma adapter makes for aliases and bindings.
   *
   * A path that walks through a reference continues in its target: in
   * `ds.button.shadow.0.color`, where `button.shadow` is `{elevation.raised}`,
   * the member lives in `elevation.raised`, and that is where its reference
   * is read. It stops at the first target with a property of its own for the
   * member, `var(--type-label-letter-spacing)`: one hop, as for a whole token.
   */
  function withVars(path: string, mode: string | undefined): unknown {
    const { owner, rest } = ownerOf(path);
    const refs = system.referencesOf(owner, mode);

    for (let k = 0; k < rest.length; k++) {
      const at = rest.slice(0, k).join('.');
      const through = refs.find((r) => r.at === at && !r.interpolated);
      if (!through) continue;
      const target = [through.to, ...rest.slice(k)].join('.');
      // A member the target has a property of its own for is that property: the first hop, as a whole token's is.
      const property = propertyOf(target, mode);
      return property ? `var(${property})` : withVars(target, mode);
    }

    const value = overlay(owner, mode, refs);
    // An index counts in the list as it is read: where the one written holds another list, or is one string, the name is read there.
    if (typeAt(path, mode) === 'familyName') {
      const written = getAt(value, rest.slice(0, -1).join('.'));
      if (!Array.isArray(written) || written.length !== familyAt(path.slice(0, path.lastIndexOf('.')), mode).length)
        return valueAt(path, mode);
    }
    return getAt(value, rest.join('.'));
  }

  /** A token's resolved value with each reference in it written as a `var()`. */
  function overlay(owner: string, mode: string | undefined, refs: TokenReference[]): unknown {
    const { $type, $value } = system.resolveToken(owner, mode)!;
    let value: unknown = structuredClone($value);

    // A family list is resolved with the names of each list it refers to in place: the list as authored has one place for each.
    const family = $type === 'typography' ? 'fontFamily' : '';
    const names = family || $type === 'fontFamily' ? getAt(rawValue(owner, mode), family) : undefined;
    if (refs.length > 0 && Array.isArray(names)) value = setAt(value, family, names.map(literalText));

    for (const ref of refs.filter((r) => !r.interpolated)) {
      value = setAt(value, ref.at, `var(${propertyName(ref.to)})`);
    }

    // An interpolated reference is part of a string, so it is rewritten in
    // the string as authored: `0 2px {color.shade}` → `0 2px var(--color-shade)`.
    const interpolated = refs.filter((r) => r.interpolated);
    if (interpolated.length > 0) {
      const raw = rawValue(owner, mode);
      for (const at of new Set(interpolated.map((r) => r.at))) {
        let text = getAt(raw, at) as string;
        for (const ref of interpolated.filter((r) => r.at === at)) {
          text = text.split(ref.written).join(`var(${propertyName(ref.to)})`);
        }
        // An authored doubled brace is the literal brace, as resolution writes it.
        const literal = literalText(text);
        value = setAt(value, at, Array.isArray(names) && at.startsWith(family) ? entryNames(getAt(raw, at), literal) : literal);
      }
    }
    return value;
  }

  /** The token's `$value` as authored, in the mode asked for. */
  function rawValue(owner: string, mode: string | undefined): unknown {
    const [name, ...tokenPath] = owner.split('.');
    const collection = system.getCollection(name)!;
    return collection.getToken(tokenPath.join('.'), mode ?? collection.getDefaultMode())!.$value;
  }

  /** Splits a lookup path into the token that owns it and the member path inside that token. */
  function ownerOf(path: string): { owner: string; rest: string[] } {
    const segments = path.split('.');
    const collection = system.getCollection(segments[0])!;
    const i = segments.findIndex((_, k) => k > 0 && collection.getNodeKind(segments.slice(1, k + 1).join('.')) === 'token');
    // Unreachable after resolveValue succeeded; kept so a change there fails loudly.
    if (i < 0) throw new PathNotFoundError(`No token owns "${path}".`);
    return { owner: segments.slice(0, i + 1).join('.'), rest: segments.slice(i + 1) };
  }

  /**
   * `@toghen declare path[, mode][ from base];` — one custom property per
   * token under a group (or one token), named by `propertyName` and written as
   * `toghen()` would write it.
   *
   * Named with a mode other than its base, it writes only the tokens that
   * vary between the two (see `varies`). The base is the context the rule
   * sits inside: the default mode unless `from` names another. CSS substitutes a `var()` where
   * the custom property is declared, not where it is used, so a context scoped
   * to a subtree must re-declare what depends on a changed token too, and its
   * written `var()` does not change. Comparing resolved values finds
   * those. See specs.md §Declaring a context.
   */
  function declare(
    atRule: Node,
    result: Result,
    path: string,
    rawMode: string | undefined,
    from: string | undefined,
    members: boolean,
  ): ChildProps[] | string {
    const where = ruleOf(
      atRule,
      `Cannot declare "${path}" here: custom properties are declarations, and declarations need a rule to live in. Put @toghen declare inside a rule.`,
    );
    if (where) return where;

    const collection = collectionOf(path);
    // Either spelling of a mode, its name or `modifier=context`, is one mode.
    // A mistyped base throws here: it would fail every comparison and quietly write every token.
    const mode = collection.modeNamed(rawMode ?? defaultMode ?? collection.getDefaultMode());
    const base = collection.modeNamed(from ?? defaultMode ?? collection.getDefaultMode());
    // With no `from` and the default mode, this is the root declaration: everything.
    const onlyChanged = from !== undefined || mode !== base;

    const written = declarations(atRule, result, path, mode, onlyChanged ? base : undefined, undefined, undefined, undefined, members);
    collisions(atRule, result, written);
    return written.length === 0 && !someToken(path, mode)
      ? `[@toghen/postcss] Cannot declare "${path}"${rawMode ? ` (mode: ${rawMode})` : ''}: it names no token.`
      : commented(written, path, mode, onlyChanged ? base : undefined);
  }

  /**
   * Reports two token paths that give one property name within one directive's
   * output. A name is not injective (`button.pad-x` and `button.pad.x` are both
   * `--button-pad-x`), and the later declaration wins in the sheet without a
   * word. Both are still written; a context block repeating a name for the same
   * path is the point of a block, and is not a collision.
   */
  function collisions(atRule: Node, result: Result, written: Written[]): void {
    const holders = new Map<string, string[]>();
    for (const { prop, who, chained } of written) {
      if (chained || who === undefined) continue;
      const held = holders.get(prop) ?? [];
      if (!held.includes(who)) holders.set(prop, [...held, who]);
    }
    for (const [prop, who] of holders) {
      if (who.length > 1) {
        report(
          atRule,
          result,
          `[@toghen/postcss] ${who.map((w) => `"${w}"`).join(' and ')} are both written as ${prop}, and the later declaration wins. Rename one of them, or give propertyName an injective rule.`,
        );
      }
    }
  }

  /**
   * A path as the core reads it: with exactly one collection, a path may leave out its collection (the core's
   * one-collection shorthand). A path the core cannot place is kept as written, for the error that names it.
   */
  function inCollection(path: string): string {
    try {
      return system.lookupPath(path);
    } catch {
      return path;
    }
  }

  /** The collection a lookup path starts with. */
  function collectionOf(path: string) {
    const name = path.split('.')[0];
    const collection = system.getCollection(name);
    if (!collection) throw new CollectionNotFoundError(`Collection '${name}' not found.`);
    return collection;
  }

  /** The token paths under a lookup path (a collection, a group or one token), lookup paths themselves. */
  function tokensUnder(path: string, mode: string): string[] {
    const collection = collectionOf(path);
    return collection.getAllPaths(mode, referencePath(path)).map((p) => `${collection.name}.${p}`);
  }

  function someToken(path: string, mode: string): boolean {
    return tokensUnder(path, mode).length > 0;
  }

  /**
   * The custom properties for the tokens under `path` in `mode`: all of them,
   * or, given a `base`, those that vary from it (see `varies`).
   */
  function declarations(
    atRule: Node,
    result: Result,
    path: string,
    mode: string,
    base: string | undefined,
    only?: (lookup: string) => boolean,
    chained?: (lookup: string) => Written[] | undefined,
    lookups = tokensUnder(path, mode),
    members = true,
  ): Written[] {
    const present = new Set(tokensUnder(path, mode));
    const onlyChanged = base !== undefined;
    // A token's own property is the more specific statement: it wins over a composite's member property of the same name.
    const owned = new Map([...present].filter((lookup) => declarable(lookup, mode)).map((lookup) => [propertyName(lookup), lookup]));

    return lookups.flatMap((lookup): Written[] => {
      // A chained token is written by `chained`, wherever it is (`[]` writes nothing); a hole can leave it out of this mode.
      const chain = chained?.(lookup);
      if (!chain && !present.has(lookup)) return [];
      const token = present.has(lookup) ? system.resolveToken(lookup, mode) : undefined;
      // The token's own property, unless it is a block: that is several properties and has no custom-property form
      // (its mixin writes the members), except as the `font` shorthand. Then the members that have a property of their own.
      const tuples: [string, string, string?][] = [];
      if (!chain && token && (!BLOCK_TYPES.has(token.$type ?? '') || typography === 'font'))
        tuples.push([propertyName(lookup), lookup, lookup]);
      // A typography token's members are the properties the shorthand cannot carry, so they are written beside it.
      if (token && (members || token.$type === 'typography'))
        tuples.push(...memberProperties(lookup, mode).map((m): [string, string] => [propertyName(`${lookup}.${m}`), `${lookup}.${m}`]));
      return [
        ...(chain ?? []),
        ...tuples
          .filter(([prop, member, own]) => {
            const holder = own === undefined ? owned.get(prop) : undefined;
            if (own === undefined && token?.$type === 'typography' && !isProperty(cssIdentifier(member.slice(lookup.length + 1)))) {
              reportOnce(
                atRule,
                result,
                `[@toghen/postcss] "${member}" is written as "${cssIdentifier(member.slice(lookup.length + 1))}", which is not a CSS property mdn-data knows. It is written anyway: the data may lag CSS.`,
              );
            }
            if (holder !== undefined) {
              reportOnce(
                atRule,
                result,
                `[@toghen/postcss] "${lookup}" declares its member "${member.slice(lookup.length + 1)}" as ${prop}, which is also the property of the token "${holder}". The token wins; the member property is not written.`,
              );
            }
            return holder === undefined;
          })
          .filter(([, member]) => (!onlyChanged || varies(member, mode, base!) || strays(member, base!, mode)) && (!only || only(member)))
          .map(([prop, member, token]) => ({
            prop,
            value: declared(atRule, result, member, mode),
            token,
            who: member,
          })),
      ];
    });
  }

  /**
   * The members of a token that get a custom property of their own, beside its. A composite's members that have
   * a longhand (`--card-border-width`); under `typography: 'block'` those of a typography token; under
   * `'font'` the ones the `font` shorthand cannot carry. Those of a text style are the same in every context: one that
   * leaves a member out gives it its initial value. A shadow's have none: there is no longhand to read them.
   * What reads go by: under `composites: 'shorthand'` a composite's have none, whatever a directive's form wrote.
   */
  function declaredMembers(lookup: string, mode: string | undefined): string[] {
    return composites === 'shorthand' && system.resolveToken(lookup, mode)?.$type !== 'typography' ? [] : memberProperties(lookup, mode);
  }

  /**
   * The members of a text style that its group applies. One that the style leaves out, and only another context gives, is not
   * among them where the group has a token of its own for it, such as a `letterSpacing` beside a `font`: that token says it.
   */
  function applied(lookup: string, mode: string | undefined): string[] {
    const members = declaredMembers(lookup, mode);
    const out = leftOut(lookup, mode);
    const [, at, key] = /^[^.]*\.?(.*)\.([^.]*)$/.exec(lookup) ?? [];
    if (out.length === 0 || at === undefined || !isProperty(cssIdentifier(key))) return members;
    const beside = collectionOf(lookup)
      .childrenOf(at, mode ?? collectionOf(lookup).getDefaultMode())
      .flatMap((c) => (c.kind === 'token' ? [cssIdentifier(c.key)] : []));
    return members.filter((m) => !(out.includes(m) && beside.includes(cssIdentifier(m))));
  }

  /** The members a directive may give a property of their own, whichever form it is written in. */
  function memberProperties(lookup: string, mode: string | undefined): string[] {
    const token = system.resolveToken(lookup, mode);
    if (!token) return [];
    const members = longhands(lookup, mode).map(({ member }) => member);
    if (token.$type !== 'typography') return members;
    return [...members, ...leftOut(lookup, mode)].filter((m) => typography === 'block' || !FONT_MEMBERS.has(m));
  }

  /** The members of a composite token that are written at a longhand, with the property each goes to. */
  function longhands(lookup: string, mode: string | undefined): { member: string; property: string }[] {
    const token = system.resolveToken(lookup, mode);
    const value = token?.$value;
    if (!token || value === null || typeof value !== 'object' || Array.isArray(value)) return [];
    const key = lookup.split('.').pop()!;
    return Object.keys(value).flatMap((member) => {
      const property = value[member] === undefined ? undefined : longhandOf(key, token.$type, member);
      return property ? [{ member, property }] : [];
    });
  }

  /**
   * The declarations as nodes, each preceded, under `descriptions: 'comment'`,
   * by the descriptions it is the first to need: those of the groups it is
   * the first declaration of, at or below `path`, outermost first, then its
   * token's. Given a `base`, only descriptions that differ from the base's.
   */
  function commented(written: Written[], path: string, mode: string, base: string | undefined): ChildProps[] {
    if (descriptions !== 'comment') return written.map(({ prop, value }) => ({ prop, value }));

    const collection = collectionOf(path);
    const scope = path.split('.').length - 1;
    const described = new Set<string>();
    const out: ChildProps[] = [];
    const say = (text: unknown, before: unknown) => {
      if (typeof text === 'string' && text !== '' && text !== before) out.push(comment(text));
    };

    for (const { prop, value, token, groupsOf = token } of written) {
      if (groupsOf) {
        const parts = groupsOf.split('.').slice(1);
        for (let i = Math.max(scope, 1); i < parts.length; i++) {
          const group = parts.slice(0, i).join('.');
          if (described.has(group)) continue;
          described.add(group);
          say(
            collection.getGroupAttribute(group, '$description', mode),
            base === undefined ? undefined : collection.getGroupAttribute(group, '$description', base),
          );
        }
      }
      if (token) {
        const tokenPath = token.split('.').slice(1).join('.');
        say(
          collection.getToken(tokenPath, mode)?.$description,
          base === undefined ? undefined : collection.getToken(tokenPath, base)?.$description,
        );
      }
      out.push({ prop, value });
    }
    return out;
  }

  /**
   * `@toghen contexts path;` — the defaults under the root selector, then one
   * block per context that is not a default, under the selector its modifier
   * gives it, holding the tokens that differ from the defaults. Blocks follow
   * resolution order, so where two apply the later wins, as in the resolver.
   * See specs.md §Writing every context.
   */
  function contexts(atRule: Node, result: Result, path: string, members: boolean): ChildProps[] | string {
    let parent = atRule.parent;
    while (parent && parent.type !== 'rule') parent = parent.parent;
    if (parent)
      return `[@toghen/postcss] Cannot write the contexts of "${path}" inside a rule: they are rules themselves. Put @toghen contexts at the top of the stylesheet.`;

    const collection = collectionOf(path);
    if (bind === 'chain' && !collection.resolver) {
      return `[@toghen/postcss] Cannot write chains for "${path}": collection '${collection.name}' was not built from a resolver document, so it cannot say which modifier a token falls through to. Build it with resolveContextsToDesignSystem(), or leave out bind: 'chain'.`;
    }
    // In the order modifiers win (lib's precedence order), so a later block or layer wins in the cascade as the
    // later modifier does in the resolver; none for a collection built by hand.
    const modifiers = collection.resolver?.getModifiers('precedence') ?? [];
    const defaults = collection.getDefaultMode();
    if (!someToken(path, defaults)) return `[@toghen/postcss] Cannot write the contexts of "${path}": it names no token.`;

    // Inside a named layer the blocks go in sublayers, in resolution order; anywhere else, flat.
    const layered = enclosingLayers(atRule).length > 0;
    if (layered && modifiers.some((m) => m.name === 'defaults')) {
      return `[@toghen/postcss] Cannot write the contexts of "${path}" in a layer: modifier 'defaults' collides with the layer of the defaults.`;
    }
    const sublayer = (name: string, nodes: ChildProps[]): ChildProps[] =>
      layered && nodes.length > 0 ? [{ name: 'layer', params: name, nodes, raws: { between: ' ' } }] : nodes;

    // CSS keeps a layer's first order statement, so a second that differs would be ignored without a word.
    // One that is the same changes nothing, and is written again, so each directive's output stands alone.
    const order = ['defaults', ...modifiers.map((m) => layerName(m.name))].join(', ');
    const layer = enclosingLayers(atRule).join('.');
    const root = raw(atRule.root());
    const layerOrders = orders.get(root) ?? new Map<string, string>();
    const before = layerOrders.get(layer);
    if (layered && before !== undefined && before !== order) {
      return `[@toghen/postcss] Cannot write the contexts of "${path}" in layer '${layer}': its order would be "${order}", and the layer already has "${before}". CSS keeps the first order statement of a layer. Put the collections in different layers, or give them the same modifiers in the same order.`;
    }
    const written = modifiers.find((m) => getLightDark(m));
    if (bind === 'chain' && written) {
      return `[@toghen/postcss] Cannot chain modifier '${written.name}': it is written with light-dark(), which has no blocks to chain. Leave out bind: 'chain', or spell the modifier with a selector or an at-rule.`;
    }
    const plan =
      bind === 'chain' && modifiers.length > 0
        ? chains(atRule, result, path, collection, modifiers, [
            defaults,
            ...modifiers.flatMap((m) => m.contexts.map((c) => collection.modeNamed(`${m.name}=${c}`))),
          ])
        : undefined;
    if (typeof plan === 'string') return plan;

    // The statement sets its own spacing: left to PostCSS it takes the neighbours', and `defaults, theme ;` results.
    const blocks: ChildProps[] = layered ? [{ name: 'layer', params: order, raws: { afterName: ' ', between: '' } }] : [];
    const inDefaults =
      plan && declarations(atRule, result, path, defaults, undefined, undefined, (lookup) => plan.write(lookup), plan.lookups, members);
    const flagged = plan?.flags() ?? [];
    let inRoot = inDefaults
      ? [...flagged, ...inDefaults]
      : declarations(atRule, result, path, defaults, undefined, undefined, undefined, undefined, members);

    // A modifier written with light-dark() has no blocks: each token it varies is one pair in the defaults.
    const paired = new Map<string, string>();
    const introductions: ChildProps[] = [];
    const unpairedRoot = inRoot;
    const accepted: { name: string; pair: { light: string; dark: string } }[] = [];
    // The modifiers refused whole, which write nothing.
    const refused = new Set<string>();
    // What a modifier writes for a property, by context: `givenBack` asks what is left of it where another applies too.
    const texts: Texts = new Map();
    const note = (modifier: string, context: string, written: Written[]) => {
      for (const { prop, value } of written) {
        const said = texts.get(prop) ?? new Map<string, Map<string, string>>();
        said.set(modifier, (said.get(modifier) ?? new Map<string, string>()).set(context, value));
        texts.set(prop, said);
      }
    };
    for (const modifier of modifiers) {
      const pair = getLightDark(modifier);
      if (!pair) continue;
      const [lightMode, darkMode] = [pair.light, pair.dark].map((c) => collection.modeNamed(`${modifier.name}=${c}`));
      const [lit, dim] = [lightMode, darkMode].map((mode) =>
        declarations(atRule, result, path, mode, undefined, (lookup) => varies(lookup, lightMode, darkMode), undefined, undefined, members),
      );
      // Varied by the text written, not the resolved value: under references: 'var' a shadow reading a themed colour is the same in both.
      const dark = dim.filter((d) => lit.some((l) => l.prop === d.prop && l.value !== d.value));
      const light = lit.filter((l) => dark.some((d) => d.prop === l.prop));
      const other = light.find((w) => system.resolveToken(w.token ?? w.who!, lightMode)?.$type !== 'color');
      if (other) {
        const lookup = other.token ?? other.who!;
        // A member is named by the type of the token it belongs to: lib gives a member no type of its own.
        const { owner } = ownerOf(lookup);
        const type = system.resolveToken(owner, lightMode)?.$type ?? 'value';
        report(
          atRule,
          result,
          `[@toghen/postcss] Cannot write modifier '${modifier.name}' with light-dark(): '${lookup}' is a ${owner === lookup ? type : `${type} member`}, and light-dark() takes only colours. Write the modifier with a selector or an at-rule, or vary only colours in it.`,
        );
        refused.add(modifier.name);
        continue;
      }
      // A token with a value on one side only has no pair. On the default's side it is in the defaults, as a block would leave it; on the other it would be lost.
      const lost = new Map<string, string>();
      for (const [side, context] of [
        [lit, pair.light],
        [dim, pair.dark],
      ] as const) {
        for (const w of side) if (!inRoot.some((r) => r.prop === w.prop)) lost.set(ownerOf(w.who!).owner, context);
      }
      for (const [lookup, context] of lost) {
        report(
          atRule,
          result,
          `[@toghen/postcss] Cannot write '${lookup}' with light-dark() for modifier '${modifier.name}': it has a value in context '${context}' only, and light-dark() takes one for each side. Give it a value in '${context === pair.light ? pair.dark : pair.light}' too, or write the modifier with a selector or an at-rule.`,
        );
      }
      accepted.push({ name: modifier.name, pair });
      note(modifier.name, pair.light, light);
      note(modifier.name, pair.dark, dark);
      for (const w of light) paired.set(w.prop, modifier.name);
      inRoot = inRoot.map((w) => {
        const l = light.find((x) => x.prop === w.prop);
        const d = dark.find((x) => x.prop === w.prop);
        return l && d ? { ...w, value: `light-dark(${l.value}, ${d.value})` } : w;
      });
      if (descriptions === 'comment' && modifier.description && light.length > 0) introductions.push(comment(modifier.description));
    }
    // One color-scheme moves them all, so with several a pair is every one of them light and every one dark. This build has
    // no mode for that, so the resolver makes one with the two.
    // ponytail: a token added by hand to the collection is not in it, and keeps its value in the defaults.
    if (accepted.length > 1) {
      const resolver = collection.resolver!;
      const sides = (['light', 'dark'] as const).map((side) => Object.fromEntries(accepted.map(({ name, pair }) => [name, pair[side]])));
      const [lightMode, darkMode] = sides.map((side) => resolver.getModeName(side));
      const whole = system;
      system = resolver.resolveContextsToDesignSystem(sides, undefined, collection.name);
      try {
        const only = (lookup: string) =>
          paired.has(propertyName(lookup)) ||
          (system.resolveToken(lookup, lightMode)?.$type === 'color' && varies(lookup, lightMode, darkMode));
        const [lit, dim] = [lightMode, darkMode].map((mode) =>
          declarations(atRule, result, path, mode, undefined, only, undefined, undefined, members),
        );
        for (const { name, pair } of accepted) {
          note(name, pair.light, lit);
          note(name, pair.dark, dim);
        }
        inRoot = unpairedRoot.map((w) => {
          const [l, d] = [lit, dim].map((side) => side.find((x) => x.prop === w.prop));
          if (!l || !d) return w;
          if (l.value === d.value) {
            paired.delete(w.prop);
            return { ...w, value: l.value };
          }
          if (!paired.has(w.prop)) paired.set(w.prop, accepted[accepted.length - 1].name);
          return { ...w, value: `light-dark(${l.value}, ${d.value})` };
        });
      } finally {
        system = whole;
      }
    }
    const everything: Written[] = [...inRoot];
    // A pair is not registered: a registered <color> computes light-dark() where it is declared, so a subtree's color-scheme would not switch it.
    const unpaired = inRoot.filter((w) => !paired.has(w.prop));
    blocks.push(...registrations(unpaired, defaults));
    blocks.push(
      ...sublayer('defaults', [
        { selector: rootSelector, nodes: [...introductions, ...commented(inRoot, path, defaults, undefined)], raws: { between: ' ' } },
      ]),
    );
    const changedBy = new Map<string, string[]>();
    // The tokens a modifier varies: not the same CSS in all its contexts, the others at their defaults. Each context is
    // compared with every other: `varies` can hold between two that both match the first.
    // With chains and `var()`, a token is in the blocks of every modifier it depends on, which the comparison can miss.
    const variedBy = (modifier: ModeModifier, lookup: string) => {
      const depends = references === 'var' ? plan?.dependsOn(lookup) : undefined;
      if (depends) return depends.includes(modifier.name);
      const modes = modifier.contexts.map((context) => collection.modeNamed(`${modifier.name}=${context}`));
      return modes.some((m, i) => modes.slice(0, i).some((n) => varies(lookup, m, n)));
    };
    const reads =
      collection.resolver &&
      reading(
        collection,
        modifiers.filter((m) => !refused.has(m.name)),
      );
    // The members the text of the defaults shows wrong in a context, that no block writes, and why.
    const strayed = new Map<string, string>();
    // And those that the block of a context does write for that reason, each with the modifiers.
    const mended: Mended = new Map();
    const stray = (lookup: string, modifier: ModeModifier, context: string, why: string, out = writeOut(reads!.lightDark)) => {
      const prop = propertyName(lookup);
      if (!strayed.has(prop))
        strayed.set(
          prop,
          `[@toghen/postcss] ${prop} is wrong in context '${context}' of '${modifier.name}'. It comes from a composite that has no property for it, has the value by default there, and is written with a token that changes there. No line repairs it: ${why}. ${out}, or declare it yourself.`,
        );
    };
    /**
     * Whether a context's block holds a member that its modifier does not vary, since the text of the defaults shows another
     * value there. Not where the line would take a value away that is right beside a context of another modifier.
     * ponytail: pairs of modifiers only, as in `givenBack`.
     */
    const repaired = (lookup: string, modifier: ModeModifier, context: string) => {
      const mode = collection.modeNamed(`${modifier.name}=${context}`);
      if (!strays(lookup, defaults, mode)) return false;
      const { input, spelled, textOf, stands } = reads!;
      const line = textOf(lookup, mode)!;
      const harmed = modifiers.find((other) => {
        if (other === modifier || refused.has(other.name)) return false;
        // One written with light-dark() has no line for a member: the text of the defaults follows its pairs.
        const writes = !getLightDark(other) && variedBy(other, lookup);
        const later = writes && modifiers.indexOf(other) > modifiers.indexOf(modifier);
        const wrong = spelled(other).some((c) => {
          const from = writes ? collection.modeNamed(`${other.name}=${c}`) : defaults;
          const both = { ...input(modifier, context), ...input(other, c) };
          const shown = textOf(lookup, from);
          if (shown === undefined) return false;
          return later ? !stands(shown, lookup, from, both) : stands(shown, lookup, from, both) && !stands(line, lookup, mode, both);
        });
        // A later line wins over this one, so this one harms nothing. Without the chain `givenBack` says where that is wrong.
        if (later && wrong && plan) stray(lookup, modifier, context, `where '${other.name}' writes it too, its later line wins`);
        return wrong && !later;
      });
      const prop = propertyName(lookup);
      if (!harmed) mended.set(prop, (mended.get(prop) ?? new Set()).add(modifier.name));
      else stray(lookup, modifier, context, `where '${harmed.name}' applies too, it would take a right value away`);
      return !harmed;
    };

    for (const modifier of modifiers) {
      // Written with light-dark(): no blocks, no sublayer, and no spelling to ask for (its pairs are in the defaults).
      if (getLightDark(modifier)) continue;
      const varied = (lookup: string) => variedBy(modifier, lookup);
      let introduced = false;
      const own: ChildProps[] = [];
      // One spelling for two contexts: with the default, it names the other one, and the default
      // keeps no block (its values are the defaults'); between two non-defaults, it is a mistake.
      const spellingOf = (context: string) => {
        const s = getContextSelector(modifier, context);
        return s && `${s.selector ?? ''}\0${s.atRule ?? ''}`;
      };
      const others = modifier.contexts.filter((c) => c !== modifier.default);
      const clash = others.find((c, i) => spellingOf(c) && others.slice(0, i).some((o) => spellingOf(o) === spellingOf(c)));
      if (clash) {
        const first = others.find((o) => spellingOf(o) === spellingOf(clash))!;
        report(
          atRule,
          result,
          `[@toghen/postcss] Cannot write the contexts of modifier '${modifier.name}': contexts '${first}' and '${clash}' have the same CSS spelling, so neither block could be told from the other. Give each its own selector or at-rule.`,
        );
        refused.add(modifier.name);
        continue;
      }
      for (const context of modifier.contexts) {
        if (context === modifier.default && spellingOf(context) && others.some((o) => spellingOf(o) === spellingOf(context))) continue;
        const spelling = getContextSelector(modifier, context);
        if (!spelling) {
          // A default with no spelling needs no block: the defaults hold its values.
          if (context !== modifier.default) {
            report(
              atRule,
              result,
              `[@toghen/postcss] Cannot write context '${context}' of modifier '${modifier.name}': the resolver document gives it no CSS selector. Add $extensions["com.toghen"].css to the modifier.`,
            );
          }
          continue;
        }
        const mode = collection.modeNamed(`${modifier.name}=${context}`);
        const written = declarations(
          atRule,
          result,
          path,
          mode,
          undefined,
          (lookup) => varied(lookup) || repaired(lookup, modifier, context),
          plan && ((lookup) => plan.write(lookup, modifier.name, context)),
          plan?.lookups,
          members,
        );
        if (written.length === 0) continue;
        // ponytail: one pair per token, so a second modifier's block would replace it with a plain value; a pair per block would lift this.
        for (const w of written) {
          const by = paired.get(w.prop);
          if (by)
            reportOnce(
              atRule,
              result,
              `[@toghen/postcss] Cannot write modifier '${modifier.name}' beside '${by}': both vary '${w.who ?? w.token}', and the block of '${modifier.name}' would replace the light-dark() pair of '${by}' with a plain value. Spell one of them with a selector or an at-rule, or vary different tokens in each.`,
            );
        }
        everything.push(...written);
        note(modifier.name, context, written);
        if (plan) written.unshift(...plan.flags(modifier.name, context));
        for (const { prop, token, chained } of written) {
          if (!chained && !(token && plan?.early.has(token)))
            changedBy.set(prop, [...new Set([...(changedBy.get(prop) ?? []), modifier.name])]);
        }

        if (!introduced && descriptions === 'comment' && modifier.description) own.push(comment(modifier.description));
        introduced = true;
        const rule = {
          selector: spelling.selector ?? rootSelector,
          nodes: commented(written, path, mode, defaults),
          raws: { between: ' ' },
        };
        const [, name, params = ''] = AT_RULE.exec(spelling.atRule ?? '') ?? [];
        own.push(name ? { name, params, nodes: [rule] } : rule);
      }
      blocks.push(...sublayer(layerName(modifier.name), own));
    }

    // Resolved values are fixed per block: where two modifiers' blocks apply
    // at once, the later one's value wins whole. That is right only if the
    // token does not depend on both. With `var()`, the browser combines them.
    if (references === 'resolve') {
      for (const [prop, by] of changedBy) {
        if (by.length > 1) {
          atRule.warn(
            result,
            `[@toghen/postcss] ${prop} changes under ${by.map((m) => `'${m}'`).join(' and ')}. Written as resolved values, the later block wins where both apply, which is right only if its value does not depend on both. Use references: 'var', or declare the combination yourself.`,
          );
        }
      }
    }
    for (const { name, pair } of accepted) {
      const modifier = modifiers.find((m) => m.name === name)!;
      for (const { who } of inRoot)
        for (const context of [pair.light, pair.dark])
          if (who && strays(who, defaults, collection.modeNamed(`${name}=${context}`)))
            stray(who, modifier, context, 'light-dark() takes no member', WRITE_OUT);
    }
    for (const message of strayed.values()) atRule.warn(result, message);
    if (!plan && collection.resolver) {
      const writing = modifiers.filter((m) => !refused.has(m.name));
      const { back, eased, over, alone, none, held, followed } = givenBack(
        collection,
        writing,
        everything,
        texts,
        reads!,
        new Set(strayed.keys()),
        mended,
      );
      for (const message of back) report(atRule, result, message);
      for (const message of [...eased, ...over, ...alone, ...none, ...held, ...followed]) atRule.warn(result, message);
    }
    collisions(atRule, result, everything);
    if (layered) orders.set(root, layerOrders.set(layer, order));
    return blocks;
  }

  /** What the comparisons of `contexts` with the resolver ask: the value of a token or a text under an input. */
  function reading(collection: Collection, modifiers: ModeModifier[]) {
    const resolver = collection.resolver!;
    const lightDark = modifiers.filter((m) => getLightDark(m));
    // One color-scheme sets every modifier written with light-dark(): each is on the side of the one asked for.
    const input = (m: ModeModifier, context: string): Record<string, string> => {
      const pair = getLightDark(m);
      if (!pair) return { [m.name]: context };
      const side = context === pair.light ? 'light' : 'dark';
      return Object.fromEntries(lightDark.map((other) => [other.name, getLightDark(other)![side]]));
    };
    // The contexts of a modifier that something is written for.
    const spelled = (m: ModeModifier) => m.contexts.filter((context) => getLightDark(m) || getContextSelector(m, context));
    // The type of a token or a member in the first context that has one: a token with no value by default has none there.
    const types = new Map<string, string | undefined>();
    const typeOf = (lookup: string) => {
      if (types.has(lookup)) return types.get(lookup);
      let type: string | undefined;
      for (const mode of [collection.getDefaultMode(), ...collection.getModes()]) {
        try {
          type ??= typeAt(lookup, mode);
        } catch {
          // a token broken in another mode is reported where that mode is written
        }
      }
      types.set(lookup, type);
      return type;
    };
    /** The CSS of a token or a member under an input, or `undefined`: no value there, or none CSS can write. */
    const at = (lookup: string, under: Record<string, string>) => {
      try {
        const { owner, rest } = ownerOf(lookup);
        const value = getAt(resolver.valueAt(referencePath(owner), under), rest.join('.'));
        const member = typeOf(owner) === 'typography' && rest.length === 1 ? initialOf(rest[0]) : undefined;
        return spellAs(typeOf(lookup), value ?? member);
      } catch {
        return undefined;
      }
    };
    let named: Map<string, string> | undefined;
    const lookupOf = (prop: string) => {
      named ??= new Map(
        tokensUnder(collection.name, collection.getDefaultMode()).flatMap((lookup) =>
          ['', ...declaredMembers(lookup, undefined).map((m) => `.${m}`)].map((m) => [propertyName(lookup + m), lookup + m] as const),
        ),
      );
      return named.get(prop);
    };
    const textOf = (lookup: string, mode: string) => {
      try {
        return write(lookup, mode);
      } catch {
        return undefined;
      }
    };
    // The system of an input, built once for all that is asked of it.
    const togethers = new Map<string, DesignSystem>();
    /** Whether a text written for `who` in `mode` is its value where an input applies: each `var()` is read there. */
    const stands = (text: string, who: string, mode: string, under: Record<string, string>) => {
      const wanted = at(who, under);
      const read = text.replace(/var\((--[^(),\s]+)\)/g, (whole, prop: string) => {
        const lookup = lookupOf(prop);
        // One with no value there is written by no block, so its value by default stays.
        return (lookup && (at(lookup, under) ?? at(lookup, {}))) ?? whole;
      });
      // A value the core cannot give is nothing to compare with.
      if (read === wanted || wanted === undefined) return true;
      // The core leaves the names of a list that `familyAt` reads apart as one, so they are compared without their quotes.
      if (/^(?:fontFamily|typography)$/.test(typeOf(who) ?? '') && read.replaceAll('"', '') === wanted.replaceAll('"', '')) return true;
      // The core leaves the calc() of a number as text; as a line height, which may be a number, it computes it.
      if (typeOf(who) === 'number') {
        try {
          return normalizeLineHeight(read).value === normalizeLineHeight(wanted).value;
        } catch {
          return false;
        }
      }
      // Under 'resolve' the text is a value already, and follows nothing.
      if (references !== 'var' || !/\b(?:var|calc|min|max|clamp|round|color-mix)\(/.test(text)) return false;
      // The browser computes this one, and so does the core: the value as authored is asked of it, as a token of the two together.
      try {
        const { rest } = ownerOf(who);
        const owner = writtenFrom(who, mode).at(-1)!;
        const { $type, $value } = collection.getToken(referencePath(owner), mode)!;
        const name = resolver.getModeName(under);
        const both = togethers.get(name) ?? resolver.resolveContextsToDesignSystem([under], undefined, collection.name);
        togethers.set(name, both);
        const probe = `${referencePath(owner)} as it stands in ${mode}`;
        both.getCollection(collection.name)!.setToken(probe, new DesignToken($value, $type!));
        const value = both.resolveToken(`${collection.name}.${probe}`, name)!.$value;
        return spellAs(typeOf(who), getAt(value, rest.join('.'))) === wanted;
      } catch {
        return false;
      }
    };
    return { lightDark, input, spelled, typeOf, at, textOf, stands };
  }

  /**
   * The sentences for what one modifier changes and a second gives back as it is by default. The blocks of the second leave
   * such a token out, as they do any it does not vary, so where both apply the text of the first stays. The resolver says
   * what the two give together, for each property written and each pair of modifiers, and it is compared with what that
   * text is there: under 'var' it follows what it refers to. `modifiers` are in the order they win in.
   * And `over`, under 'var': the sentences for a line of a later block that wins over an earlier one with a value the two
   * together do not have. And `alone`: those for what neither modifier changes alone and the two change together, which no
   * block of theirs writes. And `none`: those for a context in which a token has no value, where a second modifier gives it
   * one: no block writes it there, and the text of the defaults or of the second modifier's block stays. And `held`, under
   * 'var': those for a member that one takes from a composite with no property for it, and the other changes there.
   * And `followed`, under 'var': those for such a member where the one that writes it points nothing, and the other gives it
   * back by what it says of a composite on the way. And `eased`: those of `back` for a line that only `repaired` wrote. They
   * never stop a build: the value was wrong before that line too, and `alone` said it with a warning. `strayed` are the
   * properties that have a sentence already, and `mended` those with a line of `repaired`: a token for the member alone is no
   * way out there.
   * ponytail: pairs of modifiers only; what takes three to show is not reported.
   */
  function givenBack(
    collection: Collection,
    modifiers: ModeModifier[],
    everything: Written[],
    texts: Texts,
    reads: ReturnType<typeof reading>,
    strayed: Set<string>,
    mended: Mended,
  ): { back: string[]; eased: string[]; over: string[]; alone: string[]; none: string[]; held: string[]; followed: string[] } {
    const resolver = collection.resolver!;
    const { lightDark, input, spelled, typeOf, at, textOf, stands } = reads;
    type Found = Map<string, { props: string[]; first: string; second: string; advice: string }>;
    const [found, eased, over, alone, none, held, followed]: Found[] = Array.from({ length: 7 }, () => new Map());
    const tell = (all: Found, prop: string, owner: string, first: string, second: string, advice: string) => {
      // All but `found` have one sentence for a token and a pair: its members come last, and theirs is the advice that holds for all.
      const key = [owner, first, second, all === found ? advice : ''].join('\0');
      const known = all.get(key);
      if (known) {
        known.props.push(prop);
        known.advice = advice;
      } else all.set(key, { props: [prop], first, second, advice });
    };
    for (const [prop, who] of new Map(everything.map((w) => [w.prop, w.who]))) {
      const said = texts.get(prop);
      if (who === undefined) continue;
      const { owner, rest } = ownerOf(who);
      let on: ReturnType<typeof resolver.dependsOn>;
      let chain: TokenContexts['chains']['$value'];
      try {
        on = resolver.dependsOn(referencePath(owner));
        chain = resolver.contextsOf(referencePath(owner)).chains.$value;
      } catch (err) {
        // Not a token of the resolver's document (one added by hand): nothing to say about it.
        if (err instanceof PathNotFoundError) continue;
        throw err;
      }
      const links = chain?.links ?? [];
      const depends = [...on.direct, ...on.through];
      const type = typeOf(who);
      const usual = at(who, {});
      const standsWith = (text: string, m: ModeModifier, context: string, other: ModeModifier, second: string) =>
        stands(text, who, collection.modeNamed(`${m.name}=${context}`), { ...input(m, context), ...input(other, second) });
      /** Whether the text that stands in one modifier's context is right where a context of another applies too. */
      const right = (text: string, m: ModeModifier, context: string, other: ModeModifier, second: string) => {
        if (references === 'var') {
          // What the later of the two gives itself.
          const step = links.find((link) => link.modifier === m.name)?.steps[context];
          if (modifiers.indexOf(m) > modifiers.indexOf(other) && step && 'value' in step && !step.base) return true;
        }
        return standsWith(text, m, context, other, second);
      };
      /**
       * Tells of a member that the block of `m` takes from a composite with no property for it, where a context of `other`
       * makes it wrong: `held` where `m` points a token on the way to that composite, and `followed` where it does not.
       */
      const tellHeld = (m: ModeModifier, other: ModeModifier, contexts: string[]) => {
        const wrong = [...said!.get(m.name)!].flatMap(([context, text]) => {
          const way = writtenFrom(who, collection.modeNamed(`${m.name}=${context}`)).slice(0, -1);
          return way.length > 0 && contexts.some((second) => !standsWith(text, m, context, other, second)) ? [way] : [];
        });
        if (wrong.length === 0) return;
        // `m` gives a token that points on; where it only changes the last one, it points nothing at a composite.
        const points = wrong.flat().some((token) => resolver.dependsOn(referencePath(token)).direct.includes(m.name));
        tell(points ? held : followed, prop, owner, m.name, other.name, '');
      };
      // Under 'resolve' the chain is refused where a value refers to a token that a modifier changes: see `chains`.
      const refers = () =>
        [chain?.base, ...links.flatMap((link) => Object.values(link.steps).map((step) => ('value' in step ? step.value : undefined)))]
          .flatMap((value) => referencesIn(value))
          .some(({ to }) => Object.values(resolver.dependsOn(referencePath(ownerOf(`${collection.name}.${to}`).owner))).flat().length > 0);
      // One modifier written with light-dark() refuses the chain for all of them.
      const advice = mended.has(prop)
        ? writeOut(lightDark)
        : rest.length > 0 || BLOCK_TYPES.has(type ?? '')
          ? "bind: 'chain' does not chain a text style or a member: give the member a token of its own"
          : lightDark.length > 0
            ? "Spell the modifiers with a selector or an at-rule and use bind: 'chain'"
            : references === 'resolve' && refers()
              ? "Use references: 'var' with bind: 'chain'"
              : "Use bind: 'chain'";
      // The text of the defaults, where neither of two modifiers has a line for it.
      const mode = collection.getDefaultMode();
      const plain = textOf(who, mode);
      // The contexts in which it has a value with the others at their defaults, or has none. One a set gives a value always has one.
      const lineless = (m: ModeModifier) => spelled(m).filter((c) => !said?.get(m.name)?.has(c));
      const given = (m: ModeModifier, has = true) =>
        (has ? lineless(m) : spelled(m)).filter((c) => (chain?.base !== undefined || at(who, input(m, c)) !== undefined) === has);
      for (const m of plain === undefined ? [] : modifiers.filter((m) => depends.includes(m.name))) {
        for (const context of given(m, false)) {
          for (const other of modifiers) {
            if (other === m || !depends.includes(other.name) || (getLightDark(m) && getLightDark(other))) continue;
            const wrong = spelled(other).some((c) => {
              const text = said?.get(other.name)?.get(c);
              const [stays, from] = text === undefined ? [plain!, mode] : [text, collection.modeNamed(`${other.name}=${c}`)];
              return !stands(stays, who, from, { ...input(m, context), ...input(other, c) });
            });
            if (wrong) tell(none, prop, owner, `context '${context}' of '${m.name}'`, other.name, advice);
          }
        }
      }
      const able = modifiers.filter((m) => lineless(m).length > 0 && depends.includes(m.name));
      for (const [i, second] of able.entries()) {
        for (const first of able.slice(0, i)) {
          if (plain === undefined || (getLightDark(first) && getLightDark(second))) continue;
          const wrong = given(first).some((a) =>
            given(second).some((b) => !stands(plain, who, mode, { ...input(first, a), ...input(second, b) })),
          );
          if (wrong) tell(alone, prop, owner, first.name, second.name, advice);
        }
      }
      if (!said) continue;
      for (const silent of modifiers) {
        const back = lineless(silent);
        if (back.length === 0 || !depends.includes(silent.name)) continue;
        if (back.some((context) => at(who, input(silent, context)) !== usual)) continue;
        for (const writer of modifiers) {
          if (writer === silent || !said.has(writer.name) || !depends.includes(writer.name)) continue;
          if (getLightDark(writer) && getLightDark(silent)) continue; // taken together already
          // Under 'var' a block writes the text, which follows what it refers to: only what the modifier itself gives is lost.
          const lost =
            (references === 'resolve' || on.direct.includes(silent.name)) &&
            [...said.get(writer.name)!].some(([context, text]) => back.some((b) => !right(text, writer, context, silent, b)));
          if (lost) tell(mended.get(prop)?.has(writer.name) ? eased : found, prop, owner, writer.name, silent.name, advice);
          else if (references === 'var') tellHeld(writer, silent, back);
        }
      }
      if (references !== 'var') continue;
      const blocks = modifiers.filter((m) => said.has(m.name) && !getLightDark(m));
      for (const [i, later] of blocks.entries()) {
        for (const earlier of blocks.slice(0, i)) {
          const wrong = [...said.get(later.name)!].some(([context, text]) =>
            [...said.get(earlier.name)!.keys()].some((c) => !right(text, later, context, earlier, c)),
          );
          if (wrong) tell(over, prop, owner, earlier.name, later.name, advice);
          else tellHeld(later, earlier, [...said.get(earlier.name)!.keys()]);
        }
      }
    }
    // One message for a property: a `followed` one is said where no other names it.
    const known = new Set([
      ...strayed,
      ...[found, eased, over, alone, none, held].flatMap((all) => [...all.values()].flatMap((f) => f.props)),
    ]);
    const words = (props: string[]) => `${props.join(' and ')} ${props.length > 1 ? 'change' : 'changes'}`;
    const [back, softly] = [found, eased].map((all) =>
      [...all.values()].map(({ props, first, second, advice }) => {
        const them = props.length > 1 ? 'them' : 'it';
        return `[@toghen/postcss] ${words(props)} under '${first}', and '${second}' gives ${them} back as by default, so the block of '${second}' leaves ${them} out: where both apply, the value of '${first}' stays. ${advice}, or declare the combination yourself.`;
      }),
    );
    return {
      back,
      eased: softly,
      over: [...over.values()].map(
        ({ props, first, second, advice }) =>
          `[@toghen/postcss] ${words(props)} under '${first}' and '${second}', and the later block wins where both apply, with a value that is not the one of the two together. ${advice}, or declare the combination yourself.`,
      ),
      alone: [...alone.values()].map(
        ({ props, first, second, advice }) =>
          `[@toghen/postcss] ${words(props)} where '${first}' and '${second}' both apply, and under neither alone, so the blocks of both leave ${props.length > 1 ? 'them' : 'it'} out: where both apply, the value without the two stays. ${advice}, or declare the combination yourself.`,
      ),
      none: [...none.values()].map(
        ({ props, first, second, advice }) =>
          `[@toghen/postcss] ${props.join(' and ')} ${props.length > 1 ? 'have' : 'has'} no value in ${first} alone, so no block writes ${props.length > 1 ? 'them' : 'it'} there. Where a context of '${second}' that gives ${props.length > 1 ? 'them' : 'it'} one applies too, another value stays. ${advice}, or declare the combination yourself.`,
      ),
      held: [...held.values()].map(({ props, first, second }) => {
        const [them, holds, stays] = props.length > 1 ? ['them', 'values', 'they stay'] : ['it', 'value', 'it stays'];
        return `[@toghen/postcss] ${words(props)} under '${first}', which takes ${them} from a composite that has no property for ${them}, and '${second}' changes that composite: the block of '${first}' holds the ${holds} without '${second}', and ${stays} where both apply. Write that composite out member by member, with a token for each value that changes, or declare the combination yourself.`;
      }),
      followed: [...followed.values()].flatMap(({ props, first, second }) => {
        const left = props.filter((prop) => !known.has(prop));
        if (left.length === 0) return [];
        const [them, come] = left.length > 1 ? ['them', 'come'] : ['it', 'comes'];
        return `[@toghen/postcss] ${words(left)} under '${first}', and ${come} from a composite that has no property for ${them}. '${second}' changes a composite on the way there, or points to another, and gives ${them} the value by default, so the block of '${second}' leaves ${them} out: where both apply, the value of '${first}' stays. ${writeOut(lightDark)}, or declare the combination yourself.`;
      }),
    };
  }

  /**
   * With `registerProperties`, one `@property` per typed token among the defaults' declarations, where the type has one syntax; the
   * default's literal is its `initial-value`. A dimension only in px: rem and em are not computationally
   * independent, so an initial-value in them is invalid. Any other type has none.
   */
  function registrations(written: Written[], mode: string): ChildProps[] {
    if (!registerProperties) return [];
    const seen = new Set<string>();
    return written.flatMap(({ prop, token }): ChildProps[] => {
      if (!token || seen.has(prop)) return [];
      seen.add(prop);
      const type = system.resolveToken(token, mode)?.$type;
      // A chained token a hole leaves out of the defaults has no value to register.
      if (!type) return [];
      const literal = write(token, mode, false);
      const syntax =
        type === 'color'
          ? '<color>'
          : type === 'dimension' && /px$/.test(literal)
            ? '<length>'
            : type === 'duration'
              ? '<time>'
              : type === 'number'
                ? '<number>'
                : undefined;
      return syntax
        ? [
            {
              name: 'property',
              params: prop,
              raws: { between: ' ' },
              nodes: [
                { prop: 'syntax', value: `'${syntax}'` },
                { prop: 'inherits', value: 'true' },
                { prop: 'initial-value', value: literal },
              ],
            } as ChildProps,
          ]
        : [];
    });
  }

  /**
   * `@toghen mixins [collection];` — at the top level: one `@mixin` per group whose tokens one level down all
   * have a CSS property for a key (its own tokens, then a rule for every part below it, those with more parts after those
   * with fewer, then in the core's tie order), one per part (it re-points the twin of each of its tokens at rest, sets the
   * property of a token that has none, then writes the rules of the parts below it, in the same order), one per typography
   * token (its longhands), and one
   * `--when-<modifier>-<context>` per context with a spelling, wrapping `@contents`.
   * See specs.md §The component model, in standard CSS.
   */
  function mixins(atRule: AtRule, result: Result, path: string): ChildProps[] | string {
    for (let p: Node | undefined = atRule.parent; p; p = p.parent) {
      if (p.type === 'rule' || (p.type === 'atrule' && (p as AtRule).name === 'layer')) {
        return p.type === 'rule'
          ? `[@toghen/postcss] Cannot write the mixins of "${path}" inside a rule: a mixin is defined at the top of a stylesheet, and a rule cannot hold a definition. Put @toghen mixins at the top of the stylesheet, outside any rule or layer.`
          : `[@toghen/postcss] Cannot write the mixins of "${path}" inside a layer: a mixin has no cascade position of its own, and the mixins polyfill ignores one in a layer. Put @toghen mixins at the top of the stylesheet, outside any rule or layer.`;
      }
    }
    const collection = collectionOf(path);
    if (path !== collection.name)
      return `[@toghen/postcss] Cannot write the mixins of "${path}": the argument is a collection, and may be left out when the system has one.`;
    const mode = collection.getDefaultMode();
    // Not at `Once`, which runs for every stylesheet: the map is slow to build, and what follows it is written here.
    repoints = undefined;
    // The reads below are made at a node of their own, so that nothing around the directive can matter to them.
    const reading = atRule.clone();
    const lookups = tokensUnder(path, mode);
    if (lookups.length === 0) return `[@toghen/postcss] Cannot write the mixins of "${path}": it names no token.`;
    const rel = (lookup: string) => lookup.slice(collection.name.length + 1);
    const full = (at: string) => `${collection.name}.${at}`;
    const relTokens = lookups.map(rel);
    const trace = (prop: string, lookup: string) => comment(`${prop} is left out: "${lookup}" cannot be written in CSS.`);
    // A member that cannot be written is reported, a comment stands in its place, and the rest of the mixin is written.
    const body = (entries: Entry[]): ChildProps[] =>
      entries.flatMap((e) => {
        try {
          return [{ prop: e.prop, value: read(reading, result, e.lookup, undefined, undefined, e) }];
        } catch (err) {
          reportOnce(atRule, result, failure(e.lookup, defaultMode, err));
          return [trace(e.prop, e.lookup)];
        }
      });

    // A group is a part when its key is a value of an axis in the vocabulary at its parent group (lib's `partAt`).
    const partAt = (g: string) => collection.partAt(g, mode) ?? undefined;
    // The part groups directly under a group, in precedence order (lib's `axesOf`): the order of the keys in the document carries none.
    const partChildren = (g: string) =>
      collection
        .axesOf(g, mode)
        .flatMap(({ values }) => values.map((value) => `${g}.${value}`))
        .filter((c) => collection.getNodeKind(c) === 'group' && partAt(c));
    // A part's spelling places a rule: as an at-rule around it, or as a selector inside `:where()` after `&`, so every
    // part rule weighs what the rule that applies the mixin weighs, and order alone decides between them. A spelling
    // with `&` keeps it inside, where it still stands for the enclosing selector; one without is the element's own state.
    const placed = (c: string, nodes: ChildProps[]): ChildProps => {
      const { spelling } = partAt(c)!;
      const [, name, params = ''] = AT_RULE.exec(spelling) ?? [];
      if (spelling.startsWith('@')) return { name, params, nodes } as ChildProps;
      return { selector: `&:where(${spelling})`, nodes, raws: { between: ' ' } } as ChildProps;
    };
    // Every part group below a group, reached through parts alone, each as the chain of parts from the group down to it.
    const chainsBelow = (g: string, above: string[] = []): string[][] =>
      partChildren(g).flatMap((c) => [[...above, c], ...chainsBelow(c, [...above, c])]);
    // The group whose parts these are: a part's group with its parts removed.
    const componentOf = (g: string): string => (partAt(g) ? componentOf(g.slice(0, g.lastIndexOf('.'))) : g);
    // The part rules under a group, in the order the core's `applies()` ranks them: fewer parts first, then, walking the
    // axes from the last, the first where two differ: the one with a value there comes later, and of two values the one
    // declared later (both can match at once in a browser, as `:hover` with `:active`). Every part rule weighs the same
    // (see `placed`), so this order is the cascade's.
    const partRules = (g: string): ChildProps[] => {
      const axes = collection.axesOf(componentOf(g), mode);
      const rank = (chain: string[]) =>
        axes
          .map(({ axis, values }) => {
            const part = chain.map((c) => partAt(c)!).find((p) => p.axis === axis);
            return part ? values.indexOf(part.key) + 1 : 0;
          })
          .reverse();
      const later = (a: string[], b: string[]) => {
        if (a.length !== b.length) return a.length - b.length;
        const [ra, rb] = [rank(a), rank(b)];
        const i = ra.findIndex((r, j) => r !== rb[j]);
        return i < 0 ? 0 : ra[i] - rb[i];
      };
      return chainsBelow(g)
        .sort(later)
        .flatMap((chain) => {
          const own = ownOf(chain[chain.length - 1]);
          return own.length > 0 ? [chain.reduceRight<ChildProps[]>((nodes, c) => [placed(c, nodes)], own)[0]] : [];
        });
    };

    // What a token of a part writes: it re-points its twin at rest (the path with every part segment removed), or
    // where it has none and sits directly in the part, sets its own property. A text style does so member by member: one
    // the rest writes nowhere has no twin. A token in a child group with no twin is that group's own.
    const pointed = (t: string, twin: string, twinExists: boolean, part: string): ChildProps[] => {
      const lookup = full(t);
      const out: ChildProps[] = [];
      try {
        const direct = t.slice(0, t.lastIndexOf('.')) === part;
        const twins = twinExists || direct ? twinsOf(lookup, full(twin), mode) : [];
        for (const [member, to, , initial] of twins)
          out.push({ prop: local(to), value: initial ?? read(reading, result, member, undefined, undefined) });
        const prop = cssIdentifier(t.slice(part.length + 1));
        if (direct && isProperty(prop) && !unwritten(lookup, mode)) {
          const isTypography = system.resolveToken(lookup, mode)?.$type === 'typography';
          const entries: Entry[] = isTypography ? typographyEntries(lookup, mode) : [{ prop, lookup }];
          for (const e of entries) {
            if (!twins.some(([member]) => member === e.lookup))
              out.push({ prop: e.prop, value: read(reading, result, e.lookup, undefined, undefined, e) });
          }
        }
      } catch (err) {
        // A token that cannot be written here is reported and left out, with a comment, as in a group.
        reportOnce(atRule, result, failure(lookup, defaultMode, err));
        out.push(trace(cssIdentifier(t.slice(t.lastIndexOf('.') + 1)), lookup));
      }
      return out;
    };

    // What a part's text style takes back: a member that it leaves out, the style at rest lacks, and another part of the
    // component brings, since both parts can apply at once. Where the other part re-points a token beside the style at rest,
    // that token is given back; where it sets the property, the property has its initial value again.
    const takenBack = (t: string): [string, string][] => {
      const isStyle = (x: string) => system.resolveToken(full(x), mode)?.$type === 'typography';
      if (!isStyle(t)) return [];
      const { component, rest, restExists } = collection.partsOf(t, mode);
      const givenBy = (x: string) => declaredMembers(full(x), mode);
      const known = [...givenBy(t), ...(restExists ? applied(full(rest), mode) : [])];
      const direct = (x: string) => {
        const at = x.lastIndexOf('.');
        return partAt(x.slice(0, at)) !== undefined && isProperty(cssIdentifier(x.slice(at + 1)));
      };
      return relTokens
        .filter((o) => o !== t && o.startsWith(`${component}.`) && isStyle(o) && collection.partsOf(o, mode).rest === rest)
        .flatMap((o) => {
          const twins = restExists || direct(o) ? twinsOf(full(o), full(rest), mode) : [];
          return givenBy(o).flatMap((member): [string, string][] => {
            const initial = known.includes(member) ? undefined : initialOf(member);
            if (initial === undefined) return [];
            const beside = twins.find(([lookup]) => lookup === `${full(o)}.${member}`);
            if (beside) return [[local(beside[1]), 'initial']];
            return [o, t].every((x) => direct(x) && !unwritten(full(x), mode)) ? [[cssIdentifier(member), initial]] : [];
          });
        });
    };

    // A mixin that holds tokens defined in more than one file is valid, and says so once.
    const mixed = (g: string) => {
      if (!origins) return;
      const byFile = new Map<string, string[]>();
      for (const t of relTokens.filter((t) => t.startsWith(`${g}.`) && !t.slice(g.length + 1).includes('.') && !unwritten(full(t), mode))) {
        const file = origins.get(t)?.[0];
        if (file !== undefined) byFile.set(file, [...(byFile.get(file) ?? []), t.slice(g.length + 1)]);
      }
      if (byFile.size < 2) return;
      const count = byFile.size === 2 ? 'two' : byFile.size === 3 ? 'three' : String(byFile.size);
      const files = [...byFile].map(([file, keys]) => `"${file}" defines ${keys.join(', ')}`).join(', ');
      atRule.warn(
        result,
        `[@toghen/postcss] The mixin "${propertyName(full(g))}" mixes tokens from ${count} files: ${files}. Rename one, or give component groups a namespace.`,
      );
    };

    // The mixins the stylesheet applies: a group that gets none is said only where it is one of them, since the keys of a
    // scale name a property often enough (`inset`) to tell nothing.
    const asked = new Set<string>();
    atRule.root().walkAtRules('apply', ({ params }) => void asked.add(params.split('(')[0].trim()));
    // One the stylesheet has a mixin for, written by hand, is that one.
    atRule.root().walkAtRules('mixin', ({ params }) => void asked.delete(params.split('(')[0].trim()));
    // A group that is no part, whose tokens one level down all have a CSS property for a key: what it writes of its own.
    const ownMemo = new Map<string, ChildProps[] | undefined>();
    const own = (g: string): ChildProps[] | undefined => {
      if (!ownMemo.has(g)) {
        const entries = group(full(g), mode);
        const keys = entries.filter((e) => !isProperty(e.prop)).map((e) => `"${e.lookup.slice(full(g).length + 1)}"`);
        const name = propertyName(full(g));
        if (keys.length > 0 && asked.has(name)) {
          const [are, them, their] = keys.length > 1 ? ['are', 'them', 'their'] : ['is', 'it', 'its'];
          atRule.warn(
            result,
            `[@toghen/postcss] The group "${g}" gets no mixin, and the stylesheet applies ${name}: ${keys.join(', ')} ${are} no CSS property, and a mixin declares every key of its group. Rename ${them}, move ${them} to a group of ${their} own, or keep ${them} out of the mixin with $extensions["com.toghen"].css.write: false.`,
          );
        }
        const written = entries.length === 0 || keys.length > 0 ? undefined : body(entries);
        ownMemo.set(g, written && written.length > 0 ? written : undefined);
      }
      return ownMemo.get(g);
    };
    // A component starts every token its parts re-point again from its rest (`--_x: initial`), so an instance nested in a part
    // does not inherit the part. A component with no mixin of its own writes none.
    const resets = (g: string): ChildProps[] => {
      // In the order of the tokens at rest, a typography member at its token's place.
      const at = (twin: string) => {
        const k = relTokens.indexOf(rel(twin));
        return k >= 0 ? k : relTokens.findIndex((t) => rel(twin).startsWith(`${t}.`));
      };
      return [...repointed()]
        .filter(([, { component }]) => component === full(g))
        .sort(([, a], [, b]) => at(a.twin) - at(b.twin))
        .map(([to]) => ({ prop: local(to), value: 'initial' }));
    };

    // What a part writes of its own: its own tokens, not those of a part nested in it.
    const ownOf = (g: string): ChildProps[] => {
      const depth = collection.partsOf(g, mode).parts.length + 1;
      const mine = relTokens.filter((t) => t.startsWith(`${g}.`) && collection.partsOf(t, mode).parts.length === depth);
      const said = mine.flatMap((t) => {
        const { rest, restExists } = collection.partsOf(t, mode);
        return pointed(t, rest, restExists, g);
      });
      // First, so that whatever the part says itself comes after.
      const back = new Map(mine.flatMap(takenBack));
      for (const node of said) if ('prop' in node) back.delete(node.prop!);
      return [...[...back].map(([prop, value]) => ({ prop, value })), ...said];
    };

    const memo = new Map<string, ChildProps[] | undefined>();
    const built = (g: string): ChildProps[] | undefined => {
      if (!memo.has(g)) {
        const mine: ChildProps[] = [];
        if (partAt(g)) {
          // A part applied by hand carries its own sub-parts, in the same order.
          mine.push(...ownOf(g), ...partRules(g));
        } else {
          // A group with no rest of its own (its rest comes from elsewhere) still writes its parts, when it has any.
          const written = own(g) ?? (group(full(g), mode).length === 0 ? [] : undefined);
          const parts = written ? partRules(g) : [];
          if (written && written.length + parts.length > 0) {
            // `@contents` marks where a block given to `@apply` lands: after the rest, before the parts.
            mine.push(...resets(g), ...written, { name: 'contents', params: '' } as ChildProps, ...parts);
            mixed(g);
          }
        }
        memo.set(g, mine.length > 0 ? mine : undefined);
      }
      return memo.get(g);
    };

    // Document order: a group at its first token, outermost first; a typography token at its own place.
    const wanted = new Set<string>();
    // Every mixin written, with the path it is named from: two paths can give one name. `top` is the top-level group
    // it belongs to: an error in one group leaves that group out and writes the others.
    const written: { name: string; at: string; top: string; node: ChildProps }[] = [];
    const failed = new Set<string>();
    const put = (top: string, name: string, at: string, nodes: ChildProps[]) => {
      written.push({ name, at, top, node: { name: 'mixin', params: name, nodes } as ChildProps });
    };
    for (const lookup of lookups) {
      const segments = rel(lookup).split('.');
      const top = segments.length > 1 ? segments[0] : rel(lookup);
      if (failed.has(top)) continue;
      try {
        for (let i = 1; i < segments.length; i++) {
          const g = segments.slice(0, i).join('.');
          if (wanted.has(g)) continue;
          wanted.add(g);
          const nodes = built(g);
          if (nodes) put(top, propertyName(full(g)), g, nodes);
        }
        if (system.resolveToken(lookup, mode)?.$type === 'typography') {
          const nodes = body(typographyEntries(lookup, mode));
          if (nodes.length > 0) put(top, propertyName(lookup), rel(lookup), nodes);
        }
      } catch (err) {
        if ((err as Error)?.name === 'CssSyntaxError') throw err;
        failed.add(top);
        report(atRule, result, failure(top, undefined, err, 'mixins'));
      }
    }
    const out: ChildProps[] = [];
    const kept = written.filter((w) => !failed.has(w.top));
    out.push(...kept.map((w) => w.node));

    // The document's spelling around `@contents`: a selector matches the element or any descendant, at no added specificity.
    for (const modifier of collection.resolver?.getModifiers() ?? []) {
      const lightDark = getLightDark(modifier);
      for (const context of modifier.contexts) {
        if (lightDark) {
          out.push(
            comment(
              ` --when-${ident(modifier.name)}-${ident(context)} is left out: modifier '${modifier.name}' is written with light-dark(); set color-scheme on the element instead. `,
            ),
          );
          continue;
        }
        const spelling = getContextSelector(modifier, context);
        if (!spelling) continue;
        const contents = { name: 'contents', params: '' } as ChildProps;
        const inner =
          spelling.selector === undefined
            ? contents
            : ({
                selector: `&:where(${splitSelector(spelling.selector)
                  .map((s) => s.trim())
                  .flatMap((s) => [s, `${s} *`])
                  .join(', ')})`,
                nodes: [contents],
                raws: { between: ' ' },
              } as ChildProps);
        const [, name, params = ''] = AT_RULE.exec(spelling.atRule ?? '') ?? [];
        const mixinName = `--when-${ident(modifier.name)}-${ident(context)}`;
        const node = { name: 'mixin', params: mixinName, nodes: [name ? { name, params, nodes: [inner] } : inner] } as ChildProps;
        out.push(node);
        kept.push({ name: mixinName, at: `${modifier.name}=${context}`, top: '', node });
      }
    }

    // A name written twice would be dropped by the polyfill, both definitions and silently. It is an error, always.
    for (const [i, a] of kept.entries()) {
      const b = kept.slice(0, i).find((w) => w.name === a.name);
      if (b)
        throw atRule.error(
          `[@toghen/postcss] "${b.at}" and "${a.at}" are both written as the mixin ${a.name}. Rename one of them, or give propertyName an injective rule.`,
        );
    }
    return out;
  }

  /**
   * `@toghen spellings [collection];` — at the top level: a name for every spelling of the vocabulary and of the contexts,
   * as `@custom-selector :--axis-value <selector>;` for a selector and `@custom-media --axis-value <condition>;` for a
   * `@media` spelling. A spelling holding `&`, and an at-rule other than `@media`, have no named form: each is left out,
   * with a comment saying why. Two spellings of one name (of one kind) are an error.
   * See specs.md §The hand-over round.
   */
  function spellings(atRule: AtRule, _result: Result, path: string): ChildProps[] | string {
    for (let p: Node | undefined = atRule.parent; p; p = p.parent) {
      if (p.type === 'rule' || (p.type === 'atrule' && (p as AtRule).name === 'layer')) {
        return p.type === 'rule'
          ? `[@toghen/postcss] Cannot write the spellings of "${path}" inside a rule: a name is defined at the top of a stylesheet, and a rule cannot hold a definition. Put @toghen spellings at the top of the stylesheet, outside any rule or layer.`
          : `[@toghen/postcss] Cannot write the spellings of "${path}" inside a layer: the polyfills ignore a definition in a layer. Put @toghen spellings at the top of the stylesheet, outside any rule or layer.`;
      }
    }
    const collection = collectionOf(path);
    if (path !== collection.name)
      return `[@toghen/postcss] Cannot write the spellings of "${path}": the argument is a collection, and may be left out when the system has one.`;
    const mode = collection.getDefaultMode();

    const named: { kind: 'selector' | 'media'; name: string; value: string; at: string }[] = [];
    const omitted: ChildProps[] = [];
    const put = (name: string, at: string, spelling: string) => {
      if (spelling.startsWith('@')) {
        const [, rule, params = ''] = AT_RULE.exec(spelling) ?? [];
        if (rule === 'media') named.push({ kind: 'media', name, value: params, at });
        else omitted.push(comment(` ${name} is left out: ${at} is an @${rule} spelling, and @${rule} has no named form. `));
      } else if (spelling.includes('&')) {
        omitted.push(
          comment(
            ` :${name} is left out: ${at} holds "&", and a custom selector is a selector, with no place for a part to stand relative to a rule. `,
          ),
        );
      } else {
        named.push({ kind: 'selector', name: `:${name}`, value: spelling, at });
      }
    };

    // The vocabulary: every value a group declares that is new there or differs from the vocabulary above it, the root first.
    const groups: string[] = [];
    const walk = (g: string) => {
      groups.push(g);
      for (const child of collection.childrenOf(g, mode)) if (child.kind === 'group') walk(child.path);
    };
    walk('');
    for (const g of groups) {
      const declared = collection.getGroupAttribute(g, '$extensions', mode)?.['com.toghen']?.css?.parts;
      if (declared === undefined || declared === false) continue;
      // Read as the document writes it, so lib is asked for it too: it refuses one that is not axes of values of strings.
      collection.vocabularyAt(g, mode);
      const above = g === '' ? {} : collection.vocabularyAt(g.includes('.') ? g.slice(0, g.lastIndexOf('.')) : '', mode);
      const base = g === '' ? '-' : propertyName(`${collection.name}.${g}`);
      for (const [axis, values] of Object.entries(declared as Record<string, Record<string, string>>)) {
        for (const [value, spelling] of Object.entries(values)) {
          if (above[axis]?.[value] === spelling) continue;
          put(`${base}-${ident(axis)}-${ident(value)}`, `the ${axis} "${value}"${g === '' ? '' : ` of "${g}"`}`, spelling);
        }
      }
    }
    // The contexts: a selector and an at-rule of one context each get their own name.
    for (const modifier of collection.resolver?.getModifiers() ?? []) {
      const lightDark = getLightDark(modifier);
      for (const context of modifier.contexts) {
        const name = `--${ident(modifier.name)}-${ident(context)}`;
        if (lightDark) {
          omitted.push(
            comment(
              ` :${name} and ${name} are left out: modifier '${modifier.name}' is written with light-dark(), which has no selector or media query to name; set color-scheme on the element instead. `,
            ),
          );
          continue;
        }
        const spelling = getContextSelector(modifier, context);
        if (!spelling) continue;
        const at = `the ${modifier.name} "${context}"`;
        if (spelling.selector !== undefined) put(name, at, spelling.selector);
        if (spelling.atRule !== undefined) put(name, at, spelling.atRule);
      }
    }

    for (const [i, a] of named.entries()) {
      const b = named.slice(0, i).find((n) => n.kind === a.kind && n.name === a.name);
      if (b)
        throw atRule.error(
          `[@toghen/postcss] ${b.at} and ${a.at} are both written as ${a.kind === 'media' ? '@custom-media' : '@custom-selector'} ${a.name}. Rename one of them, or give propertyName an injective rule.`,
        );
    }
    const rule = (n: (typeof named)[number]) =>
      n.kind === 'media'
        ? ({ name: 'custom-media', params: `${n.name} ${n.value}` } as ChildProps)
        : ({ name: 'custom-selector', params: `${n.name} ${n.value}` } as ChildProps);
    return [...named.filter((n) => n.kind === 'selector').map(rule), ...named.filter((n) => n.kind === 'media').map(rule), ...omitted];
  }

  /**
   * `bind: 'chain'`: reads the resolver's account of every token under `path` and decides which tokens are
   * written as chains, with what, and which are written as without the option (and why). Returns the plan,
   * or the sentence for an error. Warnings are raised here, once per directive, after the errors.
   * See reference.md §bind (option).
   */
  function chains(
    atRule: Node,
    result: Result,
    path: string,
    collection: Collection,
    modifiers: ModeModifier[],
    modes: string[],
  ): ChainPlan | string {
    // `contexts()` refuses a collection with no resolver before it asks for chains.
    const resolver = collection.resolver!;
    const lookups = [...new Set(modes.flatMap((mode) => tokensUnder(path, mode)))];
    const defaultOf = (name: string) => modifiers.find((m) => m.name === name)?.default;
    const contextsOf = (name: string) => modifiers.find((m) => m.name === name)?.contexts ?? [];
    const typeOf = (lookup: string) => modes.map((mode) => system.resolveToken(lookup, mode)?.$type).find((type) => type);
    const refsIn = (value: unknown): string[] => referencesIn(value).map((r) => r.to);
    // A reference may name a member of a token; what varies is the token.
    // One that names no token is asked about as written.
    const ownerOfRef = (ref: string) => {
      try {
        return ownerOf(`${collection.name}.${ref}`).owner.slice(collection.name.length + 1);
      } catch {
        return ref;
      }
    };
    const dependsOf = (ref: string) => {
      const { direct, through } = resolver.dependsOn(ownerOfRef(ref));
      return [...direct, ...through];
    };

    const depends = new Map<string, string[]>();
    const early = new Set<string>();
    const chained = new Map<string, ChainedToken>();
    const notes: string[] = [];
    const names = new Map<string, string>([...lookups].map((lookup) => [propertyName(lookup), `"${lookup}"`]));
    let clash: string | undefined;
    // One property, claimed by whatever writes it; the same claim twice (a flag is shared) is not a clash.
    const claim = (prop: string, who: string, owner: string, lookup: string) => {
      const held = names.get(prop);
      if (held !== undefined && held !== who)
        clash ??= `[@toghen/postcss] Cannot write the chain of "${lookup}": its ${owner} property ${prop} is also the property of ${held}. Rename one of them, or give propertyName an injective rule.`;
      names.set(prop, who);
    };
    const flagOf = (modifier: string, context: string) => `--${ident(modifier)}--${ident(context)}`;

    // Whether the blocks of a modifier hold a property written as a resolved value: it changes with the others at their defaults,
    // and one of its contexts has it (`sameIn` calls a member that both sides leave out a difference).
    const writes = (lookup: string, member: string, name: string) => {
      const at = contextsOf(name).map((context) => collection.modeNamed(`${name}=${context}`));
      if (member && !at.some((mode) => declaredMembers(lookup, mode).includes(member))) return false;
      return at.some((mode) => !sameIn(member ? `${lookup}.${member}` : lookup, mode, modes[0]));
    };

    // What is written of a token beside a chain: a text style whole (`''`), and each member. Each is asked under every
    // combination of the modifiers its token depends on, and a modifier counts for what it changes. A member whose text is
    // a reference, the same in every context, goes in the blocks of all that change its value: no block undoes another's.
    // One whose text changes stays in the blocks where its value does, and a text style goes in those of the modifiers
    // that change it; either is said when they are more than one.
    // ponytail: the combinations multiply with the modifiers one token depends on; pairs of modifiers would do for many.
    // Under 'resolve' a token with no link, one that refers to another, is asked about whole too: true when it needs a warning.
    const looseIn = (lookup: string, chain: Chain | undefined, isBlock: boolean, on: string[]): boolean => {
      const whole = isBlock ? typography === 'font' : references === 'resolve' && chain?.links.length === 0;
      const members = [...(whole ? [''] : []), ...new Set(modes.flatMap((mode) => declaredMembers(lookup, mode)))];
      // Under 'resolve' only a warning can come of it, and that takes two modifiers.
      if (members.length === 0 || on.length < (references === 'resolve' ? 2 : 1)) return false;
      const ref = referencePath(lookup);
      const inputs = on.reduce<Record<string, string>[]>(
        (all, name) => all.flatMap((input) => contextsOf(name).map((context) => ({ ...input, [name]: context }))),
        [{}],
      );
      const resolved = inputs.map((input) => {
        try {
          return resolver.valueAt(ref, input);
        } catch {
          return undefined; // no value there
        }
      });
      const says = ({ links, base }: Chain, input: Record<string, string>) => {
        const step = links.map((link) => link.steps[input[link.modifier]]).find((s) => !('fallThrough' in s));
        return step ? 'value' in step && step.value : base;
      };
      const written = chain ? inputs.map((input) => says(chain, input)) : modes.map((mode) => collection.getToken(ref, mode)?.$value);
      // What a member is written as where the token is one reference: the property of that member of its target, or, where the
      // target has none, what the target says there.
      const behind = (value: unknown, member: string, input: Record<string, string>): unknown => {
        const target = typeof value === 'string' ? referencesIn(value).find((r) => !r.interpolated)?.to : undefined;
        if (target === undefined || ownerOfRef(target) !== target) return value;
        if (modes.some((mode) => propertyOf(`${collection.name}.${target}.${member}`, mode))) return value;
        const next = resolver.contextsOf(target).chains.$value;
        return next ? behind(says(next, input), member, input) : value;
      };
      const said: string[] = [];
      let own = false;
      const reach = new Set<string>();
      for (const member of members) {
        const at = (value: any) =>
          value === null || typeof value !== 'object' || (!member && !isBlock)
            ? value
            : member
              ? value[member]
              : [...FONT_MEMBERS].map((m) => value[m]);
        // Whether the values differ between two contexts of a modifier, those of the others being the same.
        const changes = (name: string, values: unknown[]) =>
          new Set(inputs.map((input, i) => JSON.stringify([{ ...input, [name]: '' }, at(values[i])]))).size >
          inputs.length / contextsOf(name).length;
        const through = new Set(written.flatMap((value) => refsIn(at(value))).flatMap(dependsOf));
        // Another reference to the same value counts only where it is written, and the modifier changes what it refers to.
        const by = on.filter(
          (name) => changes(name, resolved) || (references === 'var' && chain !== undefined && through.has(name) && changes(name, written)),
        );
        if (by.length === 0) continue;
        const steady = references === 'var' && new Set(written.map((value) => JSON.stringify(at(value)))).size === 1;
        if (member === '' ? !steady : steady || by.length === 1) depends.set(member ? `${lookup}.${member}` : lookup, by);
        if (by.length === 1) continue;
        if (
          steady &&
          !(chain && member && new Set(inputs.map((input, i) => JSON.stringify(at(behind(written[i], member, input))))).size > 1)
        )
          continue;
        // Under 'resolve' the two-modifier warning says it, unless the blocks of one leave it out: a value given back as it is by default.
        if (references === 'resolve' && by.every((name) => writes(lookup, member, name))) continue;
        if (!member && !isBlock) {
          own = true;
          continue;
        }
        said.push(member || '$value');
        for (const m of by) reach.add(m);
      }
      if (said.length > 0)
        notes.push(
          `[@toghen/postcss] Cannot chain "${lookup}" (${said.join(', ')}): only a token's own property is chained, not a text style or a member of a composite. Modifiers: ${[...reach].join(', ')}. Each block writes it whole, bound early: where two of them apply, one wins whole.`,
        );
      return own;
    };

    for (const lookup of lookups) {
      const ref = referencePath(lookup);
      let about: TokenContexts;
      let on: string[];
      try {
        about = resolver.contextsOf(ref);
        on = dependsOf(ref);
      } catch (err) {
        // Not a token of the resolver's document (one added by hand): nothing to say about it.
        if (err instanceof PathNotFoundError) continue;
        throw err;
      }
      depends.set(lookup, on);
      const type = typeOf(lookup);
      const isBlock = BLOCK_TYPES.has(type ?? '');
      // A text style, and a member with a property of its own, is never a chain.
      const unsaid = looseIn(lookup, about.chains.$value, isBlock, on);
      if (isBlock) continue;

      const chain = about.chains.$value && { ...about.chains.$value, links: about.chains.$value.links };
      if (!chain || (chain.links.length === 0 && !unsaid)) continue;

      // A step that says something: a step that only carries the base says nothing.
      const defined = (_: number, step: Step): step is { value: unknown } => 'value' in step && !step.base;
      const definedValues = chain.links.flatMap((link, i) =>
        Object.values(link.steps)
          .filter((step) => defined(i, step))
          .map((step) => (step as { value: unknown }).value),
      );
      const moving =
        references === 'resolve' ? [...definedValues, chain.base].flatMap(refsIn).find((r) => dependsOf(r).length > 0) : undefined;
      if (moving !== undefined) {
        // One modifier for all of it: each of its blocks has the value of its context, and no other changes it.
        if (on.length < 2) continue;
        notes.push(
          `[@toghen/postcss] Cannot chain "${lookup}": it refers to "${collection.name}.${moving}", which depends on ${dependsOf(moving).join(', ')}, and references: 'resolve' writes that value bound early. Use references: 'var'.`,
        );
        early.add(lookup);
        continue;
      }

      // A reference in a value is the first hop under 'var', and the target's value under 'resolve' (which is not moving here).
      const refText = (target: string) =>
        references === 'var'
          ? `var(${propertyName(`${collection.name}.${target}`)})`
          : write(`${collection.name}.${target}`, modes[0], false);
      // In a family under 'resolve', a reference is the target's names and not their CSS: the list is quoted once, whole.
      const names = (target: string) =>
        type === 'fontFamily' && references === 'resolve' ? valueAt(`${collection.name}.${target}`, modes[0]) : undefined;
      const inText = (target: string) => {
        const name = names(target);
        return typeof name === 'string' ? name : refText(target);
      };
      const substitute = (value: unknown): unknown => {
        if (typeof value === 'string') {
          const refs = referencesIn(value);
          const whole = refs[0]?.interpolated === false ? names(refs[0].to) : undefined;
          return whole ?? literalText(refs.reduce((text, r) => text.split(r.written).join(inText(r.to)), value));
        }
        return Array.isArray(value)
          ? value.flatMap((entry) => {
              const said = substitute(entry);
              return type === 'fontFamily' && typeof entry === 'string' && typeof said === 'string' ? entryNames(entry, said) : said;
            })
          : value && typeof value === 'object'
            ? Object.fromEntries(Object.entries(value).map(([key, member]) => [key, substitute(member)]))
            : value;
      };
      const text = (value: unknown) => spellAs(type, substitute(value));

      // What each link says, by context, and whether it is conditional: a value of it follows a token that another modifier varies.
      const says = chain.links.map((link, i) =>
        contextsOf(link.modifier).flatMap((context): [string, unknown][] => {
          const step = link.steps[context];
          return step && defined(i, step) ? [[context, step.value]] : [];
        }),
      );
      const conditional = says.map((steps, i) =>
        steps.flatMap(([, value]) => refsIn(value)).some((r) => dependsOf(r).some((m) => m !== chain.links[i].modifier)),
      );
      // Two links, or one that a reference makes depend on another modifier: in its own link, or in the base.
      // (A one-link token whose link is conditional is chained too: the reference's worked example is one.)
      if (!(chain.links.length >= 2 || conditional[0] || (refsIn(chain.base).length > 0 && resolver.dependsOn(ref).through.length > 0)))
        continue;

      const head = propertyName(lookup);
      try {
        const links = chain.links.map(
          (link, i): ChainedLink => ({
            modifier: link.modifier,
            prop: cssLinkName(head, link.modifier),
            steps: new Map(says[i].map(([context, value]) => [context, text(value)])),
            conditional: conditional[i],
          }),
        );
        let value = chain.base === undefined ? undefined : text(chain.base);
        for (const link of [...links].reverse()) value = `var(${link.prop}${value === undefined ? '' : `, ${value}`})`;
        chained.set(lookup, { head, links, value: value!, modifiers: on });
        for (const link of links) {
          claim(link.prop, `the link '${link.modifier}' of "${lookup}"`, 'link', lookup);
          if (!link.conditional) continue;
          for (const context of link.steps.keys()) {
            claim(flagOf(link.modifier, context), `the flag '${context}' of modifier '${link.modifier}'`, 'flag', lookup);
            claim(
              `${link.prop}--${ident(context)}`,
              `the guarded step '${context}' of the link '${link.modifier}' of "${lookup}"`,
              'guarded step',
              lookup,
            );
          }
        }
      } catch (err) {
        if (!(err instanceof UnserializableValueError)) throw err;
        return failure(lookup, undefined, err);
      }
      for (const hole of chain.holes) {
        const where = modifiers.filter((m) => m.name in hole).map((m) => `${m.name}=${hole[m.name]}`);
        notes.push(
          `[@toghen/postcss] "${lookup}" has no value where ${where.join(' and ')}. The head is written without a final fallback there.`,
        );
      }
    }
    if (clash) return clash;
    for (const note of notes) atRule.warn(result, note);

    // A modifier whose context is the one a conditional link has a value in, at the defaults: its flag is on there.
    const conditional = new Set([...chained.values()].flatMap((t) => t.links.filter((l) => l.conditional).map((l) => l.modifier)));
    const onByDefault = [...conditional].filter((m) =>
      [...chained.values()].some((t) =>
        t.links.some((l) => l.conditional && l.modifier === m && defaultOf(m) !== undefined && l.steps.has(defaultOf(m)!)),
      ),
    );
    const out = (prop: string, value: string): Written => ({ prop, value, chained: true });

    return {
      lookups,
      early,
      dependsOn: (lookup) => (early.has(lookup) ? undefined : depends.get(lookup)),
      flags: (modifier, context) =>
        modifier === undefined
          ? onByDefault.map((m) => out(flagOf(m, defaultOf(m)!), ''))
          : conditional.has(modifier)
            ? contextsOf(modifier).map((c) => (c === context ? out(flagOf(modifier, c), '') : out(flagOf(modifier, c), 'initial')))
            : [],
      write(lookup, modifier, context) {
        const token = chained.get(lookup);
        if (!token) return undefined;
        if (modifier !== undefined && !token.modifiers.includes(modifier)) return [];
        const written: Written[] = [];
        for (const link of token.links) {
          if (link.conditional) {
            // The same text wherever the head is written.
            for (const [c, text] of link.steps) written.push(out(`${link.prop}--${ident(c)}`, `var(${flagOf(link.modifier, c)}) ${text}`));
            const guards = [...link.steps.keys()].map((c) => `${link.prop}--${ident(c)}`);
            written.push(
              out(
                link.prop,
                guards.reduceRight<string | undefined>((rest, g) => `var(${g}${rest === undefined ? '' : `, ${rest}`})`, undefined)!,
              ),
            );
          } else if (modifier === undefined) {
            const own = defaultOf(link.modifier);
            if (own !== undefined && link.steps.has(own)) written.push(out(link.prop, link.steps.get(own)!));
          } else if (link.modifier === modifier) {
            // A step that says nothing resets the link, so a subtree can return the modifier to it.
            written.push(out(link.prop, link.steps.get(context!) ?? 'initial'));
          }
        }
        // The head carries the token's description; the groups' go above the first thing written for the token.
        written.push({ prop: token.head, value: token.value, token: lookup, chained: true });
        written[0].groupsOf = lookup;
        return written;
      },
    };
  }

  /**
   * Whether a path is written again where one of two modes takes the place of the other: its value differs, or, under
   * `references: 'var'`, its text does and something the text refers to has another value, which the text left standing
   * would follow. A text that differs while all it refers to stays the same is right as it stands.
   */
  function varies(lookup: string, a: string, b: string): boolean {
    if (!sameIn(lookup, a, b)) return true;
    if (references !== 'var' || write(lookup, a) === write(lookup, b)) return false;
    const { owner, rest } = ownerOf(lookup);
    const at = rest.join('.');
    const within = (inner: string, outer: string) => outer === '' || inner === outer || inner.startsWith(`${outer}.`);
    return [a, b].some((mode) =>
      system.referencesOf(owner, mode).some((ref) => {
        if (within(ref.at, at)) return !sameIn(ref.to, a, b);
        // The reference stands above the member: what is read is that member of its target.
        return within(at, ref.at) && !sameIn([ref.to, ...rest.slice(ref.at === '' ? 0 : ref.at.split('.').length)].join('.'), a, b);
      }),
    );
  }

  /**
   * The tokens from the one asked for to the one whose value its text is written from. They are two or more for a member of
   * a token that is one reference to a composite with no property for it (see `withVars`): the text follows what the last
   * one refers to, and none of the tokens themselves.
   */
  function writtenFrom(who: string, mode: string): string[] {
    const { owner, rest } = ownerOf(who);
    const whole = rest.length > 0 && system.referencesOf(owner, mode).find((ref) => ref.at === '' && !ref.interpolated);
    if (!whole) return [owner];
    const target = [whole.to, ...rest].join('.');
    return propertyOf(target, mode) ? [owner] : [owner, ...writtenFrom(target, mode)];
  }

  /**
   * Whether the text a member has in `base`, left standing in `mode`, shows a value there that is not the member's own.
   * `varies` asks the token one reference away, and the text of a member taken from a composite with no property for it is
   * written from further on. So this one reads the text: each token it refers to has its value in `mode`.
   */
  function strays(lookup: string, base: string, mode: string): boolean {
    if (references !== 'var' || ownerOf(lookup).rest.length === 0) return false;
    try {
      const way = writtenFrom(lookup, base);
      if (way.length === 1 || write(lookup, base) === write(lookup, mode)) return false;
      const owner = way.at(-1)!;
      const refs = system.referencesOf(owner, base);
      if (refs.every(({ to }) => sameIn(to, base, mode))) return false;
      let value = structuredClone(rawValue(owner, base));
      for (const { at, to, interpolated, written } of refs) {
        // One with no value there is written by no block, so its value in `base` stays.
        const from = someToken(ownerOf(to).owner, mode) ? mode : base;
        const there = valueAt(to, from);
        value = setAt(value, at, interpolated ? (getAt(value, at) as string).split(written).join(spell(to, from, there)) : there);
      }
      const read = normalizeTokenValue(system.resolveToken(owner, base)!.$type!, value, owner);
      return spell(lookup, mode, getAt(read, ownerOf(lookup).rest.join('.'))) !== write(lookup, mode, false);
    } catch {
      return false; // no value there, or none to compare with: reported where that mode is written
    }
  }

  /** Whether a token writes the same resolved CSS in two modes. Anything that fails to compare is a difference. */
  function sameIn(lookup: string, a: string, b: string): boolean {
    try {
      return spell(lookup, a, valueAt(lookup, a)) === spell(lookup, b, valueAt(lookup, b));
    } catch {
      return false;
    }
  }

  /**
   * What a typography token's mixin writes. Under `'block'`, one longhand per member, the key spelled as the property
   * (`fontSize` → `font-size`), each reading the member's own property. Under `'font'`, the `font` shorthand reading the
   * token's property, then the members the shorthand cannot carry at their own.
   */
  function typographyEntries(path: string, mode: string | undefined, members = declaredMembers(path, mode)): Entry[] {
    return [
      ...(typography === 'font' ? [{ prop: 'font', lookup: path }] : []),
      ...members.map((name) => ({
        prop: cssIdentifier(name),
        lookup: `${path}.${name}`,
        own: propertyName(`${path}.${name}`),
      })),
    ];
  }

  /**
   * Whether its group's mixin leaves a token out: it asks for that (`$extensions["com.toghen"].css.write: false`), or it is
   * the group's `$root`, which has the name of the group and so of no property.
   */
  function unwritten(lookup: string, mode: string | undefined): boolean {
    const [name, ...rest] = lookup.split('.');
    if (rest[rest.length - 1] === '$root') return true;
    return system.getCollection(name)?.getToken(rest.join('.'), mode)?.$extensions?.['com.toghen']?.css?.write === false;
  }

  /** A group as a mixin body: one declaration per token one level down, the key spelled as the property. */
  function group(path: string, mode: string | undefined): Entry[] {
    const collection = collectionOf(path);
    const keys = collection
      .childrenOf(path.split('.').slice(1).join('.'), mode ?? collection.getDefaultMode())
      .filter((c) => c.kind === 'token')
      .map((c) => c.key);
    // A typography key is its longhands under `'block'`; under `'font'` it is the key's own property, then the
    // members the shorthand cannot carry.
    return keys.flatMap((key): Entry[] => {
      const lookup = `${path}.${key}`;
      if (unwritten(lookup, mode)) return [];
      const isTypography = system.resolveToken(lookup, mode)?.$type === 'typography';
      // (only a key that is itself a property, `font`: a group of named styles is no mixin, each style has its own)
      if (isTypography && typography === 'block' && isProperty(cssIdentifier(key)))
        return typographyEntries(lookup, mode, applied(lookup, mode));
      const beside = typography === 'font' && isTypography ? applied(lookup, mode) : [];
      return [
        { prop: cssIdentifier(key), lookup },
        ...beside.map((name) => ({ prop: cssIdentifier(name), lookup: `${lookup}.${name}`, own: propertyName(`${lookup}.${name}`) })),
      ];
    });
  }

  /** The refusal for a directive outside any rule, or nothing when a rule encloses it. */
  function ruleOf(atRule: Node, refusal: string): string | undefined {
    let parent = atRule.parent;
    while (parent && parent.type !== 'rule') parent = parent.parent;
    return parent ? undefined : `[@toghen/postcss] ${refusal}`;
  }

  /** Whether a node says a message for the first time. */
  function first(node: Node, message: string): boolean {
    const said = reported.get(raw(node)) ?? new Set<string>();
    if (said.has(message)) return false;
    reported.set(raw(node), said.add(message));
    return true;
  }

  /** {@link report}, once per directive and message. */
  function reportOnce(node: Node, result: Result, message: string): void {
    if (first(node, message)) report(node, result, message);
  }

  /** A warning whatever `onUnresolved` says, once per node and message. */
  function warnOnce(node: Node, result: Result, message: string): void {
    if (first(node, message)) node.warn(result, message);
  }

  /** Applies `onUnresolved` to one failure. Returns only when it did not throw. */
  function report(node: Node, result: Result, message: string): void {
    if (onUnresolved === 'throw') {
      throw node.error(message);
    }

    if (onUnresolved === 'warn') {
      node.warn(result, message);
    }
  }
}

/**
 * The message for a path that failed to resolve or to write.
 *
 * Two different failures arrive here and the message must say which: the token
 * could not be FOUND, or it was found and has no CSS spelling. Reporting the
 * second as «cannot resolve» sends the reader to look for a typo in a path that
 * is correct.
 */
function failure(path: string, mode: string | undefined, err: unknown, writing?: string): string {
  if (err instanceof BaseError) return `[@toghen/postcss] ${err.message}`;
  // The library's own sentence, said of what is being written, not as `Error: …` of a token.
  if (writing && (err instanceof InvalidTokenError || err instanceof ResolverValidationError))
    return `[@toghen/postcss] Cannot write the ${writing} of "${path}": ${err.message}`;
  const isKnown = err instanceof PathNotFoundError || err instanceof CollectionNotFoundError;
  const isShape = err instanceof UnserializableValueError;
  const what = isShape ? 'Cannot write token' : 'Cannot resolve token';
  return `[@toghen/postcss] ${what} "${path}"${mode ? ` (mode: ${mode})` : ''}: ${isKnown || isShape ? (err as Error).message : err}`;
}

/**
 * Which composite types are blocks, several properties at once: they have no custom property of their own
 * (unless written as the `font` shorthand), only their members do.
 *
 * ponytail: the kind belongs to the type, not to this adapter. It moves to the
 * core's type handlers when a second adapter needs it.
 */
const BLOCK_TYPES = new Set(['typography']);

/** The way out for a member that comes from a composite with no property for it, and that no block can say. */
const WRITE_OUT = 'Write out, member by member, its token and each composite behind it, with a token for each value';

/** The same beside another modifier. The chain is refused in a collection with a modifier written with light-dark(). */
const writeOut = (lightDark: ModeModifier[]) =>
  `${WRITE_OUT}, ${lightDark.length > 0 ? 'spell the modifiers with a selector or an at-rule, ' : ''}and use bind: 'chain'`;

/**
 * A declaration `declarations` writes, and the token whose description goes above it, if any.
 * `groupsOf` names the token whose groups' descriptions go above it, where that is earlier than
 * its description; `chained` marks what `bind: 'chain'` wrote; `who` is the lookup path of the
 * token or member the property was written for, which `collisions` compares.
 */
type Written = { prop: string; value: string; token?: string; groupsOf?: string; chained?: true; who?: string };

/** The text written for a property, by modifier and context. */
type Texts = Map<string, Map<string, Map<string, string>>>;
/** The properties that a block holds only because the text of the defaults is wrong there, each with the modifiers. */
type Mended = Map<string, Set<string>>;

/**
 * One declaration a mixin writes: the property, the path it reads, and what it reads there. `own` is the
 * custom property the value is read from (absent: the path's own).
 */
interface Entry {
  prop: string;
  lookup: string;
  own?: string;
}

/** What `bind: 'chain'` writes for one token: its head, its links (one per modifier that defines it) and the head's value. */
interface ChainedToken {
  head: string;
  links: ChainedLink[];
  /** `var(P1, var(P2, … <base>))`: the same text wherever it is written. */
  value: string;
  /** The modifiers whose blocks carry the token: `dependsOn()`'s `direct` and `through`. */
  modifiers: string[];
}

/** A link: its property, its modifier, the text of each defined step by context, and whether it needs flags. */
interface ChainedLink {
  modifier: string;
  prop: string;
  steps: Map<string, string>;
  conditional: boolean;
}

/** What `bind: 'chain'` decided for the tokens under one `@toghen contexts` path. */
interface ChainPlan {
  /** Every token under the path, in any context: a hole can leave one out of the default's. */
  lookups: string[];
  /** Tokens written as without the option, with a warning. */
  early: Set<string>;
  /** The modifiers whose blocks carry a token, or a member they change that is one reference in every context; `undefined` when the plan has nothing to say about it. */
  dependsOn(lookup: string): string[] | undefined;
  /** A chained token's declarations in the defaults (no modifier) or in a context's block; `undefined` for any other token. */
  write(lookup: string, modifier?: string, context?: string): Written[] | undefined;
  /** The flags of conditional links: in the block of a context, or in the defaults. */
  flags(modifier?: string, context?: string): Written[];
}

/** The local property a part sets for a token's own: `--_` and the name without its `--`. */
function local(property: string): string {
  return property.replace(/^--/, '--_');
}

/** The at-rules whose declarations are descriptors: CSS allows a `var()` in the value of a property, and in no descriptor. */
const DESCRIPTORS = /^(?:property|font-face|counter-style|font-palette-values)$/i;

function inDescriptor({ parent }: Node): boolean {
  return parent?.type === 'atrule' && DESCRIPTORS.test((parent as AtRule).name);
}

/** A name as a custom-property identifier: whitespace as `-`, anything an identifier cannot hold escaped. */
function ident(name: string): string {
  return name.replace(/\s+/g, '-').replace(/[^\w\u0080-\uffff-]/g, (c) => `\\${c}`);
}

/** A name as a layer name, an identifier on its own: {@link ident}, with a leading digit escaped too (`2x` → `\32 x`). */
function layerName(name: string): string {
  return ident(name).replace(/^(-?)(\d)/, (_, dash: string, digit: string) => `${dash}\\3${digit} `);
}

/** The names of the `@layer`s a node sits in, outermost first. An anonymous layer adds none. */
function enclosingLayers(node: Node): string[] {
  const names: string[] = [];
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === 'atrule' && (p as AtRule).name === 'layer' && (p as AtRule).params.trim()) names.unshift((p as AtRule).params.trim());
  }
  return names;
}

/** A refusal that carries the whole sentence. */
class BaseError extends Error {}

/**
 * A path as written, split at its `as value`: a path has no space before the `as`, so nothing that parses
 * without a form changes meaning. The forms that retired, and any other, are refused with the sentence for what replaces them.
 */
function splitForm(written: string): { path: string; form?: 'value' } {
  const match = /^([\s\S]*?)\s+as(?:\s+(\S+))?$/.exec(written.trim());
  if (!match) return { path: written.trim() };
  const [, path, form] = match;
  if (form === 'value') return { path, form };
  const instead =
    form === 'var'
      ? 't(path) already writes var(--name, literal); there is no form to ask for it'
      : form === 'longhands' || form === 'shorthand'
        ? 'write the declarations yourself with t(), or apply the group with @apply and @toghen mixins; the composites and typography options say how declare and contexts write a composite'
        : 'the only form is value';
  throw new BaseError(
    `Cannot read "${path}": ${form === undefined ? 'as takes a form' : `"as ${form}" is retired or unknown`}: ${instead}.`,
  );
}

/** A visitor is handed a proxy of the node, and the tree holds the node itself: the maps are keyed by the latter. */
const raw = <N extends Node>(node: N): N => (node as N & { proxyOf: N }).proxyOf;

/** A selector split on its top-level commas, quotes, brackets and parentheses respected. */
function splitSelector(selector: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  scan(selector, (i, c) => {
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(selector.slice(from, i));
      from = i + 1;
    }
  });
  parts.push(selector.slice(from));
  return parts;
}

/** Calls `visit` for every character of a selector that is not inside a quoted string. */
function scan(selector: string, visit: (i: number, c: string) => void): void {
  let quote = '';
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else visit(i, c);
  }
}

/** A description as a comment, written as authored; `*\/` is escaped so it cannot close the comment early. */
function comment(text: string): ChildProps {
  return { text: text.split('*/').join('*\\/') };
}

/** The member at a dotted address (`'0.color'`), `''` being the value itself. */
function getAt(value: unknown, at: string): unknown {
  return at === '' ? value : at.split('.').reduce<any>((v, key) => v?.[key], value);
}

/** Sets the member at a dotted address in place and returns the value; `''` replaces it. */
function setAt(value: unknown, at: string, member: unknown): unknown {
  if (at === '') return member;
  const keys = at.split('.');
  (getAt(value, keys.slice(0, -1).join('.')) as any)[keys[keys.length - 1]] = member;
  return value;
}

// Required by PostCSS to recognise this as a plugin object, not a factory.
toghenPlugin.postcss = true;
