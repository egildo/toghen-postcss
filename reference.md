# @toghen/postcss — API reference

This page lists what the plugin takes, reads and writes: its options, the forms it reads, the names it generates and every message it reports. For tasks, see the [guide](./guide.md). For the model and its glossary, see the [component model](https://codeberg.org/Toghen/lib/src/branch/main/model.md). For why it is built this way, see [specs.md](./specs.md).

On this page, a **mode** is lib's mode: one context chosen for each modifier, written `theme=dark`, or a declared mode name such as `light/regular`. Part, rest, twin, axis and vocabulary are used as the [glossary](https://codeberg.org/Toghen/lib/src/branch/main/model.md#glossary) defines them.

**Contents**

- [Default export](#default-export)
- [Options](#options): [`system`](#system), [`defaultMode`](#defaultmode), [`onUnresolved`](#onunresolved), [`references`](#references), [`propertyName`](#propertyname), [`typography`](#typography), [`composites`](#composites), [`rootSelector`](#rootselector), [`descriptions`](#descriptions), [`origins`](#origins), [`registerProperties`](#registerproperties), [`bind`](#bind)
- [What the plugin reads in the document](#what-the-plugin-reads-in-the-document): [`css.write`](#css-write)
- [Paths](#paths)
- [Reading a token: `t()` and `toghen()`](#reading-a-token-t-and-toghen)
- [Directives](#directives): [`@toghen contexts`](#toghen-contexts), [`@toghen mixins`](#toghen-mixins), [`@toghen spellings`](#toghen-spellings), [`@toghen declare`](#toghen-declare)
- [Short forms](#short-forms)
- [Generated names](#generated-names)
- [Retired forms](#retired-forms)
- [Messages](#messages): [Messages for reads](#messages-for-reads), [Messages for forms](#messages-for-forms), [Messages for contexts](#messages-for-contexts), [Messages for chains](#messages-for-chains), [Messages for mixins](#messages-for-mixins), [Messages for spellings](#messages-for-spellings), [Messages for declare](#messages-for-declare), [Messages shared by the directives](#messages-shared-by-the-directives)
- [Errors](#errors)
- [TypeScript types](#typescript-types)
- [Examples](#examples): [postcss.config.js](#postcss-config-js), [Programmatic use](#programmatic-use)

---

## Default export

```typescript
import toghenPlugin from '@toghen/postcss';

function toghenPlugin(options: ToghenPluginOptions): Plugin;
```

Call it with the options. It returns a PostCSS plugin named `@toghen/postcss`. It reads a built `DesignSystem` and touches no file.

The function carries `toghenPlugin.postcss = true`. PostCSS calls such a function with no arguments when it is listed bare, and then the plugin fails because it has no options. Always call it.

---

## Options

```typescript
interface ToghenPluginOptions {
  system: DesignSystem;
  defaultMode?: string;
  onUnresolved?: 'warn' | 'throw' | 'ignore';
  references?: 'resolve' | 'var';
  propertyName?: (lookupPath: string) => string;
  typography?: 'block' | 'font';
  composites?: 'longhands' | 'shorthand';
  rootSelector?: string;
  descriptions?: 'none' | 'comment';
  registerProperties?: boolean;
  origins?: Map<string, string[]>;
  bind?: 'chain';
}
```

| Option | Default | Decides |
|---|---|---|
| `system` | required | The collections the plugin reads |
| `defaultMode` | the collection's default mode | The mode of a read with no mode, and of the fallback literal in a `var()` |
| `onUnresolved` | `'warn'` | What a failure does to the build |
| `references` | `'resolve'` | How a reference inside a value is written |
| `propertyName` | lib's `cssPropertyName` | The custom property name of a path |
| `typography` | `'block'` | Whether a typography token is written as members or as `font` |
| `composites` | `'longhands'` | Whether a composite's members get properties of their own |
| `rootSelector` | `':root'` | The selector the defaults are written under |
| `descriptions` | `'none'` | Whether descriptions are written as comments |
| `registerProperties` | `false` | Whether typed custom properties get an `@property` rule |
| `origins` | unset | The map `load()` returns, token path to the files that define it; with it, a mixin that mixes tokens from more than one file is reported |
| `bind` | unset | Whether a token that two modifiers change is written as a chain |

### `system`

A `DesignSystem` holding the collections to read. Build it with lib's [`Resolver`](https://codeberg.org/Toghen/lib/src/branch/main/reference.md#resolver). Use `resolveContextsToDesignSystem()` for the defaults and each context. A combination such as `theme=dark density=compact` must be built too, by naming it in that call's combinations argument. A read of a mode the system does not hold fails with lib's `InvalidModeError`.

### `defaultMode`

The mode that a read uses when it names none. It is also the mode of the fallback literal that a read writes, in `t()` and in mixin bodies. `@toghen declare` uses it as its comparison base when there is no `from`. `@toghen contexts` ignores it: each modifier's own default holds the defaults.

### `onUnresolved`

| Value | Effect |
|---|---|
| `'warn'` | Adds a warning. The call or declaration stays as written. **Default.** |
| `'throw'` | Stops the build at that node with a PostCSS error (see [Errors](#errors)). |
| `'ignore'` | Leaves the call or declaration as written, with no message. |

Some messages ignore this option:

| Always | Said of |
|---|---|
| A warning | A property that changes [under two modifiers](#where-two-modifiers-change-one-property), or only where the two both apply |
| | A token that [cannot be chained](#messages-for-chains), or has no value in some contexts |
| | A group that the stylesheet applies and that [gets no mixin](#messages-for-mixins) |
| | A [read of a member](#messages-for-reads) that does not follow a part |
| | A mixin that [mixes tokens of several files](#origins) |
| Stops the build | Two mixins of one name |
| | Two spellings of one name |

One message about two modifiers does follow it: that a second modifier gives a property back as it is by default. See [Messages](#messages).

### `references`

| Value | Effect |
|---|---|
| `'resolve'` | A reference is followed to the end of its chain and written as its value. **Default.** |
| `'var'` | A reference is written as the `var()` of its first hop. |

With `'var'`, each tier points at the tier directly below it. A token that refers to another is written as a `var()` of that token, so a chain of three tokens keeps three tiers. The mode chooses the target: a reference is written as the target it has in that mode. A reference is written in place in a whole value, a member, or a part of a string. For `ds.button.primary.backgroundColor` that is `{surface.accent}`:

```css
--button-primary-background-color: var(--surface-accent);
```

The option changes the values that `@toghen declare`, `@toghen contexts` and mixin bodies write, the fallback of every read that has a property, and the literal of a read that has no property of its own. See [the references section of the specs](./specs.md#references-kept-as-var).

### `propertyName`

A function from a lookup path to a custom property name, `--` included. Default: lib's [`cssPropertyName`](https://codeberg.org/Toghen/lib/src/branch/main/reference.md#csspropertyname). It names every custom property that `@toghen declare` and `@toghen contexts` write, every `var()` that `references: 'var'` writes, and every mixin and chain name. Two paths that get one name in one directive's output are reported. See [Generated names](#generated-names).

### `typography`

| Value | Effect |
|---|---|
| `'block'` | A typography token has no property of its own. Each of its members gets a property, and its mixin writes one longhand per member. **Default.** |
| `'font'` | A typography token is written as the `font` shorthand. Its members the shorthand cannot carry get a property beside it. |

Under `'font'`, the shorthand writes its members in this order: the font style when present, the weight, the size with the line height, and the family. A declaration of the example's `type.label` gives:

```css
--type-label: 500 0.875rem/1.25 Inter, "Helvetica Neue", sans-serif
```

#### How a font family is written

| A name | Is written |
|---|---|
| A single identifier, such as `Inter` | Bare |
| A generic family: `serif`, `sans-serif`, `monospace`, `cursive`, `fantasy`, `system-ui`, `ui-serif`, `ui-sans-serif`, `ui-monospace`, `ui-rounded`, `math`, `emoji`, `fangsong` | Bare |
| One with a space, a digit first or punctuation, such as `Helvetica Neue` | In double quotes |
| A reserved word: `inherit`, `initial`, `unset`, `revert`, `revert-layer`, `default` | In double quotes |

A family written as one string with commas is split by lib's [`fontFamilyNames`](https://codeberg.org/Toghen/lib/src/branch/main/reference.md#fontfamilynames), and each name is quoted on its own.

A double quote, a backslash and a line break in a name are escaped, so write the plain name in the token file. One name read by its index, `t(type.label.fontFamily.1)`, is quoted as it is in the list. A list that refers to another list keeps the reference in its place under `references: 'var'`, as `var(--font-base), serif`. An index counts in the resolved list, with the other list's names in it.

A family written as one string with a reference in it is a list too, and each of its names is quoted on its own. Under `references: 'var'`, `"{font.brand}, 3D Font"` is written `var(--font-brand), "3D Font"`. With `font.text` as `"{font.brand}, Inter"`, the list `["{font.text}", "serif"]` is written `"Brand Sans", Inter, serif` where it is resolved. An entry of a list that is such a string is read the same way: `["{font.brand}, 3D Font", "serif"]` is three names.

A reference inside one name, as in `"{font.brand} Pro"`, is written `var(--font-brand) Pro` under `references: 'var'`. CSS does not accept that where the brand's name needs quotes, and no message says so. Give the whole name a token of its own.

### `composites`

| Value | Effect |
|---|---|
| `'longhands'` | A composite such as a border or a transition gets its own property and one per member that has a CSS longhand, such as `--card-border-width`. **Default.** |
| `'shorthand'` | A composite gets its own property only. A read of one of its members writes the literal, because no property holds it. |

Typography follows `typography`, not this option.

### `rootSelector`

The selector that `@toghen contexts` writes the defaults under. It also holds a context whose spelling is an at-rule alone. Default: `':root'`.

### `descriptions`

| Value | Effect |
|---|---|
| `'none'` | No comments. **Default.** |
| `'comment'` | A group's description goes above the first declaration it precedes, a token's above its own declaration, and a modifier's above its first context block. A context block repeats only the descriptions that differ from the defaults. |

### `origins`

```typescript
origins?: Map<string, string[]>   // default: unset
```

The map lib's `load()` returns. Under an overrides map, the files it names are the files read, not the ones the document writes. The plugin reads no files, so it cannot know where a token was defined unless it is told. With it, a group whose mixin holds rest tokens defined in more than one file is reported once, always as a warning whatever `onUnresolved` says, because the mixin is valid:

```
[@toghen/postcss] The mixin "--input" mixes tokens from two files: "palette.tokens.json" defines background, "input.tokens.json" defines minHeight. Rename one, or give component groups a namespace.
```

A token's file is the first of its origins, the file that defines its [rest](https://codeberg.org/Toghen/lib/src/branch/main/model.md#glossary) value; a file that only overrides it in another context does not count, and neither does a token marked `css.write: false`. More than two files read `from three files`, `from N files`. Without `origins` nothing is checked.

### `registerProperties`

With `true`, `@toghen contexts` writes an `@property` rule before the defaults for each typed token, when its type has one syntax:

| Type | Syntax |
|---|---|
| `color` | `<color>` |
| `dimension` in `px` | `<length>` |
| `duration` | `<time>` |
| `number` | `<number>` |

Each rule has `inherits: true` and an `initial-value` of the default's literal. A dimension in `rem` or `em` gets no rule. Chain links and chain flags never get one. The reason is that a registered property always has a value, so a `var()` never takes its fallback, and `initial` gives the registered value instead of the invalid value that chains rely on. A colour written as a [`light-dark()` pair](#a-modifier-written-with-light-dark) gets none either: a property registered as `<color>` computes the pair where it is declared, so `color-scheme` on a descendant would no longer switch it.

```css
@property --surface-raised {
    syntax: '<color>';
    inherits: true;
    initial-value: #ffffff
}
```

Default: `false`.

### `bind`

With `'chain'`, `@toghen contexts` writes a token that more than one modifier changes as a chain. Each modifier that changes it gets a link property, and the token's own property, the head, composes the links, so that modifiers set on different elements combine as the resolver combines them. The collection must be built from a resolver document, and none of its modifiers may be [written with `light-dark()`](#a-modifier-written-with-light-dark). Default: unset.

| The token or member | With `bind: 'chain'` |
|---|---|
| A token that two or more modifiers change | A chain |
| A token that one modifier changes, and that refers, in one of its contexts or by default, to a token another modifier changes | A chain |
| A token that one modifier changes, in any other case | Written as without the option |
| Under `references: 'var'`, a token that is one reference in every context | Its `var()`, in the blocks of every modifier that changes its value |
| Under `references: 'resolve'`, a token that refers to a token that a modifier changes | Resolved values, not a chain. [Messages for chains](#messages-for-chains) says when it is warned of; where one modifier alone changes both, it is right and nothing is said |
| A text style, or a member of a composite (`--card-border-color`) | Never a chain |

A member that is one reference in every context is written, under `references: 'var'`, in the blocks of every modifier that changes its value, and combines as the token does. Where the token is one reference to a whole composite that has no property for the member, the member is written with the value it has there, and is not one reference. Any other member that two modifiers change gets a [warning](#messages-for-chains). Under `references: 'resolve'` that holds also where one of them only gives the member back as it is by default.

Without the option, a token that comes out wrong where two modifiers both apply is reported: see [Where two modifiers change one property](#where-two-modifiers-change-one-property).

#### What a chain writes

A link is conditional when one of its values refers to a token that another modifier changes. Only a conditional link needs flags, which say on each element whether a context is on, and guarded steps, which are its values behind their flags.

| Property | Written in | Value |
|---|---|---|
| Head, `--surface-stripe` | The defaults, and the blocks of every modifier the token depends on | The same text everywhere: the links, the last modifier's outermost, then the value of the token without them |
| Link, `--surface-stripe--theme` | The blocks of its own modifier; the defaults too, when the default context gives a value | The value that context gives, or `initial` where it gives none |
| Conditional link | Wherever the head is | Its guarded steps, one the fallback of the other |
| Guarded step, `--surface-stripe--theme--dark` | Beside its conditional link | The flag, then the context's value. A literal value is guarded too |
| Flag, `--theme--dark` | The blocks of its modifier. The default context's flag stands in the defaults too, when a conditional link has a value in that context | Empty in the block of its own context, `initial` in the others |

A head has no value after the last link in two cases: where that link's modifier gives the token a value in every context, so nothing falls through it, and where the token has no value without the links, which is [warned of](#messages-for-chains).

A chain of plain links, with its whole output, is in the guide, under [Make a token follow two modifiers](./guide.md#make-a-token-follow-two-modifiers). This is a conditional one: `surface.stripe` is `{surface.accent}` under `theme=dark` and a literal otherwise, and density changes `surface.accent`. The block of the dark theme is:

```css
[data-theme='dark'] {
    --theme--light: initial;
    --theme--dark: ;
    --surface-stripe--theme--dark: var(--theme--dark) var(--surface-accent);
    --surface-stripe--theme: var(--surface-stripe--theme--dark);
    --surface-stripe: var(--surface-stripe--theme, #f5f5f5)
}
```

The blocks of density hold the last three lines too, after their own `--surface-accent`.

---

## What the plugin reads in the document

Beside tokens, types and descriptions, the plugin reads the `css` member of `$extensions["com.toghen"]`:

| It stands on | Its members | They say |
|---|---|---|
| A modifier | `selector`, `atRule`, `contexts`, `lightDark` | How each context is spelled: see lib's [`getContextSelector`](https://codeberg.org/Toghen/lib/src/branch/main/reference.md#getcontextselector-modifier-context-contextselector-undefined) and [`getLightDark`](https://codeberg.org/Toghen/lib/src/branch/main/reference.md#getlightdark-modifier-lightdark-undefined) |
| The document root or a group | `parts` | The parts vocabulary: see lib's [Parts](https://codeberg.org/Toghen/lib/src/branch/main/reference.md#parts) |
| A token | `write` | Whether its group's mixin writes it, below |

### `css.write`

`$extensions["com.toghen"].css.write: false` on a token keeps it out of its group's mixin: the mixin does not write it as a declaration, `@toghen declare` still declares its custom property, and `t(path)` reads it as before. For a key that is a CSS property used for something else (a token keyed `scale`, read by hand for `transform: scale(…)`). A part token with no [twin](https://codeberg.org/Toghen/lib/src/branch/main/model.md#glossary) and `write: false` is not set directly either. A key that is not a property at all goes in a subgroup instead: left directly in the group, it leaves the group without a mixin, which is [warned of](#messages-for-mixins) where the stylesheet applies the group. It may carry `write: false` too, and then the group has its mixin.

---

## Paths

- A lookup path is the collection's name, then the token's path: `ds.surface.accent`.
- With exactly one collection, the collection name may be left out: `surface.accent`.
- A path may go into a token: one member (`ds.type.label.fontSize`) or one array index (`ds.elevation.raised.0.color`). A path that passes through a reference continues in its target.
- The mode argument is a declared mode name (`light/regular`), or pairs of modifier and context (`theme=dark density=compact`). Names in pairs match regardless of case. A modifier left out takes its default context.
- A leading dot does not make a relative path. The path is looked up as written, and is not found.

---

## Reading a token: `t()` and `toghen()`

A read appears in a declaration value, outside a string and a `url()`: `url("img/t(1).png")` holds no read. Its forms:

| Written | Writes | Literal in |
|---|---|---|
| `t(path)` | `var(--name, fallback)` when the path has a property, else the literal. The fallback is the value as `references` writes it. A token that a part re-points reads its local property first: `var(--_name, var(--name, fallback))` | the default mode |
| `t(path as value)` | the literal | the default mode |
| `t(path, mode)` | the literal | the mode |
| `t(path as value, mode)` | the literal | the mode |

A path has a property when it is a whole token other than a typography token under `typography: 'block'`, or a member of a composite that has a longhand. A member with no property (a shadow's member, for one) is written as its literal.

A declaration that would read its own property gets the literal, so `--a: t(a)` cannot point at itself.

A part re-points a composite whole. With a border in `button` and another in its `hover` part, `t(button.border)` follows the part, and `t(button.border.width)` keeps the width at rest, with a [warning](#messages-for-reads). `t(button.border.width as value)` says that the width at rest is wanted, and is not warned of. The same holds for a member that the `font` shorthand carries, under `typography: 'font'`.

A read in `@property`, `@font-face`, `@counter-style` or `@font-palette-values` writes the literal: CSS allows no `var()` there. It follows no context.

A member that a text style leaves out in the mode read, and has in another context, is its CSS initial value: `normal` for a letter spacing. See [A text style is one whole value](#a-text-style-is-one-whole-value).

The fallback of `var(--name, fallback)` is the token's value as [`references`](#references) writes it: the literal under `'resolve'`, and under `'var'` the `var()` of the reference's first hop, `var(--hue-soft-bg, var(--palette-orange-100))`. A token whose value is no reference gets its literal either way.

For these four declarations, `t(text.default)`, `t(surface.raised as value)`, `t(surface.accent, theme=dark)` and `t(type.label.fontSize)`, the plugin writes:

```css
.label {
    color: var(--text-default, #1a1a1a);
    background-color: #ffffff;
    border-color: #5c9bff;
    font-size: var(--type-label-font-size, 0.875rem);
}
```

A failed read goes through `onUnresolved`. See [Messages for reads](#messages-for-reads).

---

## Directives

### `@toghen contexts`

```css
@toghen contexts;
@toghen contexts path;
```

Placed at the top of the stylesheet, or inside a named `@layer`. Inside a rule it is refused. With no path it writes the whole collection, when the system has one. It writes:

1. The defaults: every token under the path, under `rootSelector`. Each modifier is at its default.
2. For each modifier, in resolution order, one block per context that has a selector or an at-rule. The block holds the tokens that modifier changes, with that context's value. The default context gets a block too, unless it shares its spelling with another context. A context block with nothing to change is left out.

Under `references: 'var'` a block also holds a token whose reference changes while its value does not, where something it refers to, before or after, has another value in that context: the text left standing would follow that.

A modifier's spelling comes from its `$extensions["com.toghen"].css` member: a `selector` with `{context}` in it, or an `atRule`, or one of those per context. See [lib's `getContextSelector`](https://codeberg.org/Toghen/lib/src/branch/main/reference.md#getcontextselector-modifier-context-contextselector-undefined).

Inside a named layer, the plugin writes an order statement first, naming the layers `defaults`, then each modifier's name, in resolution order. Each block then sits in a sublayer named for its modifier, and the defaults in the `defaults` sublayer.

A modifier's name that is no identifier is escaped, as in a mixin's name, and a leading digit too: `a.b` is written `a\.b`, and `2x` is written `\32 x`. CSS keeps the first order statement of a layer, so a second `@toghen contexts` in the same layer must give the same order. An anonymous layer is written flat, like the top level.

Forms are refused. See [Messages for forms](#messages-for-forms).

#### A modifier written with `light-dark()`

A modifier with a `lightDark` member in its CSS spelling (see [lib's `getLightDark`](https://codeberg.org/Toghen/lib/src/branch/main/reference.md#getlightdark-modifier-lightdark-undefined) for the shape) gets no block, no sublayer and no error for a missing spelling. Each token it varies is written in the defaults as `light-dark(<value in the light context>, <value in the dark context>)`.

- **The same text on both sides:** the token stays plain.
- **A value in one context only** makes no pair. In the default context it is written plain, as a block would leave it; in the other it is [reported](#messages-for-contexts).
- **Only colours** can be paired. Anything else the modifier varies is reported, and nothing is written for the modifier.
- **`color-scheme`** is not written: the app sets it, and without one the light side shows.
- **The modifier's description**, under `descriptions: 'comment'`, is written before the first pair.
- **The layer order statement** still names the modifier, in its place.
- **Another modifier's block** must not vary a token that this one varies: that is reported.
- **`bind: 'chain'`** is refused with it.
- **Two or more such modifiers** move together, since one `color-scheme` sets them all. A pair is then the value with every one of them light and the value with every one dark.

Some build tools lower `light-dark()` for older browsers, and a subtree's `color-scheme` is then lost: see [the guide](./guide.md#when-lightning-css-runs-after-the-plugin).

#### Where two modifiers change one property

What the two blocks give where both apply depends on [`references`](#references):

| `references` | What comes out |
|---|---|
| `'resolve'` | The later block's value wins whole, and the plugin warns of it |
| `'var'`, a token made of references that are the same in every context | The browser combines the two |
| `'var'`, blocks that write different texts | The later block wins whole. The plugin warns where the value is then not the one of the two contexts together |

Three cases are reported under either setting, because the block that should hold the property leaves it out:

- **One modifier changes a property, and a second gives it back as it is by default.** The blocks of the second leave it out, as they do every token they do not change, and the value of the first stays where both apply.
- **Neither changes the property alone, and the two together do.** It is in the blocks of neither, and keeps the value it has without them.
- **A token has no value in one context, and a second modifier gives it one there.** No block of the first writes it in that context, so where both apply the value by default stays, or the one of the second modifier's block, which can be another one than the two together give.

One more is reported under `'var'` alone. **One modifier points a token at a whole composite, and a second changes a member of that composite.** Where the composite has no property for the member, as a border whose key is no border property, the block of the first holds the value itself. No `var()` follows the second, and where both apply the value without it stays. So it is with a token that refers to the one pointed at the composite, where that one has no property for the member either.

And one more, for the same kind of member. **One modifier changes the member through a composite, and a second gives the value by default,** by changing that composite or by pointing a token on the way at another. The block of the second leaves the member out, and the value of the first stays where both apply.

A member of that kind can also be wrong under one modifier alone, where its value stays the same and the token in its text changes. The context's block then writes it. Where that line would take away a value that is right beside another modifier on the same element, it is not written, and a warning says so. On an element inside one that sets another modifier, the line replaces what is inherited, as any line of a block does.

With [`bind: 'chain'`](#bind), a token's own property is written so that the two combine, where the plugin can chain it.

### `@toghen mixins`

```css
@toghen mixins;
@toghen mixins collection;
```

Placed at the top of the stylesheet, outside any rule and any layer. It takes a collection name or nothing. It writes CSS Mixins level 1 definitions, for a mixins polyfill to expand with `@apply`. The plugin does not write the `@apply`s. It writes:

| Mixin | Written for | Body |
|---|---|---|
| `--<path>` | A group whose direct tokens all have a CSS property name, or a group with no direct tokens and at least one part | First `--_<name>: initial` for every re-pointed token whose component it is (see below). Then one declaration per direct token, reading that token's property; a re-pointed token reads `var(--_<name>, var(--<name>, fallback))`. A typography token contributes its longhands (`'block'`) or its shorthand (`'font'`). Then `@contents`. Then the part mixins, in vocabulary order. |
| `--<path>` | A part (a subgroup whose key is a vocabulary value) | The part's own tokens (see [What a part writes](#what-a-part-writes)), then the parts nested in it. No `@contents`. |
| `--<path>` | A typography token | Its longhands (`'block'`) or its `font` shorthand (`'font'`). |
| `--when-<modifier>-<context>` | Each context that has a selector or an at-rule; not for a modifier [written with `light-dark()`](#a-modifier-written-with-light-dark), which gets a comment instead | Wraps `@contents` in the context's spelling. |

A group's mixin is written in document order, the group before its children. The `--when-` mixins come last, the modifiers in the order the document declares them, each one's contexts as declared. See [Messages for mixins](#messages-for-mixins).

- **Re-pointed token.** A token that some part token has as its twin at rest.
- **Local property.** `--_` followed by the token's property name without its `--`, as `--_button-background-color`. Only a re-pointed token has one.
- **A re-pointed token's component.** The group directly above the first part in the path of a part token that re-points it (`button.pressed.pin.color` belongs to `button`); when parts of several components re-point one token, the outermost.
- **The reset.** The component's mixin sets the local property to `initial`. That makes a nested instance start from its rest, and a child element still receives its component's part by inheritance. A component group with no mixin writes no reset.
- **`@contents`.** A block given to `@apply --<group> { … }` lands after the group's declarations and before its parts; with no block, nothing. See the [CSS Mixins draft](https://drafts.csswg.org/css-mixins-1/).
- **A token that cannot be written**, such as a gradient, leaves a comment in its place: `/* background-image is left out: "ds.card.backgroundImage" cannot be written in CSS. */`. It is there under `'warn'` and `'ignore'`.
- **`$root`.** A group's `$root` token has the name of the group, `--accent`, and is no property of a component. It is left out of the group's mixin and does not count among its keys. A part's `$root` re-points it for a `t(accent.$root)`.
- **A group that extends another** has the inherited tokens and parts in its mixin, as if they were written in it.
- **Two paths, one name.** Two paths that give one mixin name, or a group whose name is a `--when-` mixin's, stop the build whatever `onUnresolved` says, and neither is written.
- **An error inside one group.** A lib error while writing one top-level group goes through `onUnresolved` naming that group, its mixins are left out, and the other groups are written.
- **Order in a pipeline.** The plugin writes this directive, and `@toghen spellings`, in its `Once` hook, so a mixins polyfill listed after it finds the definitions. One that a plugin listed later adds is [reported](#messages-shared-by-the-directives), and stays in the output.

The when-mixin for the example's `theme` context `dark` is:

```css
@mixin --when-theme-dark {
    &:where([data-theme='dark'], [data-theme='dark'] *) {
        @contents
    }
}
```

The `&:where(S, S *)` form matches the element and its descendants and adds no specificity. It was not checked in a browser.

Forms are refused. See [Messages for forms](#messages-for-forms).

#### What a part writes

For each token of the part:

- **With a twin at rest,** the twin's local property `--_<name>` is set to the part's property.
- **With no twin,** a token directly in the part sets its own CSS property.
- **A typography token** is taken member by member. A letter spacing that the style at rest lacks is set in the part, or re-points the rest's own `letterSpacing` token where the group has one beside the style.
- **A member that the part's style leaves out** has its initial value again: see [A text style is one whole value](#a-text-style-is-one-whole-value).

#### A text style is one whole value

A context or a part that gives a text style gives all of it. A member that the style leaves out, and that the same style has in another context or at rest, is written with its CSS initial value: `normal` for `letterSpacing` and `fontStyle`, `none` for `textTransform` and `textDecoration`, and what `mdn-data` says for any other. To keep the value at rest, state it in the style.

| Where the member is | What is written |
|---|---|
| In one context, and not in another | `--type-body-letter-spacing: normal` in the other's block, or in the defaults, by `contexts` and `declare` alike. The mixin reads the property, unless the style leaves the member out by default and the group has a token for it beside the style: then that token is read |
| At rest, and not in a part | The part sets the local property: `--_button-font-letter-spacing: normal` |
| In one part, and neither at rest nor in a second part | The second part, where both can apply, sets `letter-spacing: normal`. Where the group has a `letterSpacing` token beside the style, it sets `--_button-letter-spacing: initial`, which gives that token back |

Under `typography: 'font'` this is for the members that the shorthand cannot carry: `font` resets the others itself. A member with no single initial value in `mdn-data` is not reset, and stays what it is at rest or by default: `textAlign`, `quotes`, `fontSynthesis`, `textSizeAdjust`, `textEmphasis`, and any name the data does not know.

#### Part spellings

A group's mixin writes one rule for every part below it, at any depth, holding that part's own declarations. A part's spelling in the vocabulary places its rule:

| Spelling | Placed as |
|---|---|
| No `&`, not an at-rule (`:hover`) | `&`, then the spelling inside `:where()`, as a nested rule (`&:where(:hover) { … }`) |
| With `&` (`.card:where([data-variant='primary']) &`) | `&`, then the spelling inside `:where()`, where its own `&` still stands for the rule's selector (`&:where(.card:where([data-variant='primary']) &) { … }`) |
| An at-rule (`@media (…)`) | Wraps the declarations in that at-rule. It may run over several lines, as a context's may |

Every part rule therefore weighs what the rule that applies the mixin weighs: `:where()` adds nothing, and neither does an at-rule. A spelling says when the part applies to the element itself; one whose subject is another element, such as `& > .icon`, would no longer reach that element once placed this way. Style a child with its own group, as in the [guide](./guide.md#style-a-part-that-lives-on-a-child).

A part nested in a part is the chain of their spellings, the outer first: `button.selected.hover` is written `&:where([aria-pressed='true']) { &:where(:hover) { … } }`. A part's own mixin holds its declarations, then the rules of the parts below it.

#### Precedence

Under a selection of part values, the core says which token applies ([`applies()`](https://codeberg.org/Toghen/lib/src/branch/main/reference.md#applies-component-selection-mode-record-string-string)). The mixin carries this in the order of its rules, where a later rule wins:

1. A rule with more parts comes after one with fewer.
2. Between rules of as many parts, the axes are walked from the last one the vocabulary declares. At the first axis where two rules differ, the one with a value there comes later.
3. Two values of one axis can match at once in a browser, as `:hover` and `:active` do. The core is never asked that; the value declared later comes later.

Every part rule weighs the same, so the order alone decides, and the cascade gives the core's answer whatever the spellings are: an at-rule, a `:where()`, an id or an `:is()` with a heavy argument. A group's key order carries no meaning. Declare the variant axis first and the state axes after. A variant that must keep its look under a state nests its own value, such as `button.primary.hover`. The vocabulary's shape is in [lib's reference](https://codeberg.org/Toghen/lib/src/branch/main/reference.md#parts).

### `@toghen spellings`

```css
@toghen spellings;
@toghen spellings collection;
```

Placed at the top of the stylesheet, outside any rule and any layer, like `@toghen mixins`. It names every spelling of the parts vocabulary and of the contexts, for an author's own rules:

| Spelling | Written as | Name |
|---|---|---|
| A selector of a vocabulary value on the root | `@custom-selector :--<axis>-<value> <selector>;` | `:--state-hover` |
| A selector of a value a group declares or overrides | `@custom-selector :--<group>-<axis>-<value> <selector>;` | `:--ui-checkbox-state-pressed` |
| A context's selector | `@custom-selector :--<modifier>-<context> <selector>;` | `:--theme-dark` |
| A context of a modifier [written with `light-dark()`](#a-modifier-written-with-light-dark) | a comment saying why it is left out (no selector or media query to name) | |
| One `@media` rule, of a value or a context | `@custom-media --<name> <query>;` | `--input-fine` |
| A spelling holding `&`, or an at-rule other than `@media` | a comment saying why it is left out | |

Names follow `propertyName` for a group's path; axis, value, modifier and context names are written as identifiers. Selectors come first, then media, then the comments. Within each, the vocabulary comes before the contexts, and the contexts follow the order the document declares its modifiers. Two spellings of one name stop the build whatever `onUnresolved` says. The mixins keep the literal spellings. `@custom-media` ([Media Queries 5](https://www.w3.org/TR/mediaqueries-5/#at-ruledef-custom-media)) and `@custom-selector` ([CSS Extensions](https://drafts.csswg.org/css-extensions/#custom-selectors)) are read by no browser yet: `postcss-custom-media` and `postcss-custom-selectors` expand them, listed after this plugin.

### `@toghen declare`

```css
@toghen declare path;
@toghen declare path, mode;
@toghen declare path, mode from base;
```

Placed inside a rule. It writes one custom property per token under the path: a whole collection, a group, or one token. Each property is named by `propertyName`, and its value is the one a read of that token writes.

- The mode is all that follows the first comma, up to `from`. Its pairs are separated by a space, `theme=dark density=compact`: a second comma, or a second `from`, is refused with lib's message.
- With no mode, or the default mode, and no `from`, it writes every token.
- With another mode, it writes only the tokens whose resolved CSS differs from the base's, and under `references: 'var'` those that point elsewhere and land on the same value, where what they pointed to changes. So is a member taken from a composite that has no property for it, where the text of the base would show another value than its own. The base is the `from` mode, else `defaultMode`, else the collection's default.
- A typography token follows `typography`. A composite follows `composites`.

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

The plugin writes:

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

The comparison also catches a token whose `var()` text stays the same while its value changes. See [declaring a context in the specs](./specs.md#declaring-a-context).

Forms are refused. See [Messages for forms](#messages-for-forms).

---

## Short forms

| Long form | Short form |
|---|---|
| `toghen(…)` | `t(…)` |
| `@toghen …` | `@t …` |

Both forms give the same output. A short form is recognised only where a function name can start: never after a letter, a digit, `-` or `_`. So `inset(`, `rect(`, `repeat(` and `format(` are left alone.

CSS reads the name of an at-rule in any letter case, and so does the plugin: `@Toghen mixins` is `@toghen mixins`. The word after it, `mixins`, and the function names are read as written here, in lower case. A word in capitals is [reported](#messages-shared-by-the-directives).

---

## Generated names

| Name | Written for | Example |
|---|---|---|
| The custom property | Each token, and each member with a property | `ds.surface.accent` → `--surface-accent`; `ds.button.primary.backgroundColor` → `--button-primary-background-color` |
| The mixin of a group | `@toghen mixins` | `--button`; a child group `--button-icon` |
| The mixin of a part | `@toghen mixins` | `--button-primary`, `--button-selected-hover` |
| The mixin of a typography token | `@toghen mixins` | `--type-label` |
| The when-mixin | `@toghen mixins` | `--when-theme-dark` |
| The local property | `@toghen mixins` and `t()`, for a re-pointed token | `--_button-background-color` |
| The custom selector | `@toghen spellings` | `:--state-hover`, `:--ui-checkbox-state-pressed`, `:--theme-dark` |
| The custom media | `@toghen spellings` | `--input-fine` |
| The layers | `@toghen contexts` in a named layer | `defaults`, then each modifier's name: `theme`, `density` |
| The chain head | `bind: 'chain'` | `--surface-stripe`, which composes the links |
| The chain link | `bind: 'chain'`, one per modifier that changes the token | `--surface-stripe--theme` |
| The chain flag | `bind: 'chain'`, where a link depends on another modifier | `--theme--dark` |
| The guarded step | `bind: 'chain'`, the step of a conditional link in one context | `--surface-stripe--theme--dark` |

Custom property names, mixin names, chain heads and chain links are built with `propertyName`. Chain flags and when-mixins are built from the modifier and context names, which a custom function does not change. A guarded step extends its link, so it follows `propertyName` too. A name with a space is written with a hyphen in place of the space. Other characters an identifier cannot hold are escaped.

---

## Retired forms

The plugin does not read these forms. It reports each one and leaves it in the output as written. To move a stylesheet, see [the guide's migration section](./guide.md#move-a-stylesheet-off-the-old-directives).

| Form | Replacement | Message |
|---|---|---|
| `:toghen(…)` and `:t(…)` selector | `@apply --when-<modifier>-<context>;` with `@toghen mixins`, or the context's own spelling | `[@toghen/postcss] Cannot use "<selector>": the :toghen() and :t() selectors are retired: write the rule for a context with @apply --when-<modifier>-<context> { … } (with @toghen mixins), or select the context's own spelling. The rule is left as written.` |
| `@toghen base <path>` | The path written in full | `[@toghen/postcss] Cannot use "<directive>": it is retired: write the path in full; the collection segment is optional when the system has one collection.` |
| `@toghen mode <pairs>` | `t(path, mode)` for a value in a mode. `t(path)` lets the cascade choose. | `[@toghen/postcss] Cannot use "<directive>": it is retired: read a value in a context with t(path, mode); t(path) lets the cascade choose.` |
| `@toghen states via <spelling>` | A part in the mixin of its group, placed by the vocabulary's spelling | `[@toghen/postcss] Cannot use "<directive>": it is retired: a part is nested in the mixin of its group, placed by the spelling of its vocabulary; place a wrapper's state in your own selector and @apply the part's mixin.` |
| `@toghen layer` and `@toghen layer states` | A part nested in its rule, in that rule's layer | `[@toghen/postcss] Cannot use "<directive>": it is retired: a part is nested in the rule that applies its group, in that rule's layer; there is no state layer.` |
| `@toghen <path>;` or `@t <path>;` for a token | `t(<path>)` in a declaration | `[@toghen/postcss] Cannot use "@t text.default, theme=dark": it is retired: use t(text.default, theme=dark) in a declaration.` |
| `@toghen <path>;` or `@t <path>;` for a group or a typography token | `@apply --<name>;` with `@toghen mixins` | `[@toghen/postcss] Cannot use "@toghen ds.button": it is retired: use @apply --button; with @toghen mixins.` (the name is the path's mixin) |
| `t(path as var)` | Nothing: `t(path)` already writes `var()` | `[@toghen/postcss] Cannot read "<path>": "as var" is retired or unknown: t(path) already writes var(--name, literal); there is no form to ask for it.` |
| `t(path as longhands)` and `t(path as shorthand)` | Write the declarations with `t()`, or apply the group with `@apply` and `@toghen mixins` | `[@toghen/postcss] Cannot read "<path>": "as <form>" is retired or unknown: write the declarations yourself with t(), or apply the group with @apply and @toghen mixins; the composites and typography options say how declare and contexts write a composite.` |
| Option `tokenLayer` | Nothing. `t(path)` writes `var(--name, literal)` in any layer. | `[@toghen/postcss] The option "tokenLayer" is retired and ignored: nothing replaces it. t(path) writes var(--name, literal) everywhere, in any layer.` |
| Option `stateLayer` | Nothing. A part is nested in the rule that applies its component. | `[@toghen/postcss] The option "stateLayer" is retired and ignored: nothing replaces it. A part is nested in the rule that applies its component, in that rule's layer.` |

The option messages come once per stylesheet. A `:toghen()` selector rule is left as written.

---

## Messages

Plugin messages start with `[@toghen/postcss]`. Lib's text and the class text follow a colon inside them. Names in angle brackets stand for what is in the reader's file. Messages come through `onUnresolved` unless the table says that one is always a warning or always an error. The messages for retired forms are in [Retired forms](#retired-forms).

A failure is reported once, at the declaration or directive that holds it. A directive reports a token once for each mode it cannot write it in; what the directive wrote is not read again.

A token that a mixin cannot read, such as a gradient in a group, is reported once with its message for reads, and left out of the mixin, with a comment in its place. The rest of the mixin is written.

In `@toghen contexts` and `@toghen declare`, a token with no CSS form is written as the call that failed, `--grad: toghen(ds.grad, light)`, so it can be found in the output, and the other tokens are written. With `bind: 'chain'`, such a token that would be a chain stops the whole directive. So does, with or without the option, a token whose value cannot be computed, such as a reference that leads nowhere or back to itself: the directive stays in the output as written, and the message names the token at fault.

### Messages for reads

| Message | Cause | Fix |
|---|---|---|
| `Cannot resolve token "<path>" (mode: <mode>): <lib message>`, with the mode part left out when neither the call nor the options name a mode | The path, the collection or the mode is wrong, or the value of a token cannot be computed. The lib message says which. | See [the lib messages](#the-lib-messages-of-a-read) below. |
| `Cannot write token "<path>" (mode: <mode>): No CSS serialisation for a value of shape <keys>. …` | The token exists, and its value has no CSS spelling. Typically a typography token read whole under `'block'`, a gradient, or a stroke style. | Read its members (`t(<path>.fontSize)`), or set `typography: 'font'`. The full text of the class message is below. |
| `Cannot read "<path>": as takes a form: the only form is value.` | `as` is followed by nothing. | Write `as value`, or remove `as`. |
| `Cannot read "<path>": "as <form>" is retired or unknown: the only form is value.` | `as` is followed by a form other than `value`. | Write `as value`, or remove `as`. |
| `Cannot read "<call>" in "@<name> <params>": t() and toghen() are read in declaration values, not in an at-rule's parameters. Write the value itself; the at-rule is left as written.` | A `t()` or `toghen()` in the parameters of an at-rule, such as `@media (min-width: t(bp.md))`. Nothing reads it there, and a media query cannot read a custom property either. | Write the value in the at-rule. |
| Warning, always a warning: `"<path>" does not follow a part: a part of "<component>" gives "<token>" whole, and this read keeps the member at rest. Read "<token>" whole, or give the member a token of its own, in the group and in the part.` | A read of one member of a token that a part gives whole: `t(button.border.width)`, with a border in `button.hover`. | Read the token whole, or give the member a token of its own. Where the value at rest is wanted, write `as value`. |

The full text of the class message, which the plugin repeats after the colon for a value with no CSS spelling:

```text
No CSS serialisation for a value of shape <keys>. Composite types the core resolves but this adapter cannot yet write are `gradient` (the DTCG value carries stops but no direction) and `typography` (a block of several CSS properties, not one value: write its members instead, `toghen(path.fontSize)`, `toghen(path.lineHeight)` and so on, or set `typography: 'font'`), and a `strokeStyle` object (`dashArray`, `lineCap`: CSS has no dash pattern).
```

#### The lib messages of a read

| After the colon | Cause | Fix |
|---|---|---|
| `Token '<rest>' not found in collection '<name>' for mode '<mode>'.` | The path does not exist. | Correct the path: start it with the collection name, or leave the name out when the system has one collection. |
| `'<token>' is a <kind>, so it has no member '<name>'.` | The path goes on past a value that has no such member. | Correct the member's name, or read the whole token. |
| `Collection '<name>' not found.` | The system has several collections, and none has this name. | Correct the collection's name. |
| `the path is empty.` | The call names no path: `t()`. | Write the path. |
| Text that starts with `InvalidModeError: Mode '<mode>'` and says what is wrong | The mode was not built, the collection has no such mode, a modifier has no such context, or the mode is empty (`t(path,)`). | Build the mode, or correct its name. |
| `Unresolvable reference {<path>} in token "<token>" …` | The path is right. The token named there refers to a token that does not exist. | Correct the reference in the token file. |
| Text that starts with `CircularReferenceError:` | The path is right. Its value refers back to itself. | Break the circle that the message shows. |
| Text that starts with `InvalidTokenError:` or `InvalidInterpolationError:` | The path is right. A value does not fit its type, or a string holds a reference to a list. | Correct the value of the token that the message names. |

### Messages for forms

| Message | Cause | Fix |
|---|---|---|
| `Cannot read "<path>": contexts, mixins, spellings and declare take no form; the composites option says how a composite is declared.` | A form follows the path of a directive. | Remove the form. Choose a composite's spelling with `composites`. |

### Messages for contexts

| Message | Cause | Fix |
|---|---|---|
| `Cannot write the contexts of "<path>" inside a rule: they are rules themselves. Put @toghen contexts at the top of the stylesheet.` | The directive sits in a rule. | Move it to the top level or into a named layer. |
| `Cannot write the contexts of "<path>": it names no token.` | The path matches no token. | Correct the path. |
| `Cannot write the contexts of "<path>" in a layer: modifier 'defaults' collides with the layer of the defaults.` | A modifier is called `defaults` and the directive is in a named layer. | Rename the modifier. |
| `Cannot write the contexts of "<path>" in layer '<layer>': its order would be "<order>", and the layer already has "<before>". CSS keeps the first order statement of a layer. Put the collections in different layers, or give them the same modifiers in the same order.` | A second `@toghen contexts` in the same layer gives another order. | Use a different layer, or the same modifiers in the same order. |
| `Cannot write the contexts of modifier '<modifier>': contexts '<first>' and '<clash>' have the same CSS spelling, so neither block could be told from the other. Give each its own selector or at-rule.` | Two non-default contexts share a spelling. | Give each context its own selector or at-rule. |
| `Cannot write context '<context>' of modifier '<modifier>': the resolver document gives it no CSS selector. Add $extensions["com.toghen"].css to the modifier.` | A context other than the default has no spelling. | Add the spelling to the modifier. |
| `Cannot write modifier '<modifier>' with light-dark(): '<token>' is a <type>, and light-dark() takes only colours. Write the modifier with a selector or an at-rule, or vary only colours in it.` | A modifier written with `light-dark()` varies a token that is not a colour (in the text written: under `references: 'var'` a shadow that only reads a themed colour is the same on both sides and is no error). A member is named by the type of its token, as `'ds.type.body.fontWeight' is a typography member`. Nothing is written for that modifier. | Spell the modifier with a selector or an at-rule, or vary only colours in it. |
| `Cannot write '<token>' with light-dark() for modifier '<modifier>': it has a value in context '<context>' only, and light-dark() takes one for each side. Give it a value in '<other>' too, or write the modifier with a selector or an at-rule.` | A token of a modifier written with `light-dark()` has a value only in the context that is not the default, so the defaults cannot hold it. The token is left out; the other pairs are written. | Give the token a value in the other context, or spell the modifier with a selector or an at-rule. |
| `Cannot write modifier '<modifier>' beside '<paired>': both vary '<token>', and the block of '<modifier>' would replace the light-dark() pair of '<paired>' with a plain value. Spell one of them with a selector or an at-rule, or vary different tokens in each.` | A token is varied by a `light-dark()` modifier and by another modifier's block. | Spell one of them with a selector or an at-rule, or vary different tokens in each. |
| `Cannot chain modifier '<modifier>': it is written with light-dark(), which has no blocks to chain. Leave out bind: 'chain', or spell the modifier with a selector or an at-rule.` | `bind: 'chain'` and a modifier written with `light-dark()`. | Leave out `bind: 'chain'`, or spell the modifier with a selector or an at-rule. |
| `Cannot write the contexts of "<path>": <lib message>` | Lib raised an error while writing the directive, such as for a value that does not fit its type. | Read the lib message. |
| Warning, always a warning: `<prop> changes under '<modifier>' and '<modifier>'. Written as resolved values, the later block wins where both apply, which is right only if its value does not depend on both. Use references: 'var', or declare the combination yourself.` | A property changes under two modifiers and `references` is `'resolve'`. | Use `references: 'var'`, or declare the combination yourself. |
| Warning, always a warning: `<prop> changes under '<modifier>' and '<second>', and the later block wins where both apply, with a value that is not the one of the two together. <advice>, or declare the combination yourself.` | Without `bind`, under `references: 'var'`. The blocks of both write the property. The block of a default context counts too: a later `light` that writes the value by default takes away what an earlier `compact` gives. Several members of one token are named in one message, with the advice that holds for the members. | See [What the messages about two modifiers advise](#what-the-messages-about-two-modifiers-advise). |
| Warning, always a warning: `<prop> changes where '<modifier>' and '<second>' both apply, and under neither alone, so the blocks of both leave it out: where both apply, the value without the two stays. <advice>, or declare the combination yourself.` | Without `bind`, no context of the two modifiers changes the token alone, and a context of each together does. For example, compact points it at a token of the same value, and dark changes that one. Under `references: 'var'` this is said of the token itself, not of one that refers to it. | See [What the messages about two modifiers advise](#what-the-messages-about-two-modifiers-advise). |
| Warning, always a warning: `<prop> has no value in context '<context>' of '<modifier>' alone, so no block writes it there. Where a context of '<second>' that gives it one applies too, another value stays. <advice>, or declare the combination yourself.` Several members of one token are named in one message. | Without `bind`, a token has a value by default and none in one context of a modifier, and a context of a second gives it one there. For example, only light and compact give it a value: where dark and compact both apply, light's stays. | Give it a value in that context, or see [What the messages about two modifiers advise](#what-the-messages-about-two-modifiers-advise). |
| Warning, always a warning: `<prop> changes under '<modifier>', which takes it from a composite that has no property for it, and '<second>' changes that composite: the block of '<modifier>' holds the value without '<second>', and it stays where both apply. Write that composite out member by member, with a token for each value that changes, or declare the combination yourself.` Several members of one token are named in one message. | Without `bind`, under `references: 'var'`. A modifier points a token, or one it refers to with no property for the member, at a whole composite, such as `{line.thick}`, and a second changes a member there. Said only where the value left standing is not the one of the two together. | Give the member a token of its own in that composite, `{ink.thick}`, and let the second modifier change that token. A composite that is itself one reference is written out first. |
| Warning, always a warning: `<prop> changes under '<modifier>', and comes from a composite that has no property for it. '<second>' changes a composite on the way there, or points to another, and gives it the value by default, so the block of '<second>' leaves it out: where both apply, the value of '<modifier>' stays. Write out, member by member, its token and each composite behind it, with a token for each value, and use bind: 'chain', or declare the combination yourself.` Several members of one token are named in one message. | Without `bind`, under `references: 'var'`. For example, `x.border` is `{card.frame}`, compact changes the width of `line.thin`, and dark points `card.frame` from `line.thin` to `line.thick`, of the width by default. Or two modifiers change `line.thin`, and no modifier points a token. Not said where another message names the property. | Give each member of the token, and of each composite it refers to, a token of its own, and use `bind: 'chain'`. The token each modifier changes is then chained. In a collection with a modifier written with `light-dark()`, which refuses the chain, the message also says to spell the modifiers with a selector or an at-rule. |
| Warning, always a warning: `<prop> is wrong in context '<context>' of '<modifier>'. It comes from a composite that has no property for it, has the value by default there, and is written with a token that changes there. No line repairs it: <reason>. Write out, member by member, its token and each composite behind it, with a token for each value, and use bind: 'chain', or declare it yourself.` | Under `references: 'var'`. The member has the value by default in that context, and the text of the defaults shows another one there, since a token in it changes. The reason is `where '<second>' applies too, it would take a right value away`, or `light-dark() takes no member`. With `bind: 'chain'` it can also be `where '<second>' writes it too, its later line wins`: that context alone is then right, and the member is wrong beside the later block. Where the reason is `light-dark() takes no member`, the message does not name `bind: 'chain'`. | As for the message above. |
| `<prop> changes under '<modifier>', and '<second>' gives it back as by default, so the block of '<second>' leaves it out: where both apply, the value of '<modifier>' stays. <advice>, or declare the combination yourself.` Several members of one token are named in one message. | Without `bind`, a token is changed by one modifier, and a context of a second gives it the value it has by default. Under `references: 'var'` this is said of the token itself, not of one that refers to it, and only where the text left standing gives another value than the two contexts together. Always a warning for a member that a block writes though its value is the one by default. | See [What the messages about two modifiers advise](#what-the-messages-about-two-modifiers-advise). |

#### What the messages about two modifiers advise

| Advice | Given for |
|---|---|
| `Use bind: 'chain'` | Any other token |
| `Use references: 'var' with bind: 'chain'` | A token that refers to a token that a modifier changes: under `'resolve'` the chain is refused there |
| `Spell the modifiers with a selector or an at-rule and use bind: 'chain'` | A token of a collection where any modifier is written with `light-dark()`, which refuses the chain for all of them |
| `bind: 'chain' does not chain a text style or a member: give the member a token of its own` | A text style or a member |
| `Write out, member by member, its token and each composite behind it, with a token for each value, and use bind: 'chain'` | A member that a context's block writes though its value is the one by default there. With a modifier written with `light-dark()` in the collection it also says `spell the modifiers with a selector or an at-rule`. See [Where two modifiers change one property](#where-two-modifiers-change-one-property) |

### Messages for chains

These appear only with `bind: 'chain'`.

| Message | Cause | Fix |
|---|---|---|
| `Cannot write chains for "<path>": collection '<name>' was not built from a resolver document, so it cannot say which modifier a token falls through to. Build it with resolveContextsToDesignSystem(), or leave out bind: 'chain'.` | The collection was not built from a resolver document. | Build it with `resolveContextsToDesignSystem()`, or drop the option. |
| `Cannot write the chain of "<token>": its <owner> property <prop> is also the property of <holder>. Rename one of them, or give propertyName an injective rule.` | A link, flag or guarded step has the same name as another property. | Rename a token, or give `propertyName` an injective rule. |
| Warning, always a warning: `Cannot chain "<token>": it refers to "<collection>.<target>", which depends on <modifiers>, and references: 'resolve' writes that value bound early. Use references: 'var'.` | Under `'resolve'`, more than one modifier changes the token or what it refers to, and it refers to a token that a modifier changes. A token that only refers, such as `{surface.accent}`, gets this where one of the modifiers gives the value back as it is by default, and otherwise the warning that its property changes under them. | Use `references: 'var'`. |
| Warning, always a warning: `Cannot chain "<token>" (<members>): only a token's own property is chained, not a text style or a member of a composite. Modifiers: …. Each block writes it whole, bound early: where two of them apply, one wins whole.` | More than one modifier changes these members, or what they refer to, and their text is not the same in every context. A member of a token that is one reference to a whole composite counts, where that composite has no property for the member and gives it different texts. | Give the member a token of its own and refer to it under `references: 'var'`, so that token is chained. For a composite, reading the token whole also works. |
| Warning, always a warning: `"<token>" has no value where <modifier>=<context>. The head is written without a final fallback there.` | The token has no value in a combination of contexts, which the message joins with `and`. | Give it a value in the default, or accept the missing fallback. |

Of the message that names members:

- A modifier that gives a composite again changes each member that another one had changed, also those it leaves at their default.
- `$value` stands for a text style written as the `font` shorthand.
- Under `references: 'resolve'`, where the block of each of these modifiers writes the property, the warning that it changes under them is given instead.

### Messages for mixins

| Message | Cause | Fix |
|---|---|---|
| `Cannot write the mixins of "<path>" inside a rule: a mixin is defined at the top of a stylesheet, and a rule cannot hold a definition. Put @toghen mixins at the top of the stylesheet, outside any rule or layer.` | The directive sits in a rule. | Move it to the top level. |
| `Cannot write the mixins of "<path>" inside a layer: a mixin has no cascade position of its own, and the mixins polyfill ignores one in a layer. Put @toghen mixins at the top of the stylesheet, outside any rule or layer.` | The directive sits in a layer, named or not. | Move it to the top level. |
| `Cannot write the mixins of "<path>": the argument is a collection, and may be left out when the system has one.` | A path was given where a collection name is expected. | Name the collection, or leave the argument out. |
| `Cannot write the mixins of "<path>": it names no token.` | The collection holds no token. | Check the collection. |
| `Cannot write the mixins of "<group>": <lib message>` | A path in that top-level group has two values of one axis, for example `Path 'button.hover.pressed.backgroundColor' nests two parts of axis 'state': 'hover' and 'pressed'. Give the group "com.toghen": { "css": { "parts": false } }, or rename a key.` The group's mixins are left out; the others are written. | Remove one of the two parts from the path, or give a group that is no component `parts: false`. |
| Warning, always a warning: `The group "<group>" gets no mixin, and the stylesheet applies <name>: "<key>" is no CSS property, and a mixin declares every key of its group. Rename it, move it to a group of its own, or keep it out of the mixin with $extensions["com.toghen"].css.write: false.` It names every such key. | An `@apply` in the stylesheet names a group with a key that is no CSS property. A group that nothing in the stylesheet applies is not said: a scale of spaces with a key `inset` is no component. Neither is one whose name the stylesheet gives to a `@mixin` of its own. | As the message says. See [`css.write`](#css-write). |
| Error, always: `"<a>" and "<b>" are both written as the mixin <name>. Rename one of them, or give propertyName an injective rule.` A when-mixin is named by its context, as `theme=dark`. | Two paths, or a path and a context, give one mixin name. | Rename one, or give `propertyName` an injective rule. |

### Messages for spellings

| Message | Cause | Fix |
|---|---|---|
| `Cannot write the spellings of "<path>" inside a rule: a name is defined at the top of a stylesheet, and a rule cannot hold a definition. Put @toghen spellings at the top of the stylesheet, outside any rule or layer.` | The directive sits in a rule. | Move it to the top level. |
| `Cannot write the spellings of "<path>" inside a layer: the polyfills ignore a definition in a layer. Put @toghen spellings at the top of the stylesheet, outside any rule or layer.` | The directive sits in a layer, named or not. | Move it to the top level. |
| `Cannot write the spellings of "<path>": the argument is a collection, and may be left out when the system has one.` | A path was given where a collection name is expected. | Name the collection, or leave the argument out. |
| `Cannot write the spellings of "<path>": <lib message>` | Lib refuses a modifier's CSS spelling, for example `The CSS selector of context 'light' of modifier 'theme': selector must be a string.`, or a parts vocabulary: `Invalid parts vocabulary on the document root: expected an object of axes, each an object of value -> spelling string.` | Read the lib message. |
| Error, always: `<a> and <b> are both written as @custom-selector <name>. Rename one of them, or give propertyName an injective rule.` (or `@custom-media`) | Two spellings give one name. | Rename an axis, a value, a modifier or a context. |

### Messages for declare

| Message | Cause | Fix |
|---|---|---|
| `Cannot declare "<path>" here: custom properties are declarations, and declarations need a rule to live in. Put @toghen declare inside a rule.` | The directive sits outside any rule. | Put it inside a rule. |
| `Cannot declare "<path>" (mode: <mode>): it names no token.` The mode part is left out when the call names none. | The path matches no token. | Correct the path. |
| `Cannot resolve token "<path>" (mode: <mode>): <lib message>` | The `from` mode, or the declared mode, is not built, or the path is left out (`@toghen declare;`), and the message is `the path is empty.` | Build the mode, or correct its name; write the path. See [Messages for reads](#messages-for-reads). |

### Messages shared by the directives

| Message | Cause | Fix |
|---|---|---|
| `Cannot resolve token "<name>": <lib message>` | The collection named does not exist, or a token under the path has a reference that leads nowhere or back to itself, or, in `@toghen declare`, a value that does not fit its type. The name is the directive's path, or the top-level group for `@toghen mixins`; the lib message names the token at fault. | Correct the collection's name, or the token: see [the lib messages](#the-lib-messages-of-a-read). |
| `Cannot write the <word>: name a collection. The name may be left out only when the system has exactly one.` | `@toghen contexts`, `@toghen mixins` or `@toghen spellings` stands without an argument, and the system has several collections. | Write the collection's name after the word, once for each collection. |
| `Cannot read "@toghen": a word must follow it: contexts, mixins, spellings or declare.` | `@toghen` or `@t` stands alone. | Write the directive's word. |
| `Cannot read "<directive>": the word is read in lower case: write "<word>".` | The word is in capitals, as in `@toghen Mixins`. | Write it in lower case. |
| `Cannot write "<directive>": it was added to the stylesheet after the plugin had written its mixins and spellings. List the plugin that adds it, such as an import plugin, before @toghen/postcss.` | A `@toghen mixins` or `@toghen spellings` comes from a file that a plugin listed after this one imports. | List that plugin first. |
| `"<a>" and "<b>" are both written as <prop>, and the later declaration wins. Rename one of them, or give propertyName an injective rule.` | Two paths give one property name within one directive's output. | Rename one of the tokens, or give `propertyName` an injective rule. |
| `"<member>" is written as "<name>", which is not a CSS property mdn-data knows. It is written anyway: the data may lag CSS.` | A typography member's key is not a CSS property in the data the plugin has. | Nothing, if the property is current CSS. Otherwise rename the key. |
| `"<token>" declares its member "<member>" as <prop>, which is also the property of the token "<holder>". The token wins; the member property is not written.` | A composite's member and a token of the same name give one property. | Rename the token or the member. |

---

## Errors

| Error | Where it comes from | What you see |
|---|---|---|
| `Error`, with the text below | The plugin function, when it is called with no options or with options that have no `system` | The build fails when the configuration loads. |
| `UnserializableValueError` | Exported. `valueToCss` throws it for a value with no CSS spelling. | Reported as a `Cannot write token` message, through `onUnresolved`. |
| `CssSyntaxError` | PostCSS, when `onUnresolved` is `'throw'`. | The build stops at that node, with the message. |
| `PathNotFoundError`, `CollectionNotFoundError`, `InvalidModeError` | Lib, from reads and mode names. | Their text, inside the plugin's message. They are not thrown to you. |

The no-options error is thrown, not reported. Its text, verbatim:

```text
@toghen/postcss needs its options: it has no design system to read. Pass { system } at least, e.g. toghenPlugin({ system }); listed bare in a PostCSS config it cannot run.
```

Fix: call the plugin with `{ system }`, as `toghenPlugin({ system })`. PostCSS calls the plugin with no arguments when it is listed bare, so that throws it too.

`UnserializableValueError` carries the value that could not be written, in its `value` member.

The message for a token says which of three kinds its failure is:

- **Cannot resolve token, and the text after the colon is about the path, the collection or the mode:** look for a typo, or a mode that is not built.
- **Cannot resolve token, and the text is about a reference or a value:** the path is right, and a token's value cannot be computed. Correct the token that the text names. [The lib messages of a read](#the-lib-messages-of-a-read) lists both.
- **Cannot write token:** the value has no CSS form. Look at the token's type.

---

## TypeScript types

```typescript
import type { Plugin } from 'postcss';
import type { DesignSystem } from '@toghen/lib';
```

The package exports the plugin as its default, and beside it:

```typescript
import toghenPlugin, { valueToCss, UnserializableValueError } from '@toghen/postcss';
import type { ToghenPluginOptions } from '@toghen/postcss';
```

`valueToCss(value: unknown): string` writes one resolved value the way the plugin does: a string or a number as it is, a list comma-joined, a colour as hex when it has one or lies in sRGB (`transparent` for black at alpha 0), otherwise as its own CSS function (`oklch(…)`, `color(display-p3 …)`), a dimension as its number and unit, a shadow, a border and a transition in shorthand order. It does not know types. A `cubicBezier`, a font family list and a `typography` token need the plugin, which spells them by type. It throws `UnserializableValueError` for anything else.

---

## Examples

### postcss.config.js

```javascript
import toghenPlugin from '@toghen/postcss';
import { system } from './tokens/system.js';

export default {
  plugins: [toghenPlugin({ system, onUnresolved: 'throw' })]
};
```

List a mixins polyfill, then a nesting polyfill if one is needed, after this plugin in the same array: see [Set up the pipeline](./guide.md#set-up-the-pipeline) in the guide.

### Programmatic use

```javascript
import { readFile } from 'node:fs/promises';
import postcss from 'postcss';
import { load, Resolver } from '@toghen/lib';
import toghenPlugin from '@toghen/postcss';

const { document } = await load('./tokens/ds.resolver.json', { read: (file) => readFile(file, 'utf8') });
const system = new Resolver(document).resolveContextsToDesignSystem();

const input = '.label { color: t(surface.raised); }';
const { css } = await postcss([toghenPlugin({ system, onUnresolved: 'warn' })])
  .process(input, { from: undefined });
```

From token files, only the `load()` call changes. The system then has the defaults only, in a collection named after the files' folder:

```javascript
const { document } = await load(['./tokens/roles.tokens.json', './tokens/button.tokens.json'], { read: (file) => readFile(file, 'utf8') });
```
