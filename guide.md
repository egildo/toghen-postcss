# @toghen/postcss — User guide

> `@toghen/postcss` is Toghen's PostCSS plugin. It writes a design system's tokens into a stylesheet at build time, as custom properties, mixins and cascade layers. Its words are the words of the [glossary](https://codeberg.org/Toghen/lib/src/branch/main/model.md#glossary), and the [component model](https://codeberg.org/Toghen/lib/src/branch/main/model.md) explains them: a component is a group of tokens; a part is a state or a variant of it that changes some of them; a modifier, such as theme, is chosen for a whole page or area. Start with the [tutorial](./tutorial.md); keep the [reference](./reference.md) open for every option and message.

Every example uses the running example, the document `ds` in [the example's folder](https://codeberg.org/Toghen/lib/src/branch/main/example/). Installed, it is in `node_modules/@toghen/lib/example/`.

## Contents

- **Set up**
  - [Set up the pipeline](#set-up-the-pipeline)
- **Declare and read tokens**
  - [Declare the tokens and their modifiers](#declare-the-tokens-and-their-modifiers)
  - [Read one token in a rule](#read-one-token-in-a-rule)
  - [Write a text style](#write-a-text-style)
- **Components and parts**
  - [Write the mixins](#write-the-mixins)
  - [Style a component](#style-a-component)
  - [Add a part to a component](#add-a-part-to-a-component)
  - [Give one component its own spelling of a part](#give-one-component-its-own-spelling-of-a-part)
  - [Key a part on an ancestor's state](#key-a-part-on-an-ancestor-s-state)
  - [Style a part that lives on a child](#style-a-part-that-lives-on-a-child)
  - [Place a declaration between the rest and the parts](#place-a-declaration-between-the-rest-and-the-parts)
  - [Keep a lookup table out of the parts](#keep-a-lookup-table-out-of-the-parts)
- **Contexts**
  - [Use the spellings in your own rules](#use-the-spellings-in-your-own-rules)
  - [Make a component differ in one context](#make-a-component-differ-in-one-context)
  - [Letting the app choose the scheme](#letting-the-app-choose-the-scheme)
- **Options and output**
  - [Keep tiers as var() links](#keep-tiers-as-var-links)
  - [Declare tokens by hand](#declare-tokens-by-hand)
  - [Keep the reasons in the output](#keep-the-reasons-in-the-output)
  - [Make a token follow two modifiers](#make-a-token-follow-two-modifiers)
- **Build and migration**
  - [Theme a system with a map](#theme-a-system-with-a-map)
  - [When Lightning CSS runs after the plugin](#when-lightning-css-runs-after-the-plugin)
  - [When the build has no PostCSS](#when-the-build-has-no-postcss)
  - [Move a stylesheet off the old directives](#move-a-stylesheet-off-the-old-directives)
  - [Fail the build on a missing token](#fail-the-build-on-a-missing-token)
  - [Troubleshoot](#troubleshoot)

## Set up the pipeline

Install the plugin, `@toghen/lib` and the mixins polyfill, which expands `@apply` in the browsers that do not yet read mixins:

```sh
pnpm add -D @toghen/postcss @toghen/lib @csstools/postcss-mixins postcss
```

The packages need Node 24 or later, and are ESM only.

`@toghen/lib` is the plugin's peer, not its dependency: the plugin uses your copy, the one you build the system with below. One copy matters. The plugin recognises the errors of `@toghen/lib` by their class, and does not recognise a second copy's. A message can then name the wrong cause, and with `bind: 'chain'` one token that you added to the system by hand makes the whole `@toghen contexts` fail.

The sign of a second copy is the name of an error class in the message of a missing token, `Cannot resolve token "ds.nothing.color": PathNotFoundError: …`. `pnpm why @toghen/lib` lists the copies.

To use a commit not yet released, install both from their repositories by git URL, `git+https://codeberg.org/Toghen/postcss.git#main` and `git+https://codeberg.org/Toghen/lib.git#main`, as the [guide of `@toghen/lib`](https://codeberg.org/Toghen/lib/src/branch/main/guide.md#from-the-repository) shows. Allow both builds there: the setting differs between pnpm 10 and pnpm 11 or later.

List the plugins in one pipeline, in this order:

1. **A plugin that brings in other files**, such as an import plugin. A `@toghen mixins` or `@toghen spellings` that arrives after Toghen has written its mixins is reported and left as it is.
2. **Toghen.** It must see the whole sheet before any plugin that parses selectors or flattens nesting.
3. **The mixins polyfill.** Toghen writes the mixins before any plugin starts, so the polyfill finds them. Listed after the polyfill, Toghen still writes them, but nothing expands them.
4. **A nesting polyfill**, only for a target without native CSS nesting.

By default the polyfill removes the mixins and the `@apply` lines. Its option `preserve: true` keeps both beside the expansion, for browsers that read mixins themselves, and the stylesheet is larger.

Build the system from your token files. `load()` merges them in the order given, and names the collection after their folder, here `tokens`:

```ts
// tokens/system.js
import { readFile } from 'node:fs/promises';
import { load, Resolver } from '@toghen/lib';

const { document } = await load(['tokens/roles.tokens.json', 'tokens/button.tokens.json'], {
  read: (path) => readFile(path, 'utf8'),
});
export const system = new Resolver(document).resolveContextsToDesignSystem();
```

Token files give the defaults only. There is no modifier, so `@toghen contexts` writes one block and there is no `--when-` mixin. For modifiers and their contexts, such as a dark theme, load a resolver document instead. It is the form every task below uses. `resolveContextsToDesignSystem()` makes every context of every modifier switchable on its own:

```ts
const { document } = await load('tokens/ds.resolver.json', {
  read: (path) => readFile(path, 'utf8'),
});
export const system = new Resolver(document).resolveContextsToDesignSystem();
```

The guide of `@toghen/lib` shows [both forms](https://codeberg.org/Toghen/lib/src/branch/main/guide.md#start-from-token-files).

Put both plugins in the PostCSS configuration:

```javascript
// postcss.config.js
import postcssMixins from '@csstools/postcss-mixins';
import toghenPlugin from '@toghen/postcss';
import { system } from './tokens/system.js';

export default {
  plugins: [toghenPlugin({ system }), postcssMixins()],
};
```

With `postcss-cli` installed, run `pnpm exec postcss styles/input.css -o dist/output.css`. In Vite, the same two plugins go under `css.postcss.plugins`. A webpack `postcss-loader` takes them under `postcssOptions.plugins`. Run from code, the order is the same:

```ts
import postcss from 'postcss';
import postcssMixins from '@csstools/postcss-mixins';
import toghenPlugin from '@toghen/postcss';

const result = await postcss([toghenPlugin({ system }), postcssMixins()])
  .process(css, { from: 'styles/input.css' });
```

## Declare the tokens and their modifiers

Write `@toghen contexts` inside a layer for your tokens:

```css
@layer tokens {
    @toghen contexts;
}
```

It writes the defaults under `:root`, then one block for every context of every modifier. Each block is complete, so an element can set any context and be right, however it is nested. The start of the output:

```css
@layer tokens {
    @layer defaults, theme, density;
    @layer defaults {
        :root {
```

Inside the layer, the defaults and each modifier get a sublayer, in the resolver's order, so a later modifier wins whatever the selectors. The density layer:

```css
    @layer density {
        [data-density='regular'] {
            --space-sm: 8px;
            --button-padding-block: 8px;
            --field-padding-block: 8px
        }
        [data-density='compact'] {
            --space-sm: 4px;
            --button-padding-block: 4px;
            --field-padding-block: 4px
        }
    }
}
```

The default context gets no block when the document gives it no selector, because the defaults already hold its values. Any other context with no selector is reported, since nothing says where its block goes.

**Register the properties.** Add `registerProperties: true` to write an `@property` for each token of a colour, a length in pixels, a duration or a number. Input and output:

```css
@layer tokens {
    @toghen contexts surface;
}
```

```css
    @property --surface-raised {
        syntax: '<color>';
        inherits: true;
        initial-value: #ffffff
    }
```

It is off by default. A registered property always has an initial value, so a `var()` fallback never applies to it. Chain links and flags are never registered, and neither are font families, shadows, typography tokens or `rem` and `em` dimensions.

## Read one token in a rule

`t()` is the short form of `toghen()`, and the [reference](./reference.md) gives both. A read is written as the token's custom property, with the default's value as fallback:

```css
.label {
    color: t(text.default);
    background-color: t(surface.raised as value);
    border-color: t(surface.accent, theme=dark);
    font-size: t(type.label.fontSize);
}
```

```css
.label {
    color: var(--text-default, #1a1a1a);
    background-color: #ffffff;
    border-color: #5c9bff;
    font-size: var(--type-label-font-size, 0.875rem);
}
```

| Form | Written as |
|---|---|
| `t(text.default)` | `var(--text-default, #1a1a1a)`: the property, with the default's value |
| `t(surface.raised as value)` | the literal, `#ffffff` |
| `t(surface.accent, theme=dark)` | the literal of that context |
| `t(type.label.fontSize)` | a member of a composite, as the `var()` of its own property |

To read a value in two contexts at once, `t(space.sm, theme=dark density=compact)`, name the combination when you build the system: `resolveContextsToDesignSystem([{ theme: 'dark', density: 'compact' }])`.

The fallback is the token's value as the [`references`](./reference.md#references) option writes it: the literal by default, and under `references: 'var'` the `var()` of the token it refers to, so `t(hue.soft.bg)` is `var(--hue-soft-bg, var(--palette-orange-100))`. A read of a group that `@toghen contexts` does not declare then still follows the palette and its theme.

A token that a part changes is read through a local property of the component first, as [Style a component](#style-a-component) explains: `t(button.backgroundColor)` is `var(--_button-background-color, var(--button-background-color, #ffffff))`, so a rule you write inside the component follows its parts.

A part gives a border whole, so only a read of the whole border follows it. With a border in `button` and a thicker one in `button.hover`, `t(button.border.width)` stays at the width at rest, and the build warns. Read `t(button.border)`, or give the width a token of its own, `borderWidth`, in the group and in the part. If you want the width at rest, write `t(button.border.width as value)`.

In `@property` and `@font-face`, `t()` writes the value, since CSS allows no `var()` there.

## Write a text style

A typography token is one mixin. Under the default option, `block`, the mixin holds longhands. Under `typography: 'font'`, it holds the shorthand. With `@toghen mixins;`, described [next](#write-the-mixins), at the top of the stylesheet, a rule that applies the token gets these:

```css
.label {
    @apply --type-label;
}
```

```css
@mixin --type-label {
    font-family: var(--type-label-font-family, Inter, "Helvetica Neue", sans-serif);
    font-size: var(--type-label-font-size, 0.875rem);
    font-weight: var(--type-label-font-weight, 500);
    line-height: var(--type-label-line-height, 1.25)
}
```

```css
.label {
    font-family: var(--type-label-font-family, Inter, "Helvetica Neue", sans-serif);
    font-size: var(--type-label-font-size, 0.875rem);
    font-weight: var(--type-label-font-weight, 500);
    line-height: var(--type-label-line-height, 1.25)
}
```

With `typography: 'font'`, the token is one custom property, `--type-label`, and the mixin writes the shorthand:

```css
@mixin --type-label {
    font: var(--type-label, 500 0.875rem/1.25 Inter, "Helvetica Neue", sans-serif)
}
```

```css
.label {
    font: var(--type-label, 500 0.875rem/1.25 Inter, "Helvetica Neue", sans-serif)
}
```

A group with a typography key, such as `button.font`, writes the same choice. The longhands under `block`:

```css
    font-family: var(--button-font-font-family, Inter, "Helvetica Neue", sans-serif);
    font-size: var(--button-font-font-size, 0.875rem);
    font-weight: var(--button-font-font-weight, 500);
    line-height: var(--button-font-line-height, 1.25);
```

The shorthand under `font`:

```css
    font: var(--button-font, 500 0.875rem/1.25 Inter, "Helvetica Neue", sans-serif);
```

The shorthand cannot carry some members, such as letter spacing. Those are written beside it.

A text style is one whole value. If `button.font` has a letter spacing and `button.hover.font` has none, the letter spacing goes back to `normal` on hover, and the same holds for a style that a context gives. To keep the spacing, state it in the second style too. The [reference](./reference.md#a-text-style-is-one-whole-value) has the rule for each member.

## Write the mixins

Write `@toghen mixins;` at the top of the stylesheet, outside every rule and layer. A mixin has no place in the cascade, and the polyfill ignores one in a layer, so the directive is refused inside either.

```css
@toghen mixins;
```

It writes one mixin for each group whose own tokens are all named as CSS properties, such as `backgroundColor`. The mixin is named by the group's path, such as `--button-icon` for `button.icon`. It also writes a mixin for each part, for each typography token, and a `--when-` mixin for each context with a selector:

```css
@mixin --button-icon {
    color: var(--button-icon-color, #666666);
    @contents
}
```

The `@contents` line is where a block given to `@apply` lands; see [Place a declaration between the rest and the parts](#place-a-declaration-between-the-rest-and-the-parts). A mixin name is a path with the custom-property rule, so two paths can give one name, as `fact.strip` and `fact-strip`. The build then stops and names both, because the polyfill would drop both definitions.

```css
@mixin --when-theme-dark {
    &:where([data-theme='dark'], [data-theme='dark'] *) {
        @contents
    }
}
```

**Name a component's tokens as CSS properties.** One key that is no property, such as `size` in `button.icon`, leaves the whole group without a mixin, and an `@apply --button-icon;` stays in the output. Where the stylesheet has that `@apply`, the build warns:

```text
[@toghen/postcss] The group "button.icon" gets no mixin, and the stylesheet applies --button-icon: "size" is no CSS property, and a mixin declares every key of its group. Rename it, move it to a group of its own, or keep it out of the mixin with $extensions["com.toghen"].css.write: false.
```

What to do depends on the key:

- **A key that is no property** goes in a subgroup, such as `button.icon.box.size`, which you read with `t(button.icon.box.size)`.
- **A key that is a property, used for something else**, such as a `scale` that you read inside a `transform`, stays where it is and gets `"$extensions": { "com.toghen": { "css": { "write": false } } }`. The mixin leaves the token out, and `t()` still reads it. See [`css.write`](./reference.md#css-write).

In a part, a key that is no property is left out alone, also with no message, unless the group has a token of that name at rest.

## Style a component

Apply a group's mixin in the rule that styles the component. `@apply` expands in place, so the rule gets the group's declarations, then its parts as nested rules:

```css
@layer tokens {
    @toghen contexts;
}

@toghen mixins;

.button {
    display: inline-flex;
    @apply --button;
}

.button-icon {
    @apply --button-icon;
}
```

```css
.button {
    display: inline-flex;
    --_button-background-color: initial;
    --_button-color: initial;
    background-color: var(--_button-background-color, var(--button-background-color, #ffffff));
    color: var(--_button-color, var(--button-color, #1a1a1a));
    padding-block: var(--button-padding-block, 8px);
    border-radius: var(--button-border-radius, 6px);
    font-family: var(--button-font-font-family, Inter, "Helvetica Neue", sans-serif);
    font-size: var(--button-font-font-size, 0.875rem);
    font-weight: var(--button-font-font-weight, 500);
    line-height: var(--button-font-line-height, 1.25);
    &:where([data-variant='primary']) {
        --_button-background-color: var(--button-primary-background-color, #1a66e6);
        --_button-color: var(--button-primary-color, #ffffff)
    }
    &:where(:hover) {
        --_button-background-color: var(--button-hover-background-color, #e0ebfc)
    }
    &:where(:active) {
        --_button-background-color: var(--button-pressed-background-color, #e0ebfc);
        --_button-color: var(--button-pressed-color, #666666)
    }
    &:where(:is(:disabled, [aria-disabled='true'])) {
        --_button-color: var(--button-disabled-color, #666666)
    }
    &:where([aria-pressed='true']) {
        --_button-background-color: var(--button-selected-background-color, #e0ebfc)
    }
    &:where([aria-pressed='true']) {
        &:where(:hover) {
            --_button-background-color: var(--button-selected-hover-background-color, #1a66e6)
        }
    }
}
.button-icon {
    color: var(--button-icon-color, #666666)
}
```

This is the expanded sheet, without the `@apply` lines. Each token that a part changes is read through a local property first: `var(--_button-background-color, var(--button-background-color, #ffffff))`. A part sets the local property, and the button resets it to `initial`, which in a custom property means no value, so the read falls back to the property the theme declares. The theme stays on `--button-background-color`, and the part stays on the element:

- A button inside a primary button starts from its own rest, because its rule resets the local property.
- A child group still receives its component's part by inheritance. A token such as `button.pressed.icon.color` reaches the icon inside a pressed button, because the reset of a token sits in the component whose parts change it, here the button.
- A token no part changes is read as before, `var(--button-padding-block, 8px)`.

With `preserve: true` the `@apply` lines would stay beside the expansion. A child is a group of its own, so `.button-icon` applies `--button-icon`. The [tutorial](./tutorial.md) builds this page in a browser.

## Add a part to a component

A part is a subgroup whose key is a value of the vocabulary. Write the subgroup with the tokens it changes, and make sure the vocabulary names its key. The `hover` part of `button` and the vocabulary at the document root:

```json
    "hover": {
      "backgroundColor": {
        "$type": "color",
        "$value": "{surface.selected}"
      }
    },
```

```json
{
  "$extensions": {
    "com.toghen": {
      "css": {
        "parts": {
          "variant": {
            "primary": "[data-variant='primary']"
          },
          "state": {
            "hover": ":hover",
            "pressed": ":active",
            "disabled": ":is(:disabled, [aria-disabled='true'])"
          },
          "selection": {
            "selected": "[aria-pressed='true']"
          }
        }
      }
    }
  }
}
```

A part's tokens re-point the rest where the rest has a twin. The part sets the button's local property, `--_button-background-color`, which the rest reads before the theme's `--button-background-color`. `--button` writes the same declarations under `:hover`:

```css
@mixin --button-hover {
    --_button-background-color: var(--button-hover-background-color, #e0ebfc)
}
```

```css
    &:where(:hover) {
        --_button-background-color: var(--button-hover-background-color, #e0ebfc)
    }
```

A token with no twin at rest sets its own property. `field.disabled` has only `opacity`, so its mixin writes the property:

```css
@mixin --field-disabled {
    opacity: var(--field-disabled-opacity, 0.5)
}
```

A group can have parts and no rest of its own, when its rest comes from elsewhere, such as a recipe it composes. It still gets a mixin, with the parts in the vocabulary's order. A chip that defines only its hover and pressed backgrounds:

```css
@mixin --chip {
    @contents;
    &:where(:hover) {
        background-color: var(--chip-hover-background-color, #e0ebfc)
    }
    &:where(:active) {
        background-color: var(--chip-pressed-background-color, #1a66e6)
    }
}
```

Each part sets its own property, so the recipe's value shows until a part applies. Apply `--chip` after the recipe.

A text style in a part may hold a member that the style at rest lacks, such as a letter spacing in `hover.font`, and the part sets it. A member that it leaves out does not stay as it is at rest: see [Write a text style](#write-a-text-style).

When two parts match at once, the token with more parts wins. On a tie, the one whose latest differing axis comes later in the vocabulary wins. So, when you write a vocabulary:

- **Declare the `variant` axis first and the state axes after.** A state then wins over a variant.
- **Order the values of one axis.** Two of them can match at once in a browser, as `:hover` and `:active` do, and the value declared later wins.
- **Nest a value's own state inside the value**, so the value keeps its look under a state. The example does this for `selected`, a value of the `selection` axis: the rule of `button.selected.hover` comes after every rule of one part.

Nothing else decides: not the weight of a spelling, such as an id against a `:hover`, and not the key order in your document. The [reference](./reference.md#part-spellings) says how the order of the mixin's rules carries this.

## Give one component its own spelling of a part

A group reads the vocabulary of every holder above it. A holder below overrides one entry and keeps the rest. The field's `disabled` replaces the root's spelling with its own:

```json
    "$extensions": {
      "com.toghen": {
        "css": {
          "parts": {
            "state": {
              "disabled": ":has(> input:disabled)"
            }
          }
        }
      }
    },
```

```css
.field {
    background-color: var(--field-background-color, #ffffff);
    color: var(--field-color, #1a1a1a);
    padding-block: var(--field-padding-block, 8px);
    border-radius: var(--field-border-radius, 6px);
    &:where(:has(> input:disabled)) {
        opacity: var(--field-disabled-opacity, 0.5)
    }
}
```

The field keeps the `variant` and `selection` axes from the root.

## Key a part on an ancestor's state

Sometimes the attribute sits on an ancestor and the element inside follows it: a badge takes the variant of the card around it. The badge never carries `data-variant`, so the root's spelling `[data-variant='primary']`, appended to `.badge`, would never match. Spell the axis again on the badge's group, with `&` standing for the badge:

```json
  "badge": {
    "$extensions": {
      "com.toghen": {
        "css": {
          "parts": {
            "variant": {
              "primary": ".card:where([data-variant='primary']) &",
              "quiet": ".card:where([data-variant='quiet']) &"
            }
          }
        }
      }
    },
    "color": { "$type": "color", "$value": "{color.ink}" },
    "primary": { "color": { "$type": "color", "$value": "{color.accent}" } },
    "quiet": { "color": { "$type": "color", "$value": "{color.strong}" } }
  }
```

`@apply --badge;` is then the whole stylesheet. The parts land under the card, and no rule is left on the badge alone:

```css
.badge {
    --_badge-color: initial;
    color: var(--_badge-color, var(--badge-color, #1a1a1a));
    &:where(.card:where([data-variant='primary']) &) {
        --_badge-color: var(--badge-primary-color, #1a66e6)
    }
    &:where(.card:where([data-variant='quiet']) &) {
        --_badge-color: var(--badge-quiet-color, #144fbd)
    }
}
```

The spelling sits inside `:where()`, with its own `&` standing for the badge, so the rule weighs what `.badge` weighs, like every part rule, and the order of the rules decides between them. Writing these rules by hand, as `.card[data-variant='primary'] .badge { @apply --badge-primary; }`, works too. But if the axis is still spelled for the badge itself, `@apply --badge` also writes `&[data-variant='primary']` rules that never match.

The opposite case, a state that sits on a child, is the next section.

## Style a part that lives on a child

A field's states sit on its input, so `.field:hover` would never match. The wrapper writes the selector and applies the part's mixin:

```css
.field {
    @apply --field;
}

.field:has(> input:focus-visible) {
    @apply --field-focus;
}
```

```css
.field:has(> input:focus-visible) {
    outline-color: var(--field-focus-outline-color, #1a66e6)
}
```

`focus` is not a value of the vocabulary, so `field.focus` is a plain child group with a mixin of its own, `--field-focus`.

The same shape serves two cases that look different.

**A state read from a preceding sibling.** CSS reaches a later sibling only from the earlier one, so a switch's thumb that moves when its input is checked, or a label that dims after a disabled control, is written with the sibling combinator and the part's mixin:

```css
.input:checked ~ .thumb {
    @apply --switch-thumb-checked;
}

.input:disabled ~ .label {
    @apply --label-disabled;
}
```

**A native state that should look like a part you already have.** A checkbox's `:indeterminate` looks like `selected`, but `selected` is spelled for every component, and adding `:indeterminate` to that spelling would make every component selected on it. The component adds the selector itself, and applies the part's mixin:

```css
.input:indeterminate {
    @apply --checkbox-selected;
}
```

The document's spelling is unchanged, and the extra spelling lives in the component's stylesheet. The mixin writes the part's whole group, so no property is listed by hand.

## Place a declaration between the rest and the parts

A setting from outside the component, such as a container's control height, must beat the component's rest and lose to its parts. Written after `@apply`, it lands after the nested part rules. Give `@apply` a block instead. A group's mixin marks a place with `@contents`, after its own declarations and before its parts, and the block lands there:

```css
.button {
    @apply --button {
        height: var(--control-height);
    }
}
```

`@apply --button;` with no block inserts nothing. A part's mixin has no `@contents`: write what a part needs in your own rule for that part.

## Keep a lookup table out of the parts

A vocabulary on the document root reads every group as a possible component. A table of values that is no component can hold keys that are vocabulary values by chance. `hue.plain.solid.bg`, where `plain` and `solid` are both `variant` values, nests two parts of one axis. The group's mixins are left out and the build says which group and why:

```text
[@toghen/postcss] Cannot write the mixins of "hue": Path 'hue.plain.solid.bg' nests two parts of axis 'variant': 'plain' and 'solid'. Give the group "com.toghen": { "css": { "parts": false } }, or rename a key.
```

The other groups are written as usual. Give the table `parts: false`, and no key under it is a part:

```json
"hue": {
  "$extensions": { "com.toghen": { "css": { "parts": false } } },
  "plain": { "solid": { "bg": { "$type": "color", "$value": "{palette.orange.100}" } } }
}
```

A group lower down that declares a vocabulary of its own starts again from it.

## Use the spellings in your own rules

Write `@toghen spellings;` at the top of the stylesheet, outside every rule and layer, to name every spelling of the vocabulary and of the contexts. Your own rules can then use a state or a context by name, and stay in step with the document:

```css
@toghen spellings;

.toolbar .button:--state-hover { outline: 1px solid; }
:--theme-dark .logo { filter: invert(1); }
@media (--input-fine) { .button { min-height: 24px; } }
```

It writes `@custom-selector` for a selector spelling and `@custom-media` for a `@media` one:

```css
@custom-selector :--state-hover :hover;
@custom-selector :--theme-dark [data-theme='dark'];
@custom-media --input-fine (pointer: fine);
```

A value of the root vocabulary is named `--<axis>-<value>`, a value a group overrides `--<group>-<axis>-<value>`, and a context `--<modifier>-<context>`. A spelling with `&` and an `@supports` or `@container` spelling have no named form; the output says so in a comment. No browser reads these rules yet, so add the polyfills, after Toghen:

```sh
pnpm add -D postcss-custom-media postcss-custom-selectors
```

```javascript
plugins: [toghenPlugin({ system }), postcssMixins(), postcssCustomMedia(), postcssCustomSelectors()]
```

The mixins keep the literal spellings, so a stylesheet that does not write `@toghen spellings` needs neither polyfill.

## Make a component differ in one context

A `--when-` mixin wraps its contents in a context's selector, with `:where()`, which adds no specificity to the rule:

```css
.card {
    background-color: t(surface.raised);
    @apply --when-theme-dark {
        border: 1px solid t(surface.accent);
    }
}
```

```css
.card {
    background-color: var(--surface-raised, #ffffff);
    &:where([data-theme='dark'], [data-theme='dark'] *) {
        border: 1px solid var(--surface-accent, #1a66e6)
    }
}
```

## Letting the app choose the scheme

A theme spelled as a media query lets only the operating system choose. For two contexts that are a light and a dark, spell the modifier with `lightDark` instead of a selector or an at-rule:

```json
"theme": {
  "default": "day",
  "contexts": { "day": [], "night": [ { "color": { "bg": { "$value": { "colorSpace": "srgb", "components": [0, 0, 0] } } } } ] },
  "$extensions": { "com.toghen": { "css": { "lightDark": { "light": "day", "dark": "night" } } } }
}
```

`@toghen contexts` then writes no block for `theme`; each colour it varies is one pair in the defaults:

```css
:root { --color-bg: light-dark(#ffffff, #000000) }
```

`light-dark()` follows the used `color-scheme`, which the app sets on any element. `:root { color-scheme: light dark; }` follows the system; `color-scheme: light` or `color-scheme: dark` on any element chooses for that element and its descendants. The plugin writes no `color-scheme`, and without one the light side shows.

Only colours can be paired, and no mixin or spelling is written for the modifier (a comment says so). One `color-scheme` moves every modifier spelled this way, so a colour that two of them change is paired from both light and both dark. A media-query spelling remains the choice for browsers older than 2024, which do not know `light-dark()`.

## Keep tiers as var() links

By default a reference is followed to its end, so every tier comes out as the same literal. With `references: 'var'`, each tier points at the tier below:

```css
:root {
    @toghen declare ds.button.primary;
}
```

```css
:root {
    --button-primary-background-color: var(--surface-accent);
    --button-primary-color: var(--text-on-accent);
}
```

## Declare tokens by hand

`@toghen declare` writes a group, a token collection or one token as custom properties, in a rule you write. Named with a context, it writes only what differs from the defaults. `from` names the context the rule sits in, and then the values written are the ones that differ from that context's:

```css
.card {
    @toghen declare ds.space;
}

[data-density='compact'] .card {
    @toghen declare ds.space, density=compact;
}

[data-theme='dark'] .panel {
    @toghen declare ds.text, theme=light from theme=dark;
}
```

```css
.card {
    --space-sm: 8px;
}

[data-density='compact'] .card {
    --space-sm: 4px;
}

[data-theme='dark'] .panel {
    --text-default: #1a1a1a;
    --text-muted: #666666;
}
```

## Keep the reasons in the output

`descriptions: 'comment'` writes each token's `$description` above its custom property, so the sheet explains its values. A context block repeats a description only when its text differs from the defaults' description. Input and output:

```css
@layer tokens {
    @toghen contexts surface;
}
```

```css
@layer tokens {
    @layer defaults, theme, density;
    @layer defaults {
        :root {
            /* Cards, menus and the face of a control: one step above the page. */
            --surface-raised: #ffffff;
            --surface-accent: #1a66e6;
            --surface-selected: #e0ebfc
        }
    }
    @layer theme {
        [data-theme='light'] {
            --surface-raised: #ffffff;
            --surface-accent: #1a66e6;
            --surface-selected: #e0ebfc
        }
        [data-theme='dark'] {
            --surface-raised: #2b2b2b;
            --surface-accent: #5c9bff;
            --surface-selected: #26364d
        }
    }
}
```

## Make a token follow two modifiers

A token can change under two modifiers. In the striped example, `surface.stripe` changes under `theme` and under `density`, and the defaults alone cannot hold both. Without the option, the build warns:

```css
@layer tokens {
    @toghen contexts surface.stripe;
}
```

```text
[@toghen/postcss] --surface-stripe changes under 'theme' and 'density'. Written as resolved values, the later block wins where both apply, which is right only if its value does not depend on both. Use references: 'var', or declare the combination yourself.
```

Here the contexts hold plain values and no references, so `references: 'var'` only gives another warning, shown below. The way out is the chain.

With `bind: 'chain'`, the token's property is composed from one link property per modifier. It needs a system built from a resolver document, as `resolveContextsToDesignSystem()` gives:

```css
@layer tokens {
    @toghen contexts surface.stripe;
}
```

```css
@layer tokens {
    @layer defaults, theme, density;
    @layer defaults {
        :root {
            --surface-stripe: var(--surface-stripe--density, var(--surface-stripe--theme, #f5f5f5))
        }
    }
    @layer theme {
        [data-theme='light'] {
            --surface-stripe--theme: initial;
            --surface-stripe: var(--surface-stripe--density, var(--surface-stripe--theme, #f5f5f5))
        }
        [data-theme='dark'] {
            --surface-stripe--theme: #242424;
            --surface-stripe: var(--surface-stripe--density, var(--surface-stripe--theme, #f5f5f5))
        }
    }
    @layer density {
        [data-density='regular'] {
            --surface-stripe--density: initial;
            --surface-stripe: var(--surface-stripe--density, var(--surface-stripe--theme, #f5f5f5))
        }
        [data-density='compact'] {
            --surface-stripe--density: #ececec;
            --surface-stripe: var(--surface-stripe--density, var(--surface-stripe--theme, #f5f5f5))
        }
    }
}
```

- `--surface-stripe` is what components read. `--surface-stripe--theme` and `--surface-stripe--density` are links, each written only by its modifier's blocks.
- `initial` says that a context defines no value, so a light element inside a dark one does not inherit the dark value.
- The chain's behaviour in nested elements is checked in browsers. See [the measurements](./measurements/RESULTS.md).

Only a token's own property is chained. A text style, or the property of a member such as `--card-border-color`, is not. Where two modifiers change one of these, one block wins whole, and the build warns:

```text
[@toghen/postcss] Cannot chain "ds.card.border" (color): only a token's own property is chained, not a text style or a member of a composite. Modifiers: theme, density. Each block writes it whole, bound early: where two of them apply, one wins whole.
```

Under `references: 'resolve'`, where the blocks of both write the property, the message is the one at the start of this section.

Give each member that changes a token of its own, and refer to it under `references: 'var'`. A border with the colour `{line.color}` and the width `{line.width}` follows the theme for one and the density for the other.

Without the option, the build also says when one modifier changes a token and a second gives it back as it is by default. The block of the second leaves such a token out, so where both apply the value of the first stays:

```text
[@toghen/postcss] --surface-stripe changes under 'theme', and 'density' gives it back as by default, so the block of 'density' leaves it out: where both apply, the value of 'theme' stays. Use bind: 'chain', or declare the combination yourself.
```

This one stops the build under `onUnresolved: 'throw'`.

Six more are only warnings. Under `references: 'var'`, both modifiers can write a value of their own, and the later block, also that of its default context, takes the earlier one's away:

```text
[@toghen/postcss] --surface-stripe changes under 'theme' and 'density', and the later block wins where both apply, with a value that is not the one of the two together. Use bind: 'chain', or declare the combination yourself.
```

And a token can change only where two modifiers both apply. For example, compact points it at a token of the same value, and dark changes that one:

```text
[@toghen/postcss] --surface-stripe changes where 'theme' and 'density' both apply, and under neither alone, so the blocks of both leave it out: where both apply, the value without the two stays. Use bind: 'chain', or declare the combination yourself.
```

A token can also have no value in one context, where the other modifier gives it one. For example, only light and compact give it a value. No block writes it under dark, so where dark and compact both apply light's value stays:

```text
[@toghen/postcss] --surface-stripe has no value in context 'dark' of 'theme' alone, so no block writes it there. Where a context of 'density' that gives it one applies too, another value stays. Use bind: 'chain', or declare the combination yourself.
```

Giving the token a value under dark is the simpler way out.

Under `references: 'var'`, dark can also point a border at a whole other border, and compact can change that one. `line.thick` has no property for its colour, since `thick` is no border property. So dark's block holds the colour itself, and no `var()` follows compact:

```text
[@toghen/postcss] --card-border-color changes under 'theme', which takes it from a composite that has no property for it, and 'density' changes that composite: the block of 'theme' holds the value without 'density', and it stays where both apply. Write that composite out member by member, with a token for each value that changes, or declare the combination yourself.
```

Give `line.thick` the colour `{ink.thick}`, and let compact change `ink.thick`. Dark's block then holds `var(--ink-thick)`, which follows.

The same border can go wrong where the modifier that gives the value by default is left out. In this case and the next, `density` comes before `theme` in the document's `resolutionOrder`. `card.border` is `{line.thin}` in every context. Compact makes `line.thin` 3px wide, and dark gives it whole again, with another colour and the width it has by default:

```text
[@toghen/postcss] --card-border-width changes under 'density', and comes from a composite that has no property for it. 'theme' changes a composite on the way there, or points to another, and gives it the value by default, so the block of 'theme' leaves it out: where both apply, the value of 'density' stays. Write out, member by member, its token and each composite behind it, with a token for each value, and use bind: 'chain', or declare the combination yourself.
```

Give `line.thin` the width `{thin.width}`, and `card.border` the width `{card.width}`, which is `{thin.width}`. Do the same for the other members. Compact and dark then change `thin.width`, and `bind: 'chain'` combines the two.

Last, a member of such a border can be wrong in one context alone, and the line that repairs it would undo another modifier. The build then writes no line, and says so. The way out is the same:

```text
[@toghen/postcss] --card-border-width is wrong in context 'dark' of 'theme'. It comes from a composite that has no property for it, has the value by default there, and is written with a token that changes there. No line repairs it: where 'density' applies too, it would take a right value away. Write out, member by member, its token and each composite behind it, with a token for each value, and use bind: 'chain', or declare it yourself.
```

## Theme a system with a map

The same resolver document with another overrides map gives another stylesheet. The map sends a file reference, as the document writes it, to another file. The example's [warm.overrides.json](https://codeberg.org/Toghen/lib/src/branch/main/example/warm.overrides.json) reads `roles.warm.tokens.json` wherever the document says `roles.tokens.json`. Build the system twice, once with the map, and run the plugin once per system:

```ts
import { readFile, writeFile } from 'node:fs/promises';
import postcss from 'postcss';
import postcssMixins from '@csstools/postcss-mixins';
import toghenPlugin from '@toghen/postcss';
import { load, Resolver } from '@toghen/lib';

const read = (path) => readFile(path, 'utf8');
const stylesheet = async (out, overrides) => {
  const { document } = await load('tokens/ds.resolver.json', { read, overrides });
  const system = new Resolver(document).resolveContextsToDesignSystem();
  const result = await postcss([toghenPlugin({ system }), postcssMixins()])
    .process(await read('styles/app.css'), { from: 'styles/app.css', to: out });
  await writeFile(out, result.css);
};

await stylesheet('dist/app.css');
await stylesheet('dist/app.warm.css', JSON.parse(await read('tokens/warm.overrides.json')));
```

A bundler does the same with two entry points, each with its own PostCSS configuration and its own system.

What changes is the values. The warm file has another `surface.accent`, `#e6661a` for `#1a66e6`. Its custom property moves in the defaults and in the light theme. So does every token that refers to it, such as `--button-primary-background-color`, and so does every fallback that reads one of those tokens in a mixin.

What does not change is the shape: every rule, every mixin, every selector and every property name is the same in both stylesheets. A component written against one theme works against the other. The dark theme still applies on top, from its own file, which the map leaves alone. The guide of `@toghen/lib` explains [the map](https://codeberg.org/Toghen/lib/src/branch/main/guide.md#theme-a-system-with-a-map).

## When Lightning CSS runs after the plugin

Lightning CSS often runs after PostCSS without being asked for. Vite 8 minifies a production build's CSS with it by default, and Parcel, Turbopack and Tailwind's optimise step run it too. It keeps what the plugin writes, except the `light-dark()` pairs and the comments. It must never see a stylesheet before the plugin does.

**List the plugin before anything that runs Lightning CSS**, a PostCSS plugin such as Tailwind's included. Lightning CSS reads a number after a dot as a number, so it prints `t(palette.orange.100)` as `t(palette.orange.1)` and `t(elevation.raised.0.color)` as `t(elevation.raised0.color)`. The plugin then reports a token that is not found, or reads another token that has the new path. Vite's `css.transformer: 'lightningcss'` runs no PostCSS at all, so keep its default, `'postcss'`.

**Exclude the lowering of `light-dark()`.** Vite 8's default targets (`baseline-widely-available`: Chrome 111, Firefox 114, Safari 16.4) are older than `light-dark()`, and at such targets Lightning CSS rewrites each pair:

```css
:root{--color-bg:var(--lightningcss-light,#fff)var(--lightningcss-dark,#000)}
```

It declares the two flags only beside a `color-scheme` in the stylesheet it processes, and the plugin writes none. Measured in Chromium and WebKit (claim 9 in the [measurements](./measurements/RESULTS.md)):

- With no `color-scheme` in that stylesheet, the property is two colours side by side, invalid wherever it is read. A background is transparent and a text colour is inherited, even where the app sets `color-scheme` in another stylesheet.
- With one, the pair is decided where the token is declared, the root. A subtree that sets its own `color-scheme` keeps the root's side.

Exclude the feature, and the pairs reach the browser as the plugin wrote them:

```javascript
// vite.config.js
import { Features } from 'lightningcss';

export default {
  css: { lightningcss: { exclude: Features.LightDark } },
};
```

Vite hands `css.lightningcss` to its minifier as well. `lightningcss` is Vite's own dependency, so add it to your dev dependencies to import `Features`. A direct `transform()` call takes the same `exclude`. Excluded, `light-dark()` works only in the browsers that know it. For older ones, spell the modifier as a media query.

**Use Lightning CSS 1.33.0 or later where an `@apply` reaches it.** The polyfill's `preserve: true` keeps each `@apply` beside its expansion. Lightning CSS 1.32.0 moved an `@apply` out of its rule when it flattened nesting, and 1.33.0 keeps it in place. Vite 8.3.8 depends on `lightningcss` ^1.33.0. The mixins themselves are expanded by then, since the polyfill runs in PostCSS first.

**Comments are dropped**, minified or not, so the descriptions that `descriptions: 'comment'` writes do not reach the built stylesheet.

Every custom property, a chain's empty flags (`--scheme--dark: ;`) and the layer order survive. Lightning CSS folds a layer order statement into the blocks that follow it, and the cascade order stays the same. `test/lightningcss.test.ts` runs the running example's outputs, a chain's flags and a `light-dark()` pair through Lightning CSS 1.33.0 and checks this.

## When the build has no PostCSS

Bun, Rspack and a script that calls Lightning CSS have no PostCSS step to list the plugin in. Let the build run Toghen and the mixins polyfill on the text of each CSS file, and give the result to Lightning CSS. PostCSS is still installed and still does the work, as a library that your code calls. There is no PostCSS configuration.

Install what the script imports. Bun and Rspack hold their own Lightning CSS, so leave `lightningcss` out there:

```sh
pnpm add -D @toghen/postcss @toghen/lib @csstools/postcss-mixins postcss lightningcss
```

Set `"type": "module"` in your `package.json`, which `pnpm init` may leave out. Without it Rspack cannot load the files below, and stops with `ERR_REQUIRE_ASYNC_MODULE`.

The script is two small files, since Bun and Rspack need only the first. It turns the text of one file into CSS, with the `system` of [Set up the pipeline](#set-up-the-pipeline):

```javascript
// compile.js
import postcss from 'postcss';
import postcssMixins from '@csstools/postcss-mixins';
import toghenPlugin from '@toghen/postcss';
import { system } from './tokens/system.js';

const pipeline = postcss([toghenPlugin({ system }), postcssMixins()]);

export async function compile(css, from) {
  const result = await pipeline.process(css, { from });
  for (const warning of result.warnings()) console.warn(String(warning));
  return result.css;
}
```

The second hands Lightning CSS each file already compiled, the imported ones too:

```javascript
// build.js
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { bundleAsync, Features } from 'lightningcss';
import { compile } from './compile.js';

const { code, warnings } = await bundleAsync({
  filename: 'styles/app.css',
  minify: true,
  exclude: Features.LightDark,
  resolver: { read: async (file) => compile(await readFile(file, 'utf8'), file) },
});
for (const { message, loc } of warnings) console.warn(`${loc.filename}:${loc.line}: ${message}`);
await mkdir('dist', { recursive: true });
await writeFile('dist/app.css', code);
```

Run it with `node build.js`. The CSS is the one that PostCSS followed by Lightning CSS writes: `test/recipe.test.ts` runs these two files and compares. `exclude` keeps `light-dark()` as written when you add `targets`, for the reason in [When Lightning CSS runs after the plugin](#when-lightning-css-runs-after-the-plugin).

**In Bun**, `compile` goes in a plugin:

```javascript
// bun.build.js
import { compile } from './compile.js';

const toghen = {
  name: 'toghen',
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, async ({ path }) => ({
      contents: await compile(await Bun.file(path).text(), path),
      loader: 'css',
    }));
  },
};

await Bun.build({ entrypoints: ['styles/app.css'], outdir: 'dist', minify: true, plugins: [toghen] });
```

Run it with `bun bun.build.js`. Bun 1.5.0 keeps `light-dark()` as written. Bun 1.4.5 rewrites each pair for a browser, its default target, as Lightning CSS does, `var(--buncss-light,#fff)var(--buncss-dark,#000)`, with the same faults. There, build the stylesheet on its own, apart from the scripts for the browser, and add `target: 'bun'`.

**In Rspack**, `compile` goes in a loader:

```javascript
// toghen-loader.js
import { compile } from './compile.js';

export default function toghenLoader(css) {
  const done = this.async();
  compile(css, this.resourcePath).then((out) => done(null, out), done);
}
```

```javascript
// rspack.config.js
import { rspack } from '@rspack/core';

export default {
  mode: 'production',
  entry: './main.js',
  module: {
    rules: [{ test: /\.css$/, type: 'css/auto', use: ['./toghen-loader.js'] }],
  },
  optimization: {
    minimizer: [
      new rspack.SwcJsMinimizerRspackPlugin(),
      new rspack.LightningCssMinimizerRspackPlugin({ minimizerOptions: { exclude: { lightDark: true } } }),
    ],
  },
};
```

Here `main.js` imports `styles/app.css`. In production Rspack minifies the CSS with Lightning CSS, which rewrites `light-dark()` unless `exclude` is there. A list of minimizers replaces the default one, and so names the one for scripts as well. If your rule has `builtin:lightningcss-loader` too, list it before Toghen's loader, since the last one in `use` runs first, and give its `options` the same `exclude`.

**In Vite, do not use the recipe.** Vite has PostCSS inside. Keep `css.transformer` at its default and list the two plugins in `vite.config.js`, with no other file:

```javascript
// vite.config.js
import postcssMixins from '@csstools/postcss-mixins';
import toghenPlugin from '@toghen/postcss';
import { Features } from 'lightningcss';
import { system } from './tokens/system.js';

export default {
  css: {
    postcss: { plugins: [toghenPlugin({ system }), postcssMixins()] },
    lightningcss: { exclude: Features.LightDark },
  },
};
```

A Vite plugin that calls `compile` misses every file that another stylesheet imports. Vite reads an `@import` from disk itself, and no plugin's `transform` sees that file. Say `app.css` imports this one:

```css
.label { color: t(text.default); background-color: t(palette.orange.100); }
```

The build ends with no error and no warning, and writes the reads as they were, the second with its number cut:

```css
.label{color:t(text.default);background-color:t(palette.orange.1)}
```

It is so with `css.transformer: 'lightningcss'` and with the default. With the configuration above, the same file gives `color:var(--text-default,#1a1a1a)`.

**What the recipe does not do.** Each file is compiled alone, so:

- **A layer given on an `@import` is not seen.** With `@import './tokens.css' layer(tokens);`, a bare `@toghen contexts;` in `tokens.css` is written without its sublayers `defaults`, `theme` and `density`, so a later modifier no longer wins whatever the selectors. Write the layer inside the file, `@layer tokens { @toghen contexts; }`, and import it plainly.
- **Each file that applies a mixin needs its own `@toghen mixins;`.** Without it the `@apply` stays in the output. `build.js` prints Lightning CSS's `Unknown at rule: @apply`.
- **There is no source map.**

Measured with Lightning CSS 1.33.0, Bun 1.4.5 and 1.5.0, Rspack 2.3.7 and Vite 8.4.6.

## Move a stylesheet off the old directives

The plugin does not read the forms in this table. A form in a stylesheet stays in the output as it was written, and the build reports it. The messages are in the reference, under [Retired forms](./reference.md#retired-forms) and [Messages](./reference.md#messages).

| Old form | New form |
|---|---|
| `:toghen(theme=dark)` or `:t(theme=dark)` in a selector | `@apply --when-theme-dark { … }` with `@toghen mixins;`, see [Make a component differ in one context](#make-a-component-differ-in-one-context) |
| `@toghen base button;` | the full path, `t(button.color)` |
| `t(.button.color)`, a relative path after a base | the full path, `t(button.color)` |
| `@toghen mode theme=dark;` | `t(path, theme=dark)` on each read that needs one value |
| `@toghen states via ':has(> input{state})';` | your own selector, with `@apply` of the part's mixin, see [Style a part that lives on a child](#style-a-part-that-lives-on-a-child) |
| `@toghen layer;` or `@toghen layer states;` | nothing: a part sits in the rule of its group, in that rule's layer |
| `@toghen ds.button;` in a rule | `@apply --button;` |
| `@t text.default, theme=dark;` in a rule | `t(text.default, theme=dark)` for one value |
| `t(surface.raised as var)` | `t(surface.raised)`, which already writes the `var()` |
| `t(button as longhands)` or `t(button as shorthand)` | `@apply --button;`, or the declarations written with `t()` |
| `t(surface.raised as rem)` or `t(surface.raised as)` | `t(surface.raised as value)`, the only form |
| `@toghen contexts ds as value;` or `@toghen declare ds.space as value;` | `@toghen contexts ds;` or `@toghen declare ds.space;`, with no form |
| The option `tokenLayer` | nothing: `t(path)` writes a `var()` in every layer |
| The option `stateLayer` | nothing: a part sits in its group's rule and layer |
| `"inherits": false` on an element-state modifier | a state in the vocabulary, see [Add a part to a component](#add-a-part-to-a-component). No message: the flag is not read |

## Fail the build on a missing token

A token that cannot be resolved is reported, and its `t()` stays in the output. In an ordinary declaration a browser drops that text. In a custom property it keeps it, and then every declaration that reads the property is invalid and its fallback is not used. With `onUnresolved: 'throw'` the build stops instead, and CI should use it:

```javascript
toghenPlugin({ system, onUnresolved: 'throw' })
```

With the default, `warn`, the build prints this message:

```text
[@toghen/postcss] Cannot resolve token "ds.nothing.color": Token 'nothing.color' not found in collection 'ds' for mode 'light/regular'.
```

## Troubleshoot

Every message starts with `[@toghen/postcss]`, left out here.

- **Every `@apply` stays in the output.** The polyfill is listed before Toghen. List Toghen first.
- **An `@apply` stays in the output.** The polyfill leaves an `@apply` of a name it does not know, and writes no warning. If Toghen warns that the group gets no mixin, one of its keys is no CSS property: see [Write the mixins](#write-the-mixins). If nothing is said, check the name against the mixins that `@toghen mixins;` writes in that stylesheet.
- **The build stops over a mixin name.** Two paths give one name, as `fact.strip` and `fact-strip` both give `--fact-strip`: `"fact.strip" and "fact-strip" are both written as the mixin --fact-strip. Rename one of them, or give propertyName an injective rule.` The polyfill would drop both definitions, so this is always an error. Rename one.
- **The mixins are missing, and the build says that it cannot write them.** The message starts `Cannot write the mixins of "ds" inside a layer`, or `inside a rule`: move `@toghen mixins;` to the top of the stylesheet, outside both. Where it says `the argument is a collection`, the directive names a group: leave the argument out, or name the collection.
- **The build says a directive was added after the plugin had written its mixins.** The directive is in a file that a plugin listed after Toghen imports. List that plugin first.
- **An `@apply` does nothing.** `@apply` expands only in a style rule. Move it into the rule whose declarations you want.
- **A part's rule is missing.** The subgroup's key is not a vocabulary value at that group, so it is a child group with its own mixin. Check the spelling, and that the axis is in the vocabulary at the group or above it.
- **A group's mixins are missing, over two values of one axis.** `Cannot write the mixins of "button": Path 'button.hover.pressed.backgroundColor' nests two parts of axis 'state': 'hover' and 'pressed'.` One path holds one value of each axis, so split the path. If the group is no component, see [Keep a lookup table out of the parts](#keep-a-lookup-table-out-of-the-parts). The other groups are written.
- **A value is not the one you wrote.** Two tokens write one custom property, as `button.pad-x` and `button.pad.x` both write `--button-pad-x`. The plugin reports it, the later declaration wins, and you rename one of them.
- **A token is not written.** A path has a typo: `Cannot resolve token "ds.button.colour": Token 'button.colour' not found in collection 'ds' for mode 'light/regular'.`
- **The build says a collection is not found.** The system has two token collections, so a path needs its collection name: `Cannot resolve token "text.default": Collection 'text' not found.`
- **The build warns about a token that changes under two modifiers.** Use `bind: 'chain'`, or `references: 'var'` and the declarations you need. See [Make a token follow two modifiers](#make-a-token-follow-two-modifiers) for the message and the two fixes in context.
- **The build says that a modifier gives a token back as by default.** The message names the way out. See [Make a token follow two modifiers](#make-a-token-follow-two-modifiers).
- **A letter spacing went back to `normal` on hover, or in one context.** The text style given there leaves it out. State it there: see [Write a text style](#write-a-text-style).
- **A comment in a mixin says a property is left out.** The token has no CSS spelling, as a gradient. The build's warning gives the reason.
- **The build says it cannot chain a token.** The message names the modifiers and the cause. For a text style or a member of a composite, see [Make a token follow two modifiers](#make-a-token-follow-two-modifiers). For the other causes, see [the reference](./reference.md#messages-for-chains).
- **A colour is transparent, or a subtree ignores its `color-scheme`, in the production build only.** Lightning CSS lowered the `light-dark()` pairs after the plugin. Exclude `Features.LightDark`, as [When Lightning CSS runs after the plugin](#when-lightning-css-runs-after-the-plugin) shows.
- **The linter flags an at-rule.** If the linter does not know `@toghen`, `@mixin`, `@apply`, `@contents`, `@custom-media` or `@custom-selector`, add them to its list of at-rules that it ignores.
- **The plugin does not run at all.** `postcss` is a peer dependency. Check that the configuration exports the plugin in the module format your build tool loads.

## See also

- [The component model](https://codeberg.org/Toghen/lib/src/branch/main/model.md): the words, and how a modifier and a part reach the CSS and Figma.
- [The tutorial](./tutorial.md): the running example, built step by step.
- [The reference](./reference.md): every option, function, at-rule and message.
- [The specs](./specs.md): why the output has this shape.
- [The measurements](./measurements/RESULTS.md): the browser checks.
