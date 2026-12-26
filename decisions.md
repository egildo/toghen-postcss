# @toghen/postcss — Decisions

> **Audience:** contributors asking why the plugin is built this way, or what is still undecided.
> The current explanation is in [specs.md](./specs.md). This file is added to, and its sections are not rewritten.

This is the archive of `@toghen/postcss`. It holds the sections that describe the dialect retired on 13 October 2026: the `:toghen()` selector, the `@toghen` directives for bases, modes, states and layers, and the element-state machinery that the component model replaced. It also holds the history of a failure path that deadlocked, the rulings from the playground and from a second consumer, the alternatives the component model rejected, and the open questions.

Each section is kept as it was written, under the heading of the part of the specs it came from. An open question that the retirement made moot is marked at its start. The only other edits are links that point at a section still in the specs.

---

## From specs.md: Architecture

### Short forms

Status: **built** (ruled 7 October 2026; built 8 October 2026).

`t()` is `toghen()`, `:t()` is `:toghen()`, and `@t` is `@toghen` with
everything after it unchanged: `@t base`, `@t mode`, `@t path;`, `@t declare`,
`@t contexts`. They are aliases, not replacements. The long forms stay, because
every existing stylesheet and the documentation use them, and an alias costs one
name in each of three places.

**One prefix, shortened; never dropped.** `@mode` and `@base` read better and
were rejected. Undecorated at-rule names are CSS's, and one CSS or another plugin
ships later would collide with no error. The plain block directive has no keyword
to drop, so dropping the prefix would still leave `@t ds.button;` beside `@base`:
one family written two ways. With the prefix shortened, every directive is `@t`
followed by what the long form says, and the alias is mechanical.

**`t(` is matched as a whole name.** CSS function names end in `t(` often
(`inset(`, `rect(`, `repeat(`, `format(`), so `t(` counts only where a function
name can start: at the beginning of a value or after whitespace, a comma, `(`,
`/` or an operator, never after a letter, a digit, `-` or `_`. The same boundary
applies to `toghen(`. `:t(` is matched with its colon and not after a second one.

**A known risk, accepted.** Plain-named functions are CSS's too; CSS's own newer
functions are plain (`if()`, `env()`), and author functions are dashed
(`--name()`). A CSS `t()` is unlikely and not impossible. If one ships, the long
form is unaffected and the alias is withdrawn.

### A context as a selector

`:toghen(theme=dark)` states a context, and the document spells it. The author
no longer writes `[data-theme='dark']` in components, so a context renamed or
re-spelled (an attribute becomes a class, a context becomes a media query) is a
change in one place, the resolver document, and the stylesheet keeps meaning
what it said.

**A pseudo-class, because CSS already says "same element or descendant" with
position.** `.card:toghen(theme=dark)` and `:toghen(theme=dark) .card` differ the
way their hand-written forms do. A directive with a flag for the relationship
would restate, badly, what a selector says. It also works unchanged inside native
nesting (`&:toghen(theme=dark)`): the plugin replaces text in a selector and does
not need to know where the rule sits.

A selector-spelled context is allowed inside `:not()`, `:is()`, `:where()` and `:has()`, where it means exactly what its selector says; the plugin refuses an at-rule-spelled one there, since a wrapping at-rule has no meaning inside a pseudo-class.

**A list is a compound selector, same element only.** The case it serves is a
token built from two modifiers, which `contexts` can only warn about: the author
writes the combination and gets `[data-theme='dark'][data-density='compact']`.
Measured ([results](./measurements/RESULTS.md), fixture
[c4.html](./measurements/c4.html)): both attributes must be on one element; on two
elements the selector does not match. The pseudo-class cannot express modifiers on different elements,
and does not pretend to.

**A context spelled only as an at-rule wraps the rule.** A selector cannot
express `@media`, so the rule is wrapped in it, in place, which also keeps a rule
inside the layer it was written in. This is why the position rules in the
reference are narrow: an at-rule has no ancestor to describe, so a context of
that kind next to a combinator other than a leading descendant one, or under
`:not()`, has no faithful rewrite and is refused instead of guessed.

**The selector spelling must be compound.** The plugin joins it to the author's
own selector; `a b` or `a, b` cannot be joined, and splicing one into the middle
of a compound would change what the rule matches.

**The modifier needs a collection.** Modifiers belong to collections, and the
pseudo-class names none. It looks in the collection of the `@toghen base` in
scope when there is one, otherwise in all of them, and a name found in two is an
error: guessing which spelling is meant would be a silent wrong answer.

**A failure leaves the rule as written.** For the reason given under
[Error Modes](./specs.md#error-modes): the text stays visible, and a browser drops a rule
whose selector it cannot parse, so it cannot be mistaken for a working rule.

**Names match case-insensitively** (*ruled 6 October 2026, built*). The
resolver lower-cases modifier and context names, as the standard asks, so
`valueAt({ Theme: 'Dark' })` answers; `:toghen(Theme=Dark)` and the mode
argument of `toghen(path, Theme=Dark)` follow the same rule, so the plugin and
the lib answer the same question the same way. The mode argument's rule lives
in the lib's `modeNamed()`, once, where every adapter routes; the selector's in
the plugin, which matches names before it writes the document's spelling.

**A `:toghen()` left in an at-rule's parameters is reported** (*ruled 6 October 2026, built*). Only rule selectors are rewritten; `@scope (.x:toghen(theme=dark))` passed through untouched, and a browser drops it. After the walk, the plugin reports any `:toghen(` still found in an at-rule's parameters through `onUnresolved`. Rewriting it there, for `@scope`, waits for someone who needs it.

**Before other tools.** The pseudo-class is not CSS, so the plugin must run
before anything that parses selectors, and `@toghen base` applies to its
container, so the plugin must read the tree before anything that flattens
nesting and moves rules out of it. The guide says where to put it; no tool is
named there that has not been run beside this one.

### Components read the property, the token layer declares it

Until now `toghen(path, mode)` chose the value: the component named the mode,
and the sheet held literals. With `tokenLayer` set the split is the one CSS
already has. The token layer *declares* every context as custom properties; every
other layer *consumes* by name, and the cascade, at the element, picks the
context. A component written `toghen(ds.card.surface)` is correct inside any
subtree, which is the designer's intent: this surface, in whatever context it
finds itself.

**The fallback is the default context's literal.** `var(--card-surface, #ffffff)`
fails soft where the token layer is not loaded or a property is missing. The cost
is bytes, and that a missing declaration is hidden rather than reported; this is
the trade the open question on fallbacks named, taken for the consumer side only.
The token layer's own `var()`s under `references: 'var'` stay unfallbacked,
because there a missing target is a bug that should show. The consumer fallback
is a resolved literal, never a `var()`: a fallback that is a `var()` needs its
own fallback, and the chain ends nowhere.

**Members read their own properties, since 8 October 2026.** Only a token that
`@toghen declare` would declare has a property to read, and at first a member
path (`ds.type.body.fontSize`) had none: members stayed literals even outside
the token layer, so a dark subtree turned a card's surface dark and left its
shadow's colour at the default's. What was missing was a naming rule for an
inner part. With names spelled by `cssIdentifier`, a member path has a name, and
a composite with longhands declares its members (see *How a query is printed*),
so a plain read of such a member, `toghen(ds.card.border.color)`, reads its
property outside the token layer as any token does,
`var(--card-border-color, #d0d0d6)`. What remains literal is a shadow's member:
`box-shadow` has no longhand to read it through.

**An explicit mode is the author's choice.** `toghen(ds.card.surface, dark)`
says which value is meant; a `var()` would hand the decision back to the cascade.
So it writes the literal, **whatever `references` says** (*corrected 8 October
2026*: under `references: 'var'` an explicit mode wrote `var()` of the first hop,
which the cascade then decided, against this rule). Inside the token layer, and
without `tokenLayer`, `references: 'var'` keeps its first-hop form, which is how
a token sheet points at the tier below. So does a read under `@toghen mode`, the same choice
made for several reads; a selector's `:toghen()` does not (see *The query
scope*).

**Inside the token layer, no read of a token's own property.** The declarations
themselves must hold values, or the first-hop `var()` that `references: 'var'`
writes to point at the tier below, never a `var()` of themselves.

**Why an option, and why the layer by name.** Without `tokenLayer` the plugin
cannot know which positions are token declarations, and a plugin that wrote
`var()` for them would break every existing stylesheet. The layer is the one
thing that separates "declares" from "consumes" in a stylesheet that is not
otherwise annotated. Sublayers of the token layer count as inside, since that is
where `contexts` writes them. Unlayered rules count as outside: they beat any
layer, so they are consumers by position.

### Relative paths

`@toghen base ds.card;` is a prefix for what follows in its container, and a
leading dot marks a path as relative. A stylesheet for one component names the
component once, and a rename touches one line. The spelling stays greppable:
`toghen(.surface)` still contains `toghen(`, and the full path still works
anywhere.

**Scoping is by container, shadowing replaces.** A container is a rule, an
at-rule, a layer or the stylesheet, which are the units an author already thinks
in. An inner base replaces the outer instead of adding to it, so what a path
means is decided by the nearest base above it; a base that is itself relative
is therefore an error: a base is always a full path, never joined to the outer
one. Joining would make the meaning of a path depend on a chain of bases, and the
nested component can write its whole path once.

**Considered and rejected: a base derived from the layer name.**
`@layer components.card` meaning `ds.card` is tidy and saves a line. It makes the
meaning of every path depend on a name chosen for another purpose, and a
rename of the layer changes it with no error, only different tokens. An explicit
line costs one line. Also rejected: finding a token from its custom-property
name (`toghen(--card-surface)`), because `propertyName` is a function the author
can replace and is not guaranteed to be injective.

### The query scope

Status: **built** (ruled 7 and 8 October 2026; built 8 October 2026).

A query asks three things: *which token* (a path, relative through `base`), *in
which context* (a mode), and *printed how* (a literal, a `var()`, or a block of
declarations). Until now the context was per call only, so a selector that
named a context did not set it for the queries inside its rule:
`.card:toghen(theme=dark) { padding: toghen(.pad) }` wrote the default's value.
Under `tokenLayer` the cascade made the two agree; under literal output they
silently differed.

The scope has two fields, a base path and a mode. `@toghen base` sets the first;
`@toghen mode` sets the second; a selector's `:toghen()` sets the second for its
rule. Every query inside a scope answers in it.

**The directive is `@toghen mode`.** *Mode* is already the word for what it sets:
`toghen(path, mode)`, `@toghen path, mode;`, `@toghen declare path, mode from
base`. The scope sets the mode a call would otherwise carry. `@toghen context`
was rejected for sitting one letter from `@toghen contexts`, which declares, the
opposite job; a typo between them would do the wrong thing quietly. `@toghen in`
was a new word for an existing idea.

```css
.button {
  @toghen base ds.button;
  &.is-hover {
    @toghen mode state=hover;
    color: toghen(.fg);
    background: toghen(.bg);
    border-color: toghen(.edge);
  }
}
```

**Its container rules are the base's.** It applies to what follows it in its
container, nested containers included; a nested one applies inside its container
and the outer one again after it; it is removed from the output. Its grammar is
`@toghen mode <mode>;`, a mode in either spelling, pairs or a plain name, as the
call's argument takes it. `mode` joins `declare`, `contexts` and `base` as a
reserved first word.

**How scopes combine: merge per modifier, only when both are pairs.** A scope
written as pairs (`theme=dark state=hover`) is a set of independent choices, and
a nested scope that names one modifier has no reason to touch the others:
`.card:toghen(theme=dark) { @toghen mode state=hover; … }` answers in
`theme=dark state=hover`, and only a modifier named again is replaced. Replacing
the whole set would make the selector's `dark` disappear the moment an inner rule
set a state, which breaks the case the scope is for. A plain mode name has no
parts, so where either side is one, the inner replaces the outer whole, as an
inner base does. Modifiers named by neither side stay at their defaults, as they
do in a call's argument today.

The order, outermost first: a selector's `:toghen()`, then `@toghen mode`, by
nesting, then the mode written on the call, which is the nearest of all and wins
the same way. One rule, ordered by nesting only; a selector and a directive are
the same kind of scope.

**One line where one line does.** A mode on the call serves one query
(`@toghen ds.button, state=hover;`); `@toghen mode` serves several queries in a
rule that share a mode; a selector serves a whole rule. A block query does not
set the base as a side effect: a query that changed how every path after it reads
would make the order of lines change meaning, and the base is always written
where it takes effect.

**Declaring directives ignore the scope.** `@toghen declare` and `@toghen
contexts` declare; they do not query. Their modes are their own arguments.

**Pairs are checked where the scope is written, and applied where they fit.**
The pairs of a selector or of `@toghen mode` must name a modifier the way
`:toghen()` already requires: in the base's collection when a base is in scope,
otherwise in exactly one collection (see *A context as a selector*). A typo is
reported there, once, through `onUnresolved`. A query then takes from the scope
only the pairs its own collection has modifiers for, and passes over the rest:

```css
.card:toghen(theme=dark) {
  background: toghen(ds.card.surface);  /* ds has theme: dark */
  padding: toghen(space.md);            /* space has no theme: its default */
}
```

Passing over cannot hide a typo, since it was caught where the scope was
written; it only skips a modifier that does not apply to this collection. A plain
name in a scope must be a mode of some collection, applies to the collections
that have it, and is passed over by the others. **A mode written on the call
stays strict**: it is named for that one token, and a pair its collection does
not know is an error, as today.

**Under `tokenLayer`, an `@toghen mode` pins; a selector does not.** An explicit mode on the call writes the literal, because the author chose the value. A mode set by `@toghen mode` is the same choice made for several calls, so a read outside the token layer inside it writes the literal too: `.swatch .button { @toghen mode theme=dark; … }` shows a dark button on a light page. A literal pins every modifier, the ones the scope does not name at their defaults, so a pinned swatch inside a compact subtree keeps the regular density; the guide says that putting the context's own spelling on the element in the HTML is the plainer way, and keeps the cascade.

A selector's `:toghen()` does not pin. The rule only matches where the context is set, the token layer's blocks for that context apply there, and the `var()` already reads the context's value; a literal would add nothing for the named modifier and would pin the others to their defaults, wrong inside a subtree that sets them. So under `tokenLayer` a selector scope changes the output of no read outside the token layer; it changes the literals, which are what the scope was found missing for. Inside the token layer, and without `tokenLayer`, every scope sets the literal's mode.

A selector naming an **element state** is the exception: nothing but that rule sets a state, so a read in it writes the state's value (see *Element states*).

### Why a block is an at-rule

A function yields a value, and a block is declarations. `toghen()` sits inside a
declaration's value, so whatever it returns becomes the value of one property;
there is no spelling of a function whose result is three properties. An at-rule
sits where declarations sit, and PostCSS can replace it with them. So the block
directive is `@toghen`, with the same path and mode grammar as `toghen()`.

**Block-ness is decided by `$type`, not by shape.** A typography value and a
shadow layer are both objects of members, and guessing from the shape would
expand one layer of a shadow into `offset-x:`, `blur:` and other properties that
do not exist. The type is what `resolveToken()` reports, inherited `$type`
included, and the set of block types is one constant in `src/index.ts`. The kind
belongs to the type, not to this adapter; when a second adapter needs to ask it,
it moves to the core's type handlers.

The property is the member name kebab-cased, not a table. DTCG typography member
names are the CSS longhands camelCased, so a member the standard adds later is
written without a change here.

**An at-rule left in place is harmless.** On `warn` and `ignore` a failed
`@toghen` stays in the output, as a failed `toghen(` does. A browser ignores an
at-rule it does not know, and the directive stays visible and greppable, which is
the same reason given under [Error Modes](./specs.md#error-modes).

**A value with no spelling is refused, never stringified.** `valueToCss` used to
end in `return String(value)`, which turned every one of the above into the
literal text `[object Object]` in a stylesheet, silently. That is the same defect
the structured-colour path had before this package existed; a fallback producing
plausible-looking output is how it survived a second time.

Adding a type to the core therefore does **not** silently produce broken CSS
here: it produces a refusal naming the shape, which is the outcome that gets
noticed.

### A group as a block

Status: **built** (ruled 7 October 2026; built 8 October 2026).

A system can name a component's tokens by the properties they fill:

```json
"button": {
  "backgroundColor": { "$type": "color", "$value": "{color.accent}" },
  "paddingBlock":    { "$type": "dimension", "$value": { "value": 0.5, "unit": "rem" } },
  "font":            { "$type": "typography", "$value": { … } },
  "hover": { "backgroundColor": { "$type": "color", "$value": "{color.accent-strong}" } }
}
```

Then `@toghen ds.button;` on the group writes the component: one declaration per
token one level down, the key spelled as a property, the value what
`toghen(path)` writes for that token in that position.

```css
.button       { @toghen ds.button; }
.button:hover { @toghen ds.button.hover; }
/* tokenLayer: 'tokens', typography: 'font' → */
.button {
  background-color: var(--button-background-color, #1a66e6);
  padding-block: var(--button-padding-block, 0.5rem);
  font: var(--button-font, 600 0.875rem/1.25 Inter, sans-serif);
}
.button:hover { background-color: var(--button-hover-background-color, #1450be); }
```

**No new syntax.** `@toghen path;` already means "write this as declarations";
a group becomes one more thing it accepts. A path naming a token keeps today's
behaviour: a block expands, anything else is refused with today's messages.

**The key is spelled by the CSSOM rule**, the one `element.style.backgroundColor`
uses and that a typography member already follows here: each capital becomes a
hyphen and its lowercase. A vendor property is a key with a leading hyphen
(`-webkitLineClamp` → `-webkit-line-clamp`). The function is lib's `cssIdentifier`, shared with
the custom property names (see *Custom property names*).

**Each value is `toghen(path)`'s.** So everything a single read does, a group
read does per token: `var()` with the default's fallback outside the token layer,
the literal inside it or under a pin, the scope's mode, `references: 'var'`. No
second way of writing a value exists to drift from the first.

**Subgroups are not written.** A group inside the group (`hover`) is a part read
by its own path. Writing it would need a property to hang it on, and the only one
available is its key, which is not a property.

**A key that is not a known CSS property is reported, and written.** `bgHover` becomes `bg-hover: …`, which a browser drops without a word, the kind of silent failure the query scope was opened to remove.

The plugin checks each spelled key against [`mdn-data`](https://github.com/mdn/data)'s `css/properties.json`, MDN's own machine-readable CSS data (CC0), and reports an unknown one through `onUnresolved`. It still writes it: the data lags CSS, and a property newer than the data must not be removed by the tool that failed to know it. Under `throw` the build stops, which is what CI wants.

The same data gives each shorthand's longhands (see *How a query is printed*), so one dependency serves both checks. It is a dependency of this adapter only; lib stays on `culori` alone. (Ruled 8 October 2026, replacing stylelint's `known-css-properties`, which knows only whether a property exists.)

**A token its position cannot write is reported; the others are written.** A
typography token under the default `typography: 'block'` is refused as a value,
so `font` in a group under `'block'` is reported with the message `toghen()`
gives, and the rest of the group is written. The fix the message names is
`typography: 'font'`, or `@toghen ds.button.font;` for the longhands. A group
that holds no token one level down is reported as naming nothing to write.

**A typography key under `'font'` writes what the shorthand cannot carry beside it** (*ruled and built 8 October 2026*). The group wrote `font` and stopped, so `letterSpacing`, and any other member outside the shorthand's five, never reached the rule. `@toghen declare` already declares those members beside the shorthand (`--type-label-letter-spacing`); the group now writes them too, after `font`, one declaration per member at its own property (`letter-spacing`). Each value is what `toghen(path.member)` writes in that position: under `tokenLayer` outside the token layer, `var(--eyebrow-font-letter-spacing, 0.5px)`, the member property `declare` gave; otherwise the literal. A key whose typography value is a reference to another typography token (`"{type.label}"`) writes the referenced token's members, as `toghen(path.member)` already resolves through it.

**Order** is the group's, as the document lists its keys.

**Considered and rejected.**

- *Writing only keys that look like properties*: no rule tells `bgHover` from `paddingBlock` without a list.
- *Trusting the naming*: no dependency, and a typo fails silently.
- *A table from keys to properties in the document*: the key already is the property, spelled the way CSS spells it from script.

### How a query is printed

Status: **built** (ruled 8 October 2026; built 8 October 2026).

A query asks which token, in which context, printed how. The third has been
decided by options and position: `tokenLayer` and where the read sits choose a
literal or a `var()`, `typography` chooses the `font` shorthand or longhands.
Those stay the defaults. A query may now say otherwise, with `as` and a form
right after the path, before any mode:

```css
.chart  { --series-1: t(ds.color.accent as value); }   /* #1a66e6, wherever it sits */
.button { background: t(.bg as var); }                 /* var(--button-bg, #1a66e6) */
.card   { border-color: t(.edge as value, theme=dark); }
.card   { @t ds.card.border as longhands; }
.text   { @t ds.type.body as shorthand; }
```

| Form | Where | Writes |
|---|---|---|
| `value` | `toghen()` | The resolved literal, as with no `tokenLayer`, in any position |
| `var` | `toghen()` | `var(<name>, <literal>)`, the property read with the default's fallback, in any position, `tokenLayer` set or not; refused for a path with no property of its own (see below) |
| `longhands` | `@toghen` | One declaration per member of a composite, at the longhands below |
| `shorthand` | `@toghen` | One declaration: the composite as its shorthand, at the property its key names (`border`, `borderTop` → `border-top`); a typography token at `font`, as `typography: 'font'` writes it, **and each member the shorthand cannot carry** (`letterSpacing`, `textTransform`, `textDecoration`, and any further CSS property) at its own property beside it, valued as the group form and `declare` value them (*ruled 12 October 2026, built the same day*) |

**`as` comes before the comma**, so it cannot be read as part of a mode. `as` and the four form names are reserved after a path; a token path never holds a space, so nothing that parses today changes meaning. A form where it does not apply (a `longhands` on `toghen()`, a `value` on `@toghen`, `longhands` on a type with none) the plugin refuses through `onUnresolved`, naming the form and the token's type.

**Prior art.** Style Dictionary decides the same choice per token with an
`outputReferences` function, and splits composites with its `expand` option.
`@csstools/postcss-design-tokens` puts a keyword after the path,
`design-token('size.spacing.small' to rem)`, the same slot used for unit
conversion. Unit conversion is not in this design.

**Longhands come from mdn-data, not a table.** A composite is written member by member: member *M* of a composite whose key is the property *K* goes to *K*-*M* when mdn-data lists that among *K*'s longhands, so `border` writes `border-width`, `border-style`, `border-color`, and a border token at `borderTop` writes `border-top-width` and the rest. Otherwise *M* goes to its own spelling when that is a property, which is a typography member (`fontSize` → `font-size`), wherever the typography token sits. For anything else the plugin refuses the token, naming the member. A `shadow` has no longhands (`box-shadow` has none) and a `gradient` is refused as everywhere. The key is spelled by lib's `cssIdentifier`.

`@toghen path;` with no form keeps today's behaviour: a typography block expands to longhands, a composite value is refused.

**`as shorthand` on typography no longer drops members** (*ruled and built 12 October 2026*). It wrote `font: …` alone, so `letter-spacing` and `text-transform` were lost, while the group form and `declare` write them beside the `font` line. Now `as shorthand` writes the same set: the `font` declaration, then each member the shorthand cannot carry. Output of a token with only `font` members is unchanged, and a bare `@toghen path;` is untouched; the `typography` option still decides only whether a bare block writes longhands or the shorthand, and `as longhands` is the way back. Ruled against also letting the option change the bare form of a block (a larger change, moving existing output).

**Members get properties, which closes a limit.** Under `tokenLayer` a longhand read outside the token layer reads the member's own property, `var(--card-border-width, 1px)`, so a border's colour follows the cascade where before it was a literal (see *Components read the property*).

For that, `@toghen declare` and `@toghen contexts` declare, beside a composite's own property, one property per member that has a longhand: `--card-border-width`, `--card-border-style`, `--card-border-color`, named by `cssPropertyName` on the member path. Under `typography: 'block'` a typography token's members are declared the same way (`--type-body-font-size`), where before the token was skipped. A context block declares a member property by the same comparison of resolved values as any token. With `references: 'var'`, a member written as a reference is its `var()`. A shadow's members get none: there is no longhand to read them.

**`composites: 'shorthand'` declares a composite's own property and no member properties; a directive may override it** (*ruled and built 8 October 2026*). The option takes `'longhands'`, the default and today's output, or `'shorthand'`. It sits beside `typography: 'block' | 'font'` and works the same way: one choice for the system, followed by both declaring and reading.

- **Declaring.** Under `'shorthand'`, `@toghen declare` and `@toghen contexts` write `--card-border` and no `--card-border-width`, `-style`, `-color`.
- **Reading.** Under `'shorthand'`, a longhand read (`toghen(ds.card.border.width)`, `@toghen ds.card.border as longhands;`) under `tokenLayer` outside the token layer writes the literal, `1px`, not `var(--card-border-width, 1px)`: the property does not exist, and a `var()` naming it would claim a context reaches the read when none does. A whole read (`toghen(ds.card.border)`, `as shorthand`) is unchanged.
- **The override.** `@toghen declare ds.card as longhands;` and `@toghen contexts ds as shorthand;` set the form for that directive's output alone. The form comes after the path and before the comma, as in a query: `@toghen declare ds as shorthand, theme=dark from light;`. `value` and `var` are refused through `onUnresolved` as forms of `toghen()`.

Two needs bring it. A system that never reads a longhand gets a sheet without three properties per border. And a system that keeps a component tier from reading a primitive can keep it: under `references: 'var'` each member property is a `var()` of its own member's first hop, so when `card.border` is `{stroke.subtle}`, `--card-border` reads `var(--stroke-subtle)` but `--card-border-width` reads `var(--space-1)`, the primitive under it. Pointing the member property at the referenced token's member property instead (`var(--stroke-subtle-width)`) was asked for and is not done: `stroke.subtle` sits at a key that is not a CSS property, so it has no member properties, and the `var()` would name nothing. Giving every referenced composite member properties is the remaining way; it waits for a system that needs longhands and tiers both.

**Typography is not affected.** Its members beside `font` are not longhands of a shorthand; they are the properties the shorthand cannot carry, and dropping them loses them. It follows `typography` under either form.

**Reads follow the option, not the override.** A read cannot see which directive declared what: the directive may sit in another stylesheet, or another build. So reads follow `composites`, and an override is the author's exception, with its cost stated. `as longhands` under `'shorthand'` declares member properties no read uses, which is harmless. `as shorthand` under `'longhands'` leaves reads writing `var(--card-border-width, 1px)` with nothing declaring it, so they always take the fallback, the default context's literal, and a context does not reach them. The reference says so beside the override.

### Element states

Status: **built** (ruled 8 October 2026; built 8 October 2026).

*Superseded 13 October 2026 by [The component model, in standard CSS](./specs.md#the-component-model-in-standard-css): a state is a part in the path, written as a nested rule of the group's mixin. This section records the output as it is until the build.*

Modifiers are of two kinds, and CSS treats them differently.

- **Ambient contexts** (theme, density, contrast, brand) are set on an ancestor
  and hold for its subtree. Custom properties inherit, so they live in the token
  layer: a sublayer per modifier in resolution order, a context as a remapping of
  pointers, a chain where one decision spans two. A component names none of them.
- **Element states** (hover, pressed, disabled, selected) belong to one element
  and must not pass to its descendants. Written as a block, `:hover { --x: … }`
  is wrong: `<html>` is hovered too, so every button under the pointer's path
  would look hovered.

**The document says which kind.** `"inherits": false` beside the modifier's CSS
spelling marks an element state, CSS's own word for a value that does not pass
down (`@property`). Absent, it is `true`, today's behaviour, so no existing
document changes meaning. The plugin never infers the kind from the spelling: a
pseudo-class can only be an element state, but `[data-state='open']` could be
either, and a guess would be a silent wrong answer.

```json
"state": {
  "default": "rest",
  "contexts": { "rest": [{}], "hover": [ … ], "pressed": [ … ], "disabled": [ … ] },
  "$extensions": { "com.toghen": { "css": {
    "selector": ":{context}",
    "inherits": false,
    "contexts": { "pressed": { "selector": ":active" } }
  } } }
}
```

**`@toghen contexts` writes nothing for an element state.** The rest values are
the defaults', and the states are written by the components that use them.

**A block writes its component's states.** `@toghen path;` in a rule writes the
rule's declarations, then one sibling rule per non-default context of each
element-state modifier its tokens depend on (`dependsOn`, lib):

```css
@layer components { .button { @t ds.button; } }
/* → */
@layer components {
  .button {
    background-color: var(--button-background-color, #1a66e6);
    color: var(--button-color, #ffffff);
  }
  .button:hover    { --button-background-color: var(--surface-accent-strong); }
  .button:active   { --button-background-color: var(--surface-accent-deep); }
  .button:disabled { --button-background-color: var(--surface-muted); --button-color: var(--text-muted); }
}
```

- *The selector* is the rule's selector joined to the context's spelling, as `:toghen()` joins it, each part of a list on its own (`.a, .b` → `.a:hover, .b:hover`). The plugin refuses a spelling that cannot be joined (not compound, or an at-rule), naming the context.
- *The contents* are only the tokens that vary on that state.
- *The order* is the resolver's: modifiers in resolution order, contexts in the
  document's order. Two state rules can match at once (`:hover` and `:active`);
  source order decides, so the later one wins as it does in the resolver. A pair
  that needs its own value has two answers, below (*Combined states*).
- *The output is flat*: sibling rules after the rule, never nested, so nothing
  downstream depends on CSS nesting. The rule's own `@toghen` is replaced in
  place as today.
- It is the principle of `@toghen contexts`: a directive writes everything the
  document says about its target. Adding a state to the document adds its rule
  to every component that uses it.

**A state rule re-declares the token's own property, under `tokenLayer`.** The state does not get a property of its own; its rule sets the token's property on the element, as a Figma variant pins a mode on its node. A declaration on an element beats an inherited one, so the rest rule's `var()` reads the state's value there, descendants that read the token follow (an icon in the button turns with it), and nothing needs a name. The value written is the token's step for that context (the state's step in lib's `contextsOf` chain), with references kept as `var()` of the first hop whatever `references` says, so a theme set above still reaches it; a literal step is that literal.

Where an ambient modifier that comes **later** than the state in resolution order also defines the token, the later one must win on hover too, and a plain re-declaration in a component layer always wins. Under `bind: 'chain'` the value is then a chain head that reads that modifier's link first (`var(--button-background-color--theme, var(--surface-accent-strong))`); without it, the plugin gives the warning it gives for a token that changes under two modifiers, and writes the step.

**A token that varies on a state through a reference** (*corrected 8 October 2026, after the first build*). `button.backgroundColor` is `{surface.accent}`, and `hover` redefines `surface.accent`. The button's own step is unchanged, and writing `var()` of its first hop on the element reads the rest value, since `--surface-accent` was substituted where it was declared. Writing the resolved literal instead pins every ambient modifier, and leaves a descendant that reads `--surface-accent` on the rest value. The rule is the one complete blocks follow (see *Declaring a context*): a state rule re-declares the **closure**, every token on the reference path from what the block writes down to the token the state defines, each with its own text in that state. `--surface-accent` gets the state's step, `--button-background-color` its unchanged `var(--surface-accent)`, and both are substituted on the hovered element.

Under `references: 'resolve'` the token layer holds literals and there is no path to re-declare: the state rule writes the token's literal in that state, and, when the token also depends on an ambient modifier, gives the two-modifier warning.

**Without `tokenLayer`** there are no properties to re-declare. A state rule writes the CSS properties with the literal for that context, every ambient modifier at its default: `.button:hover { background-color: #1450be; }`.

**A state's scope written by hand.** `.button:t(state=hover) { @t ds.button; }`
writes only that state's rule, as above. A single read in it,
`.button:t(state=hover) { background: t(.bg); }`, writes what the token is in
that state: under `tokenLayer` the step with references kept (or the chain head),
since a `var()` of the token's own property would read the rest value; without
it, the literal. This is where an element-state selector differs from an ambient
one, which does not change a read under `tokenLayer` (see *The query scope*): an
ambient context is set by the cascade where the rule matches, a state is set by
nobody but this rule. A token that does not vary on the state reads as usual.

**A single read can re-point the component's own property** (*ruled and built 12 October 2026*). A system whose components read only their own wiring, never a semantic token, cannot use the plain read above: it writes `var(--border-separator)`, the state's step. And `as var` there reads the component's own property, which holds the rest value: the form is wrong in that place. So `as var` in a state's scope gets its honest meaning. `t(.scrollbarColor as var)` in `.quiet:t(state=hover)` writes the read as `var(--scroller-scrollbar-color)` **and declares that property in the same rule** with the state's step:

```css
.quiet:t(state=hover) { scrollbar-color: t(.scrollbarColor as var) transparent; }
/* → */
.quiet:hover { --scroller-scrollbar-color: var(--border-separator); scrollbar-color: var(--scroller-scrollbar-color) transparent; }
```

- **The value declared** is what a state rule writes for that token: the step in that state, references kept as `var()` of the first hop under `references: 'var'`, the literal otherwise; with `tokenLayer` unset it is still declared, on the element, since the declaration is what makes the read right.
- **Where the declaration sits:** in the same rule, immediately before the first declaration that reads the property; one declaration however many reads of the token the rule holds.
- **When it applies:** the rule's scope names an element-state context (written by `:t()` or pinned by `@toghen mode` that names only element states, as above) and the token varies on it. A token that does not vary on the state, or a scope that names an ambient modifier, reads as `as var` does today.
- **Refused as now:** `as var` on a path with no property of its own.
- **A plain read is unchanged,** and no option makes the re-pointing the default: that would move the output of every existing state rule.
- **The limit stays,** stated: a state that changes the token only through a reference leaves the referenced property at its rest value; only a block, which re-declares the closure, is right then.
- **What counts as a state scope.** A mixed selector, `:t(theme=dark, state=hover)`, counts as one, as it does for a plain read; a pin that names an ambient modifier does not. A read with a mode argument, `t(x as var, theme=dark)`, behaves as before.

**Not designed:** leaving a state out of a block, for a component that handles
`disabled` its own way.

#### Combined states (*ruled 12 October 2026, documented only*)

The later modifier wins a property whole, so a control that is selected and hovered loses its selection tint when hover sets the same property. The document does not give a pair its own value, and will not: a source naming a combination of contexts breaks the sum that both adapters are built on. Two ways already work, and the guide shows both.

- *A third element-state modifier,* ordered after the two and spelled as the compound. Probed: it writes `.row:is([aria-selected='true']):hover {…}`. In Figma it is an extra axis, pruned with `include`.
- *Composing instead of replacing.* Hover adds a wash over whatever the selection set, so no pair needs its own value. This is what `toghen-ui`'s hover wash does, and it is the lighter answer when it fits.

#### A component whose states live on a child (*ruled and built 12 October 2026*)

A context has one spelling for the whole document, so a block joins it to the rule's own selector. For a wrapper whose state is carried by a child (a field whose focus is its input's, a checkbox label whose checked state is its box's) that writes rules that never match: `.field:focus-visible`, on a label that cannot be focused. The component needs to say how its states join.

```css
.field { @toghen states via ':has(> input{state})'; @toghen ds.field; }
/* → .field:has(> input:focus-visible) { … }
     .field:has(> input:is(:disabled, [aria-disabled='true'])) { … } */
```

- **The directive** `@toghen states via '<selector>';` (short form `@t states via …`) sits in a rule and applies to the blocks in that rule and its nested rules, found by the same walk-back that `@toghen mode` and `@toghen base` use. The string holds `{state}` at least once; each occurrence is replaced by the document's spelling of the state being written. A string with none is refused, naming the rule. The spelling stays in the document, in one place; only the shape of the join is the component's.
- **What it changes.** The selector of the sibling rules a block writes: the rule's selector joined to the `via` string with each state's spelling put in, instead of the spelling joined to the rule's selector. Everything else about those rules is as above. With no directive, nothing changes.
- **A `:toghen()` nested in a pseudo-class sets a scope.** Until now a `:toghen()` inside `:has()`, `:is()` or `:where()` wrote the document's spelling and set no scope, so a plain read in the rule got the rest value. It now sets the scope the way an outer `:toghen()` does, so `.field:has(> input:t(availability=disabled)) { color: t(.color); }` reads the disabled value. Two exceptions, stated: under `:not()` it sets none, since negation means the opposite context; and a rule whose alternatives name different contexts of one modifier (`:is(:t(a=b), :t(a=c))`) sets none for that modifier. This fixes the surprise that the directive makes visible, and needs no `@toghen mode` pin.
- **In the document of the system that found the gap:** the selection spelling gains `:checked`, since a native checkbox carries `:checked`, not `aria-checked`; it never matches a row, so it is harmless there.
- **Figma** is unaffected: a variant pins the modifier's mode on the component root, and how CSS joins the selector is invisible to it.

- **A limit found in the build: one join for every state of a block.** `via` joins all the states the block writes through the child, hover and pressed included. That is right for a field and a plain checkbox label, whose every state is the child's. It is wrong for a boxed checkbox, where hover belongs to the whole label (`:has(> input:hover)` would wash only when the pointer is over the box itself), and for a disclosure row, whose open state sits on the summary button and whose hover sits on the row. Those components keep their hand-written pairs, with the reads pinned by a nested `:toghen()` instead of `@toghen mode`. A block cannot pick a spelling per state; that is the case the named spellings below would cover, and now has two real components behind it.
- **A limit found in the build: an alternative that names no context.** `:is(:t(a=b), .other)` sets the scope for the whole rule, so the `.other` branch reads the state's value too. The ruling is applied as written and the case is not special-cased.

*An alternative kept for later: named spellings in the document* (*pinned 12 October 2026, not ruled; two components in the playground are waiting on it*). A context gets more than one spelling, `"contexts": { "visible": { "selector": ":focus-visible", "within": ":focus-within" } }`, and a rule or block picks one by name (`:t(focus=visible:within)`). Every spelling then stays readable by other tools, the stated reason for putting spellings in the document. It costs a new document field, a name argument in lib's `getContextSelector`, and validation. Wanted if a respelling appears that a join shape cannot express, for example `:focus-within` where no `:has()` is wanted.

### Element states against selectors, layers and pins

*Superseded 13 October 2026; see [The component model, in standard CSS](./specs.md#the-component-model-in-standard-css).*

Ruled 10 October 2026, built 11 October 2026. A large real system met three limits of the element-state rules above.

**A variant that beats a state.** A block writes `.day:hover { --day-background: … }`; a later hand-written `.day.selected { background: … }` sets the colour directly, at the same selector strength, so a selected day keeps its selected colour on hover. Two answers, both kept:

- *A variant that is a state, declared as one.* When `selected` is an element-state modifier of the document, the plugin writes both rules, in resolution order, and the later one wins where both match, as the resolver says. This already works; the guide shows it as the preferred way, since the document then states the order itself.
- *`stateLayer`*, an option naming the cascade layer that generated state rules are written into, as `tokenLayer` names the layer that declares. Set, every state rule a block writes goes into that layer (`@layer states { .day:hover { … } }`), placed at the top level of the stylesheet beside the block's own layers, and the author orders it after the components: `@layer tokens, components, states;`. A state then beats any hand-written variant, whatever the selectors. Unset, state rules stay beside their rule, as today. A nested layer (`@layer components.states`) was considered and rejected: rules written directly inside `components` count as its last sublayer, so they would still beat it (a fact of CSS cascade layers, not measured here). Moving a rule out of its place must not change when it applies: the at-rules that enclose the block's rule (`@media`, `@supports`, `@container`, but not `@layer`) are written again around the state rule inside the state layer, and so is a context spelled as an at-rule. A block inside a nested rule is refused under `stateLayer`, naming it, since the state rule would lose its parent's selector.

**A hand-written state rule can go into the state layer too** (*ruled and built 12 October 2026*). `stateLayer` moves the rules a block generates; a hand-written `.day:t(state=hover) { … }` stays where it is written, so it beats a variant class only by source order and specificity, and every new variant has to be placed above it. A marker in the rule, `@toghen layer;` (short form `@t layer;`), moves that rule into the state layer, with its own selector and the same enclosing at-rules (`@media`, `@supports`, `@container`) written again around it, exactly as for a generated state rule. The marker is removed from the output.

- **Opt-in, per rule.** A rule without the marker is never moved: moving a rule must not change when it applies, and an author may have placed a rule where it is on purpose. So existing output is unchanged. The marker is allowed on any rule, not only one that names a state: the author is saying that rule should beat the components.
- **It needs `stateLayer`.** With the option unset the marker is refused through `onUnresolved`, naming the rule, rather than ignored: ignoring it would silently undo what the author asked for.
- **Its rule must be at the top level,** as for a block: a rule inside another rule is refused, naming both, since the moved rule would lose its parent's selector.
- **Placement and order** follow the generated state rules: the layer block is written after the top-level node that holds the rule, in the order the rules are met. The move happens when the rule is finished, so a block, a relative path or a pin inside the rule is written first. An enclosing `@layer` stays; a `@media`, `@supports` or `@container` the move leaves empty is removed. A selector list is not split by the marker alone, only by the rule's contexts, so two parts that name different contexts each get their own layer block.
- **The word is taken.** `@toghen layer;` could once have meant a block for a collection named `layer`. The marker wins; a collection with that name is written with its full path.

**A selector list naming a different context in each part.** `.quiet:t(state=hover), .quiet:t(state=focus-within) { … }` was refused: a read in it has one value per context, and the rule named two. Now a rule whose list parts name different contexts is written as **one rule per part**, in the list's order, each with its reads answered in its own context. Splitting a list into adjacent rules changes nothing in the cascade: each part keeps its own specificity and its place. Consecutive parts that name the same context stay together; no part moves across another. A rule that reads nothing (no `toghen()`, no block) keeps its list. A `:where()` or `:is()` whose arguments each name a context is split the same way, each rule keeping the wrapper around its one argument (`:where(:hover)`); `:where()` keeps zero specificity, and an `:is()` whose arguments differ in specificity is refused, naming the selector, since splitting it would lower the specificity of its weaker arguments. One rule when every part's values agree was considered and left out: it saves lines and costs a comparison, and the split output is as correct.

**A pin to an element state keeps the ambient modifiers.** A read under `@toghen mode` wrote a literal, pinning every modifier the pin did not name at its default: an open disclosure pinned to `state=hover` showed the default theme's hover colour inside a dark region. A pin that names **only element-state modifiers** now reads as a state's scope written by hand does (above): under `tokenLayer` the token's step in that state with references kept as `var()` of the first hop (or the chain head), so the theme above still reaches it; without `tokenLayer`, the literal. A pin that names an ambient modifier writes the literal, as before: there the author asked to fix it. `as var` was not used for this: it already means the token's own property, which would read the rest value.

*The limit, stated.* A state that changes the token only through a reference leaves the first hop's property at its rest value. A system that puts hover on a shared surface (`surface.raised` changes on hover, `disclosure.background` is `{surface.raised}` in every state) reads, under such a pin, `var(--surface-raised)`, the rest value; the plugin then falls back to the literal, right in the default theme only, as a hand-written state read does. A block in the rule (`@toghen ds.disclosure;`) re-declares the whole closure and is right in every theme. Adding the closure's declarations to the rule of a single read would fix it at a cost: `--surface-raised` would read hovered for the element's descendants too. Left open (see *Open questions*).

### Not built: mixins

A way to name a group of declarations once and use it in many rules
(`@toghen define` and `@toghen use`) was considered and is not built. A mixin
that gains parameters, conditions and loops is a template language, and Toghen
already has one for generated artifacts: kdlet. The only form that would be
worth having here is textual substitution of paths, modes and context lists into
what this plugin already writes, and the tools it would save typing for are the
selector and relative paths above. Logic belongs in kdlet, not in a stylesheet
directive. Revisit only when a real stylesheet repeats the same lines.

### The default failure path deadlocked

`onUnresolved: 'warn'` is the default and it **hung the build**, with no error,
no timeout and no output, for as long as this package existed.

`decl.warn(decl.root().toResult(), …)` inside a `Declaration` visitor re-enters
PostCSS's own lazy processing, which waits on the walk that is calling it. The
visitor's second argument carries the `Result` directly and is what the plugin
uses now.

Nothing caught it because **no test ever passed `'warn'` as a value**: the string appeared in the test file only inside a helper's type signature. Every consumer that took the default and mistyped one token path got a build that stopped and never said why; the ones that passed `'throw'` never met it.

**A regression here announces itself as a test run that emits nothing at all.** Neither a per-test `timeout` nor racing the call against a timer converts it into a failure: the deadlock blocks the runner, and the runner buffers its report until a run that never ends. `test/plugin.test.ts` now exercises all three branches, and their existing is the guard; their going red is not available.

## From specs.md: The component model, in standard CSS

**Considered and rejected.**

- *A part rule setting the CSS property* (`background: var(--button-hover-background)`) instead of re-pointing. Simpler, and the icon inside stops following. Rejected for the reason of 8 October.
- *`--when-*` mixins for parts.* A wrapper's state is on a child, which no mixin argument can say, since arguments are values, not selectors. A part mixin applied under the author's selector is the honest form.
- *Keeping the dialect beside the standard form.* Two ways to say one thing, and the specs double.

## Ruled: gaps the playground found

Found 11 October 2026 by `toghen-ui`, the design system of the plugin's own screen, built as Toghen's customer; investigated the same day, ruled 12 October 2026. The full investigation, with code lines, prior art and costs, is in [toghen-ui/decisions.md](https://codeberg.org/Toghen/ui/src/branch/main/decisions.md#five-gaps-toghen-ui-found-in-toghenpostcss-and-toghenlib). Each workaround in `toghen-ui` is marked `TOGHEN GAP:`.

1. **A component cannot respell a state for itself.** Ruled and built: the rule-scoped `@toghen states via` directive, and a nested `:toghen()` sets a scope. Named spellings in the document are pinned as an alternative. See *Element states*, *A component whose states live on a child*.
2. **A group cannot mark a key as not a CSS property.** Ruled: documented only. Move the key into a subgroup, which is never written. The guide says so. A mark on the token (`css.property: false`) was not chosen; a per-use exception list is rejected, since it restates the same fact at every use.
3. **A colour from a data value plus tokens.** Ruled: documented only. The monogram's pattern is the right CSS: the data value is a property set on the element, and the tokens complete it in the rule, `hsl(var(--hue, 210) calc(toghen(…) * 1%) …)`. It cannot be a token, since a custom property declared at the root reads the data value at the root. Not built: a token with a parameter, which needs a new idea in the lib and both adapters and has no Figma meaning. *The side defect:* colours are written as hex, so an `hsl` colour with a `none` hue comes out with hue 0; ruled: documented, no code. A hex colour cannot carry a missing component, and CSS Color 4 treats a missing component as 0 when converting between spaces (not re-checked against the spec text).
4. **`as shorthand` dropped members of a typography token.** Ruled and built. See *How a query is printed*.
5. **No combined states across modifiers.** Ruled: documented only; combination sources stay out of the document. See *Combined states*.

## Ruled: issues from a second consumer (12 October 2026)

Three issues from the second real consumer, ruled the day they were filed; the generalised need is stated in each place.

1. **A hand-written state rule can go into the state layer.** Ruled and built: an opt-in marker on the rule, `@toghen layer;`. See *Element states against selectors, layers and pins*. Not chosen: moving every rule that names a state automatically, which changes where existing rules apply.
2. **A single read in a state rule can write the component's own custom property.** Ruled: `as var` in a state's scope re-points the property in the same rule. Built. See *Element states*, *A state's scope written by hand*. Not chosen: making it the behaviour of every single read, which moves existing output.
3. **A token can name the value Figma writes where its CSS value cannot be held.** Ruled and built, in the Figma specs: see *Values Figma cannot hold as written*.

## Ruled: the hand-over round (13 October 2026)

Eight issues from the second consumer, filed after the component model landed, ruled and built the same day. The current text is in the specs, [The hand-over round](./specs.md#the-hand-over-round-ruled-and-built-13-october-2026). What the ruling found and weighed:

- **The diagnosis.** The model hands work to the mixins polyfill, to `@toghen contexts` and to the cascade, and did not check the hand-over. Not a flaw in the model: each fix is local.
- **One pipeline.** `@csstools/postcss-mixins` 1.1.0 does all its work in `Once`, which PostCSS runs for every plugin before any visitor, so a mixin written in a visitor arrives too late. Rejected: documenting two passes as the way.
- **A mixin name written twice.** The polyfill drops both definitions of one name (it deletes a name it meets twice) and leaves the `@apply` as written. The CSS Mixins draft of 8 October 2026 says the later one in a layer wins, as for properties. Ruled an error anyway. Rejected: a warning under `onUnresolved`.
- **A read's fallback.** Rejected: the whole chain ending in the literal, longer at every read; a warning, which the plugin cannot give, since it cannot see which stylesheet declares what.
- **Placing a declaration between rest and parts.** `@contents`, from the Mixins draft, already in the polyfill. A recipe that re-pointed the custom property from a container was written into the specs and removed the same day, once the local property changed what a part re-points.
- **Named spellings.** `@custom-media` (stage 2) and `@custom-selector` (stage 1), written by a directive the author asks for, the mixins left on literal spellings.
- **A nested instance.** Confirmed in headless Chrome 155. A probe compared five shapes against eight cases: the current output; every group copying its own tokens (cuts the child channel); the outermost group copying all tokens, or only re-pointed ones (both bind the copy at the component, so a theme set between the component and its child no longer reaches the child); and the reset with `initial`, which passed all eight. Rejected: `@private`, because the polyfill renames a private property written in a nested rule only inside one mixin, so a part applied from its own mixin writes nothing, and the wrapper answer needs that.
- **Not built: `@property` shorthands** (a list of names, optional descriptors, an unquoted `syntax`; stage 2). They shorten hand-written CSS; generated output would only make consumers add a polyfill that writes the full form back.
- **Also found:** `@function` is polyfilled (`@csstools/postcss-custom-functions` 1.0.1) and native in Chromium 139; no need here yet. `if()` and `@when`/`@else` have no established polyfill.

## Ruled: where a re-pointed token is reset (13 October 2026, after the release)

Rebuilding the playground after 0.16.0 found no reset in any component: its namespace `tg` holds `tg.clear`, `clear` is a CSS property, so `tg` had a mixin and the rule "the highest group with a mixin" put every reset there. Ruled: a token is reset in its component, the group above the first part of a part token that re-points it, the outermost when several do; the Figma adapter's definition of a component. Rejected: marking `tg.clear` `css.write: false` in the playground, which fixes one system and leaves the flaw.

## Ruled: installable from the repository, and the library as a peer (17 October 2026)

A consumer linked the library and the plugin from a local checkout by absolute path, which breaks in a second worktree and on any hosted build. Publishing to npm was set aside for now; the packages install from the repository by git URL instead.

- **Each package builds itself.** Ruled: a `prepare` script runs the package's build, and `tsup` and `typescript` are the package's own dev dependencies, so a git install has a `dist/`. It replaces `prepublishOnly`, since `prepare` runs before a publish too. Found while trying it: pnpm 10 runs a git-hosted dependency's build only when the consumer allows it in `onlyBuiltDependencies`, and stops the install otherwise, naming the package. The guides say so.
- **The library is a peer of the plugin.** Ruled: `peerDependencies` `@toghen/lib` `^4.1.0`, and `workspace:*` as a dev dependency inside the repository. The reason is in the code: the plugin recognises the library's errors with `instanceof` (a token not found is skipped), and the consumer builds the system with its own copy, so a second copy's errors would go unrecognised and a missing token would stop the build. A git URL and a version range cannot be merged into one copy by pnpm, so a regular dependency would make two. Prior art: PostCSS plugins peer on `postcss`, ESLint plugins on `eslint`. Rejected: a real range as a regular dependency, which also needs an override in every consumer, since the range resolves against npm; re-exporting the library from the plugin, which makes the plugin the front door to the core.
- **pnpm only.** npm cannot install a package from a folder inside a repository. Stated in the guides, not worked around.
- **The repository is private.** A machine installing needs access: an SSH key, or credentials on a hosted build. Publishing to npm, or making the repository public, would lift it.

## Ruled: a group with parts and no rest (19 October 2026)

A consumer's components took their resting look from a recipe they compose and defined only their states. Such a group had no own tokens, so it got no mixin, and each state was applied by hand under its own selector. Two families had kept a token restating a semantic value only to give the parts a rest. Ruled: a group with no own tokens gets a mixin when it has parts. It writes `@contents`, then the parts in the vocabulary's order. A part token with no twin already sets its own property, so the recipe's value shows through until a part applies. A namespace with no parts, and a group with a key that is no property, still get none.

In the same round, two other issues turned out to be covered. A part that follows an ancestor's state is written with a spelling that holds `&` (`.card:where([data-variant='primary']) &`) on the group that follows, and the dead rule on the element came from spelling the axis for the element itself. The guide now shows the case. Rejected: a key naming the ancestor for an axis, which saves nothing, since each value is spelled once at the group either way.

## Ruled: the adapter asks the core (21 October 2026)

Commit `78a9cb1` moved several of the adapter's own answers to the core, and changed no doc of this package. The adapter now takes from the core the one-collection shorthand, the default mode, the tokens under a group, a part token's component and rest, the part a group is and the parts in precedence order, the references in a raw value and the link name. Deleted with it: the adapter's invented `${group}.x` child, its sort by the vocabulary's rank, its default-mode lookup, its prefix filter and its collection prepending. The cascade asks the core for the order modifiers win in, by name. The rulings are in the [lib's decisions](https://codeberg.org/Toghen/lib/src/branch/main/decisions.md).

This round finished the move:

- **A group's tokens come from `childrenOf()`.** The mixin of a group lists the tokens one level under it as the core gives them, not by filtering every path by prefix and depth. The order is the same, document order.
- **The groups that may declare a vocabulary come from `childrenOf()` too.** `@toghen spellings` walks the groups down from the root rather than slicing every token path. Same groups, same order.
- **One function finds the token that owns a member path.** Writing a value and following a reference in a chain asked the same question twice, in two spellings.
- **The default mode is asked directly.** A wrapper that only called `getDefaultMode()` was deleted.
- **Only the cascade uses the order modifiers win in.** The blocks and layers of `@toghen contexts` keep it, since a later block must win as the later modifier does. The `--when-` mixins and `@toghen spellings` only list, so they follow the order the document declares its modifiers, which is the core's contract for a list.
- **`bind: 'chain'` refuses a collection built by hand again.** Such a collection has no resolver, so it has no modifiers, and the refusal in the chain planner was never reached: the directive quietly wrote plain blocks. `@toghen contexts` now refuses before writing anything, with the same message, and the test deleted in `78a9cb1` is back.

## Ruled: rules with more parts come after rules with fewer (21 October 2026)

**Status:** ruled and built.

**The defect.** The core rules which token applies under a selection of part values: the one with more matching parts, then, on a tie, the one whose latest differing axis comes later in the vocabulary (see the [lib's decisions](https://codeberg.org/Toghen/lib/src/branch/main/decisions.md)). A component's mixin nested each part as a rule, and a part nested its own parts inside its rule. The CSS got "more parts win" only from the specificity nesting adds, and the tie from the order of the rules. An at-rule spelling adds no specificity, and neither does `:where()`. Reproduced with the vocabulary `variant: { primary: "[data-variant='primary']" }`, `state: { hover: ':hover' }`, `input: { fine: '@media (pointer: fine)' }` and the tokens `button.background`, `button.hover.background` and `button.primary.fine.background`. Under *primary, hover, fine*, `applies()` names `button.primary.fine.background`. The expanded CSS wrote `.b[data-variant='primary']` inside `@media (pointer: fine)` at the specificity of two classes, before `.b:hover`, also two classes, so hover won in the browser. The same with a `:where(.calm)` spelling.

**The ruling.** Write rules with more parts after rules with fewer, whatever their nesting, so the cascade gives the core's answer for at-rule and `:where()` spellings too.

**What changed in the output.** A group's mixin writes one rule for every part below it, at any depth, those with more parts after those with fewer. Between rules of as many parts, walking the axes from the last, at the first axis where two differ, the one with a value there comes later. Where both have a value of that axis, the value declared later comes later: the core is never asked that case, since a selection holds one value per axis, but a browser can match two at once, as `:hover` with `:active`. Each rule is the chain of spellings from the group down, each placed as before, and holds the part's own declarations in place of `@apply` of the part's mixin. A part's mixin keeps its name and holds its own declarations, then the rules of the parts below it, in the same order, so a part applied by hand under a wrapper still carries its own parts. In the running example only `button.selected.hover` moves: it was nested in the `selected` rule and is now a rule of its own, `&[aria-pressed='true'] { &:hover { … } }`, after every rule of one part. A test, `precedence.test.ts`, compares the cascade with `applies()` for every selection of the running example's `button` and `field`, and of a synthetic component with an at-rule axis and a `:where()` axis.

**The limit that remains.** Order decides only between rules of equal specificity. A rule still loses to a rival that outweighs it. A one-part `:hover` rule outweighs a one-part at-rule or `:where()` rule declared later in the vocabulary, and a spelling with an id, or an `:is()` with a heavier argument, outweighs a chain of lighter ones. The reference states it under *Part spellings*. Nothing is built for it.

**Considered and rejected.**

- *(b) A warning when a part token with two or more parts has an at-rule or `:where()` spelling.* The core's answer and the browser must agree. A warning leaves the stylesheet wrong and hands the author a fix the adapter can make.
- *(c) State the limit in the docs and pin it in a test.* The same reason: a note leaves the stylesheet wrong, and a test that pins a wrong answer keeps it.

## Ruled: start from token files, and theme by map (21 October 2026)

**Status:** ruled and documented.

The core's [loading chapter](https://codeberg.org/Toghen/lib/src/branch/main/decisions.md#ruled-the-loading-chapter-21-october-2026) lets `load()` read token files with no resolver document, and read a document under an overrides map. The adapter reads no files and is unchanged: it takes a built system, whatever `load()` was given.

What changed is where its docs start. *Set up the pipeline* in the guide builds the system from token files first, says they give the defaults only, and then names the resolver document as the form that brings modifiers and contexts. A new guide section, *Theme a system with a map*, builds the system twice, once with the example's `warm.overrides.json`, and runs the plugin once per system. The tutorial gains a last step that passes the map to `load()` and shows what moves. `origins` in the reference says that under a map the files named are the files read.

Two tests in `example.test.ts` hold the claims. The stylesheet built with the map differs from the plain one only in the values of `surface.accent`, of the three tokens that refer to it, and of the fallbacks that read them; every rule, mixin, selector and property is the same. And a list of token files gives the same `@toghen contexts` and `@toghen mixins` output as a one-set resolver document over the same files, though the collections are named differently.

## Ruled: the library's errors are recognised by class (21 October 2026)

**Status:** ruled and built.

`failure()` wrote the library's own sentence, `Cannot write the mixins of "…": …`, for any error whose constructor
was `Error`, which caught every other plain error too. The core now throws its parts errors as `InvalidTokenError`
and its spelling errors as `ResolverValidationError` (see the [lib's decisions](https://codeberg.org/Toghen/lib/src/branch/main/decisions.md#ruled-the-parts-and-spelling-errors-carry-a-class-21-october-2026)),
and `failure()` recognises those two classes with `instanceof`. Every message it writes is the same. A test in
`contexts.test.ts` holds the sentence for an `atRule` that does not start with `@`.

## Ruled: the adapter no longer normalizes a chain's values (21 October 2026)

**Status:** ruled and built.

The core now gives each step of a `$value` chain, and its base, in the shape it stores, for the token's own type in
the step's context (see the [lib's decisions](https://codeberg.org/Toghen/lib/src/branch/main/decisions.md#ruled-a-chains-values-come-in-their-stored-shape-21-october-2026)).
`chains()` no longer passes a step or the base through `normalizeTokenValue()`, and no longer imports it. It keeps the
type it reads for the token, which it needs to spell the value. The earlier ruling on raw step values, under *Open
questions*, is superseded in that respect: a step is no longer raw. Every golden file is the same. A test in
`chain.test.ts` holds a group-typed colour and dimension that a context writes as strings.

## Ruled: every part rule weighs the same (22 October 2026)

**Status:** ruled and built.

**The defect.** The last round wrote part rules in the order the core's `applies()` ranks them. But order decides only between rules of equal specificity, and each rule kept the weight of its spelling: `.b:hover` weighs two classes, while a rule inside `@media (pointer: fine)`, or with the spelling `:where(.calm)`, weighs one. So a one-part `:hover` rule still beat a one-part at-rule or `:where()` rule declared later in the vocabulary, where `applies()` picks the later one. The entry above stated this as the limit that remained.

**The ruling.** Every part rule gets one specificity, so only order decides, and the cascade equals `applies()` in every case.

**The mechanism.** Each part rule puts its spelling inside `:where()`, after `&`. An appended spelling `:hover` becomes `&:where(:hover)`. A spelling that places itself with `&` becomes `&:where(<spelling>)`: `:is(&:disabled, [aria-disabled='true'] &)` becomes `&:where(:is(&:disabled, [aria-disabled='true'] &))`, and `.card:where([data-variant='primary']) &` becomes `&:where(.card:where([data-variant='primary']) &)`. The inner `&` keeps its meaning, the enclosing selector. An at-rule spelling adds no selector and is unchanged. A chain of parts stays a chain of nested rules, each placed the same way, so `button.selected.hover` is `&:where([aria-pressed='true']) { &:where(:hover) { … } }`. Only `placed` in `mixins()` changed.

Every part rule then weighs exactly what `&` weighs, the rule that applies the mixin. That weight is needed, not only enough. The component's rule sets each re-pointed local property to `initial` and reads it; a part on the same element must beat those resets. Both sit in one mixin, the resets first, so at equal weight the part comes later and wins. A part's mixin applied by hand under a wrapper works the same way: its sub-part rules weigh what the wrapper's rule weighs, and come after its own declarations.

The matched elements are the same as before for every spelling whose subject is the element: `&:where(S)` matches what `S` matched (or `&S`, for an appended spelling), since each alternative in `S` already required the element to match `&`. No recipe in the guide and no test writes a spelling whose subject is another element, such as `& > .icon`; placed this way it would no longer reach that element. A spelling already says when a part applies to the element itself, and the guide styles a child with its own group, so the reference now says so rather than building a second form.

**Forms weighed.**

- *`&:where(<spelling>)` for every selector spelling, one nested rule per part (chosen).* One form for both kinds of selector spelling, the chain kept as nested rules, and a mixin that still reads as the vocabulary: each spelling appears whole, once.
- *One `:where()` holding the compound of a chain*, such as `&:where([aria-pressed='true']:hover)`. Shorter for two appended spellings, but it cannot hold an at-rule or a spelling with `&`, so the mixins would need two forms.
- *Zero specificity*, `:where(&:hover)`. It loses to the component's own resets on the same element.
- *Raising every rule to the heaviest spelling's weight*, by repeating a class or padding with `:not(#\#)`. It needs the adapter to compute specificity, and the selectors stop saying what they mean.
- *A cascade layer per number of parts.* A layer nested in a mixin is named for the whole stylesheet, and orders against the author's own layers.

**What changed in the output.** Only part selectors. The golden files `mixins.out.css`, `mixins-button-parts.out.css`, `mixins-field.out.css`, `field.out.css`, `tutorial.out.css`, `tutorial-button-hover.out.css`, `tutorial-button-all.out.css`, `typography-block.button-mixin.out.css`, `typography-font.button-mixin.out.css` and, under `tutorial/`, `hover/button.out.css`, `hover/mixins.out.css`, `hover/mixins-hover.out.css` and `warm/button.out.css` changed, each in its part rules alone. The spellings directive is unchanged: its custom selectors keep the literal spellings. An author's own rule that names a state, as `.button:hover` or `.toolbar .button:--state-hover`, now outweighs the part rule wherever it sits, where before it tied and order decided. In `toghen-ui` no hand-written rule in the component layer changes its outcome: the one that shares a property with a part on the same element, the row's rest shadow over its detail, already beat every part it meets, and still does. The plugin's own stylesheet is unlayered, and beats the layered parts as before. `precedence.test.ts` now compares the cascade with `applies()` for the case that failed, a one-part `:hover` against a one-part `:where()` and a one-part at-rule declared later, over every selection; the test cascade reads a part rule as `&:where(<spelling>)`.

**Also pinned.** Inside `@toghen contexts` or `@toghen mixins`, a token that interpolates a non-scalar into a string (`InvalidInterpolationError`, a kind of `InvalidTokenError`) is reported since the last round as `[@toghen/postcss] Cannot write the contexts of "<collection>": <the library's message>`, or `the mixins of "<top-level group>"`. The library's message names the token, as `token "ds.card.label"`. A test in `contexts.test.ts` holds the sentence for both directives.

**Considered and rejected.**

- *Document the limit.* A note leaves the stylesheet wrong, where the adapter can make it right.
- *A warning when a spelling outweighs a later rival.* The same: it hands the author a fix the adapter can make.

## Ruled: a colour outside sRGB is written in its own space (24 October 2026)

**Status:** ruled and built (ruling 4b of the [computed-values plan](https://codeberg.org/Toghen/lib/src/branch/main/.reference/plans/plan-2026-10-24-computed-values.md#rulings-24-october-2026)).

Lib now computes every value it can, so any `oklch()` string or `color-mix(in oklch, …)` can reach this adapter as a structured colour outside sRGB, where before it reached CSS as a string. Hex clamped it. A colour is now hex when it carries a `hex` or lies in sRGB (each channel within half a step of 0–255, so clamping changes no digit), and otherwise its own CSS function: `oklch(0.7 0.35 30)`, `color(display-p3 1 0 0)`, with ` / <alpha>` below 1. Only out-of-gamut output changed; no golden file did.

**What the build found.** Lib exports neither a gamut check nor its `spellCssColor`, and culori is lib's dependency, not this package's. The own-function spelling is written here from the DTCG space names, which are CSS's. The gamut check reads the unclamped channels through `normalizeColorToSRGB01`: 1% of the colour mixed into mid-grey in `srgb` stays inside the gamut, so the clamp does not touch it. If lib exports a gamut check, it replaces that. Also under `references: 'var'`, a doubled brace in the authored string, rewritten with `var()`, is now the literal brace (`literalText()`), in a `toghen()` value and in a chain's links; before, it was written doubled.

**Considered and rejected.** *Hex always* (a visible clamp for wide-gamut authors); *always the colour's own space* (every non-sRGB token's CSS changes, for no rendering gain inside sRGB).

## Moved: a repository of its own, numbered from 0.1.0 (25 October 2026)

**Status:** done.

**The change.** The package left the Toghen monorepo for its own repository, [`Toghen/postcss`](https://codeberg.org/Toghen/postcss) on Codeberg, in one first commit. Its history before the split is not carried over. Its version starts again at 0.1.0; the last version before the split was 0.21.0. Links that crossed into other packages now point at their repositories.

**Why.** Ruled by Egildo on 25 October 2026: one repository per package, and a [house](https://codeberg.org/Toghen/house) repository for what they share (the constitution, the speckit preset, the Biome config, the purity check). The plan is in house, `.reference/plans/workspace/plan-2026-10-25-tooling-codeberg.md`.

**With it.** Biome lints and formats the code, `pnpm check` runs every gate, and speckit with the house preset runs the rounds. The tests are type-checked, under `tsconfig.test.json`, and read the running example through `@toghen/lib`.

## Ruled: a two-context colour modifier written with `light-dark()` (30 October 2026)

**Status:** done, in 0.1.1.

**The need.** A theme spelled as a media query lets only the operating system choose the scheme; an app cannot offer its own switch. `light-dark(a, b)` follows the used `color-scheme`, which an app sets on any element. The browser behaviour was measured earlier (`measurements/RESULTS.md`, case 5); this round designs the form and builds it. The document's shape is lib's `getLightDark` (lib's decisions.md, same date).

**What is written.** For a `lightDark` modifier: no block, no sublayer and no missing-spelling error; the defaults hold `light-dark(<light context>, <dark context>)` for each token the modifier varies. Varied is measured as for blocks, then narrowed to the text written: under `references: 'var'` a shadow that only reads a themed colour is the same text on both sides, so it needs no pair. The layer order statement keeps the modifier's name. Under `descriptions: 'comment'` the modifier's description goes before the first pair.

**Ruled by Egildo, 30 October 2026.**
- *2a: only colours.* Any other varied type is an error. Rejected, 2b: warn and write the light value, which hides in the output that the theme does nothing for that token.
- *3a: no `--when-` mixin and no `:--` spelling.* A comment in their place says why. Rejected, 3b: a mixin that sets `color-scheme`, which changes what a `--when-` mixin means (a condition on the element) into an instruction.
- *4a: no `color-scheme` is written.* The app sets it, and without one the light side shows. Rejected, 4b: the plugin writes `color-scheme: light dark` on the root, which would override the document's default context.

**A ceiling.** One pair serves a token; a second modifier's block that varies the same token would replace it with a plain value and drop the scheme, so it is an error naming both modifiers and the token. A pair per block would lift it. `bind: 'chain'` is refused with such a modifier: it has no blocks to chain.

**What the build found.** The plan expected a shadow reading a themed colour to be unvaried under `references: 'var'`; the block comparison is on resolved values, so it was varied. The pair compares the text written instead, which gives the plan's result without a special case. The mixins comment is one per context, as the spellings' is.

## Fixed: what the review of 23 November 2026 found (23 November 2026)

**Status:** done, in 0.2.0. A build that passed under `'throw'` can now fail on three new reports, so this is a minor version.

**Where it comes from.** The review is house's `.reference/plans/workspace/review-2026-11-23.md`, with the round's plan beside it. A probe, or a page in Chrome, proved each defect.

**Fixed:**

- **A mixin with one member that has no CSS spelling.** It was dropped in silence. Now the member is reported, naming its shape, the rest of the mixin is written, and `'throw'` stops the build.
- **A `light-dark()` pair registered as `<color>`.** That froze the pair at `:root`. Now it gets no `@property`.
- **Layer names.** They are escaped, and a leading digit is escaped in hex (`\32 x`).
- **A token on one side only of a `light-dark()` modifier.** It was dropped. Now it is reported.
- **Failures reported twice, once without a position.** Each is reported once now.
- **`t(` inside strings and `url()`.** It was read. Now it is left alone.
- **`t()` in an at-rule's parameters.** It went unreported. Now it is reported.
- **Generated nodes, which carried no `source`.** They carry the directive's.
- **The refusal of a member,** which now names the member's type.
- **The monorepo's leftovers in the specs and in an error.**
- **Two example names** that looked taken from a real palette.

**What the build found:**

- **Two causes of a double report.**
  - PostCSS visits a declaration again once its value changes.
  - A directive's own output, the `toghen(path, mode)` left for a token it cannot write, was read again as input.
  - `@toghen contexts` also repeated a token's message for the defaults and for the default context's block, which share a mode.
  - The plugin now remembers what it wrote, and a directive says each message once.
- **At-rules are visited again too,** when a declaration inside them changes. The parameters report is therefore made once per at-rule.
- **Layer names.**
  - `ident()` alone does not make a layer name.
  - A modifier name with whitespace never reaches a layer: lib refuses the mode first.
  - A modifier named for a CSS-wide keyword (`initial`, `revert-layer`) is an invalid layer name even escaped. It is not refused yet.
- **Member types.** Lib gives a member no type of its own, and `typeOf` is private. So the refusal names a member by its token's type.
- **Measured in Chrome 158 on this output.**
  - An unregistered pair inside a `color-scheme: dark` subtree switches. A registered one stays on the root's choice.
  - `@layer \32 x` and `@layer a\.b` apply.
- **A mixin token left out leaves no greppable `toghen(`, only its warning,** as a failing group's mixins already do.

**Noticed, not fixed:**

- `sameIn` counts a failure as a difference, so an unwritable token is written as `toghen(…)` into every context block.
- One try covers all of a typography part token's twins.

## Ruled and built: Lightning CSS is an environment the output must survive (23 November 2026)

**Status:** done, in 0.2.0.

**Where it comes from.** The plan is house's `.reference/plans/workspace/plan-2026-11-23-lightningcss.md`. Egildo ruled its questions on 23 November 2026: "1a 2b 3a".

**What was ruled.**

- **The plugin stays on PostCSS.** Lightning CSS is treated as what already runs after it in consumers' builds: by default in Vite 8, and in Parcel, Turbopack and Tailwind's optimise step.
- **A second adapter waits.** It needs a consumer with a pipeline without PostCSS, a release of Lightning CSS that fixes its visitor regression (parcel-bundler/lightningcss #1065), answers on paths and mixins, and this round's fixes merged. A spike proved the path: a thin layer over the plugin, used as a core that writes text, gave identical output on the tutorial's stylesheet.
- **Replacing the adapter was rejected,** because nothing outside PostCSS can expand Toghen's mixins.

**What was built.**

- **A measurement,** in `measurements/c9`.
- **A parity test** against `lightningcss` 1.33.0, pinned exactly.
- **A guide section,** *When Lightning CSS runs after the plugin*.
- **A closed item in the specs.** Lightning CSS keeps the empty chain flags and drops comments.

**What the build found:**

- **The lowering, measured in Chromium 159 and WebKit 27.2, which agree.** At Vite 8.3.8's default targets, minified, Lightning CSS writes a `light-dark()` pair as `var(--lightningcss-light,#fff)var(--lightningcss-dark,#000)`. It declares the flags only beside a `color-scheme` in the same sheet.
  - With a `color-scheme`, the pair is decided at the root, so a subtree's own scheme is ignored.
  - Without one, the colour is lost entirely, and the `var()` fallback is not used.
  - `exclude: Features.LightDark` keeps the pair as written. That form is pinned as text and was not measured in a browser.
- **No golden output holds a `light-dark()` pair or an empty chain flag.** So the parity test adds two synthetic runs, or two of its checks would check nothing.
- **Over the 37 golden outputs, at all three settings,** the only warning is `Unknown at rule: @mixin`, and nothing throws.
- **Vite 8.3.8 depends on `lightningcss` ^1.33.0,** and spreads `css.lightningcss` into its minify call, so `exclude` reaches the minifier.
- **Paths break when Lightning CSS runs first.** `t(palette.orange.100)` prints as `t(palette.orange.1)`, and `t(elevation.raised.0.color)` as `t(elevation.raised0.color)`. The guide says to list the plugin first; a test pins the hazard.

**Noticed, not fixed.** `measurements/c8` still uses the monorepo's layout, so claim 8 cannot be rerun as documented.

## Fixed: a member read through a reference skipped the token it names (20 December 2026)

**Status:** done, in 0.2.1.

**What it was.** Under `references: 'var'`, with `button.font` written as `{type.label}`, `--button-font` read `var(--type-label)` but `--button-font-letter-spacing` read `var(--track-wide)`, the reference under it. A scope that set `--type-label-letter-spacing` did not reach the button, and the specs say only the first hop is written.

**Fixed:** a member that lives in the token a reference names is written as that token's member property when it has one, `var(--type-label-letter-spacing)`, in the declaration and in a read's fallback alike. Where the target has no property for the member, as for a shadow's colour, the search goes on in the target as before.

**What it changes of the ruling of 8 October 2026** (*`composites: 'shorthand'` declares a composite's own property…*). That entry left the member property of a referenced composite undone because `stroke.subtle` sits at a key that is not a CSS property and so has no member properties. That still holds: such a target is walked through, and `--card-border-width` still reads `var(--space-1)`. Only a target that has the property is now named.

## Fixed: what the review of December 2026 found in the plugin (23 December 2026)

**Status:** done, in 0.3.0. Four of the fixes report what used to pass in silence, so a build that passed under `'throw'` can now fail: an empty path or mode in a call, an empty path or more than one comma or `from` in `@toghen declare`, a parts vocabulary that is no object, and mixins or spellings that arrive late.

**Where it comes from.** A review of all the packages in December 2026. The questions it left open are in house's `.reference/plans/workspace/plan-2026-12-23-rulings.md`.

**Fixed:**

- **A member that is a reference, under `bind: 'chain'`.** A member property asked for its modifiers by its own path, which the plan of the chains did not know. So `--card-border-color: var(--t)` was missing from the block of a modifier that `t` depends on only through a reference. Now a member whose text is one `var()` in every context is written in the blocks of every modifier that changes the member's value.
- **A text style or a member that no chain can combine.** Under `references: 'var'` it was bound early without a word. Now a warning names the members and the modifiers. It is always a warning.
- **The same under `references: 'resolve'`,** where one modifier gives a member or a text style back as it is by default. Its block does not write the property, so the two-modifier warning did not see it. Now the same warning is given, also for a member that the default leaves out, such as a letter spacing.
- **A token that refers to one given back so,** under `references: 'resolve'`. It was wrong in the same silence. Now the warning that it refers to a token that moves is given.
- **A member of a part's text style with no twin at rest.** A letter spacing that only the part's style has was written nowhere. Under `typography: 'block'` a part's style with nothing at rest was refused whole. Now the part sets the property of each such member, unless the group has a token of its own for that property, such as `letterSpacing` beside `font`. Then the part re-points that token.
- **An at-rule spelling with a line break in it, or no space after its name.** A context spelled so lost its at-rule, so its values applied always. A part spelled so stopped the build with a bare PostCSS error. One pattern now splits a spelling in the four places that do it.
- **What follows the first comma of `@toghen declare`.** A second comma or a second `from` was thrown away. Now lib refuses it, as it does in a read.
- **A call with an empty path or an empty mode.** `t()` and `t(path,)` did not match the pattern of a call. Now they are reported, and an empty path is called empty.
- **`@toghen mixins` and `@toghen spellings` that arrive late.** One that an import plugin listed after Toghen brought in stayed in the output in silence. Now it is reported, and the message says to list that plugin first.
- **The letter case of those two at-rules.** `@Toghen mixins` is read, as the other directives are. The word after the name is still read in lower case only.
- **A directive with no word, no path, or a word in capitals.** `@toghen;`, `@toghen declare;` and `@toghen Mixins;` were called retired, and the advice was a mixin that does not exist. Now each is told what is missing, or to write the word in lower case. `@toghen declare , theme=dark;` wrote the whole collection, and is refused for its empty path. A retired word in capitals gets that word's advice.
- **`@toghen contexts;`, `@toghen mixins;` and `@toghen spellings;` in a system of several collections.** The message was that the collection `''` is not found. Now it asks for a collection's name.
- **A parts vocabulary that is not axes of values of strings,** such as `"hover": 5`. `@toghen spellings` stopped on a bare TypeError, or passed over a vocabulary that is no object. Now lib refuses it, as it does for `@toghen mixins`.
- **A plugin run again on a changed system.** The map of what the parts re-point was kept from the first stylesheet, so mixins and reads did not agree. It is worked out again at each `@toghen mixins`.
- **A family's name.** One name read by its index is quoted as it is in the list. A backslash and a line break are escaped.
- **A family list that refers to another list.** It keeps the reference in its place, once. An index counts in the resolved list, so a name of the other list is written as that name.
- **A retired selector reported twice** when its rule held a read.
- **The guide's git install,** which named folders of the old monorepo.

**What the build found:**

- **Writing every member in every block its token depends on is wrong.** It was the first proposal for the first fix. A block would then write a literal member with the other modifiers at their defaults, and undo on one element what another modifier says: a dark border width of 3px went back to 1px beside a compact density. Only a member with one text in every context can be written again safely. A test holds the literal case.
- **The modifiers are asked of the member, not of its token.** The first form of the fix asked the token. On a document of 1800 tokens whose output was already right, the stylesheet grew by 28 %, and members that were right got a warning. The plugin now reads the member's value with lib's `valueAt` under each combination of the modifiers its token depends on. The combinations multiply with those modifiers. Pairs of modifiers would do if a document ever makes this slow.
- **Checked in headless Chromium,** on four synthetic documents of 81 nestings each: 6 of 324 nestings were wrong before, none after. This was done on the first form of the fix and not repeated on the second. The page is not in `measurements/`.
- **Two links are not the test for the warning.** A member with one link is wrong too when another modifier varies what it refers to.
- **A composite is given whole, so a modifier that repeats a member at its default changes it too.** Take a blue border that is red under dark, and that compact gives as blue and 3px. Dark and compact together should be blue, and the stylesheet says red. No block can say it, so the warning does.
- **A declaration in a part beats every re-pointing of the same property.** So a letter spacing brought by a part's text style goes through the rest's own token where there is one. Otherwise `hover.letterSpacing` and `pressed.letterSpacing` were lost.
- **The map of re-pointed tokens is not reset in `Once`.** `Once` runs for every stylesheet, and the map is slow to build. A stylesheet without `@toghen mixins` therefore reads by the mixins written last.
- **A font family's name that was escaped by hand** in the token file is now written with its backslash. The plain name is the one to write.
- **The output of the example and of `@toghen/ui`'s stylesheet did not change,** in any setting compared.

**Noticed, not fixed:**

- **A part's text style that leaves out a member the rest has** keeps the rest's value. A rest with a letter spacing and a part's style without one still shows the spacing. Whether the part should reset it needs a ruling.
- **A context's text style that leaves out a member the default has** does the same, where the style is given whole by reference. With a letter spacing in `body`, and a compact context that sets `body` to `{plain}`, which has none, no block writes the member and the default's spacing stays. Nothing is said, under any setting. It is the same question.
- **A token whose reference changes while its value stays the same** is left out of the context's block under `references: 'var'` without a chain. With `line` as `{ink}`, and a dark context that sets `ink` to `#eeeeee` and `line` to the old `#111111`, the dark block holds only `--ink`, and `--line` follows it. It needs a ruling.
- **A reference inside a longer family name** (`{font.one} Display`) can give a family that is not valid CSS.
- **A token that a second modifier gives back as it is by default, without `bind`.** Dark makes `t` red, compact gives it again as it is by default, and only dark's block writes it. Where both apply it stays red, and nothing is said, under either setting of `references`. With `bind: 'chain'` it is right.

## Open questions

- *Moot since 13 October 2026.* **A single read in a state's scope, through a reference.** It now holds for a pin to a state too. A block in a
  state rule re-declares the reference closure; a single `toghen()` read in
  `.a:t(state=hover)` cannot, since it is one property's value, and writes the
  literal. One fix would add the closure's declarations to the read's own rule, at the cost of the element's descendants reading the state's values. Where the state's value is itself a reference to a token an ambient
  modifier changes, that literal pins the ambient default. Writing the state
  token's own step text (`var()` of its first hop) would fix it; not done until
  a system reads a state this way.
- *Moot since 13 October 2026.* **A pin that freezes a modifier the token depends on** (proposed 8 October
  2026, not ruled). A read under `@toghen mode` that names some modifiers pins
  the others at their defaults. A warning where the token depends (`dependsOn`)
  on a modifier the pin does not name would catch the case that matters and stay
  quiet otherwise.

Closed: **a block for a default context.** `@toghen contexts` now writes one for
every context with a spelling, and the parent context no longer has to be known.

- **A default context with no spelling.** It gets no block, and a subtree cannot
  return to it. Whether the plugin should require every context to be spelled
  once `contexts` is used, or the document should be able to say "this one is
  spelled by absence", is open. Today the document spells it or the author
  writes `declare … from …`.
- **Modifiers on different elements through a reference.** Complete blocks do not
  repair a fall-through across modifiers; `bind: 'chain'` does, built 6 October
  2026 (see *Chains*; the link names, which tokens are chained, block
  membership, the option shape, the conditional reference and raw step values
  were all ruled and are stated in the reference). Still open inside it:
  - *Which tokens a chain covers.* Lib could report the one-link-with-reference-base
    case so that the plugin does not recompute it.
  - *`$type` that varies across contexts.* The type is read from the resolved
    token; a type that changes between contexts is not handled.
- **Firefox and Safari.** The layer facts were measured in Chromium and WebKit
  as Playwright builds them. Firefox was not run, and Safari itself was not.
- *Moot since 13 October 2026.* **A pin pins every modifier.** *Narrowed 10 October 2026:* a pin naming only element states now keeps the ambient modifiers (see *Element states against selectors, layers and pins*); what follows holds for a pin naming an ambient modifier. A read under `@toghen mode` writes a literal,
  so the modifiers the scope does not name are pinned at their defaults. A pin
  that keeps the cascade for the other modifiers would need a `var()` read in a
  forced context, which CSS cannot say. The guide points to the context's own
  spelling on the element instead. The warning proposed above, for a pin that
  freezes a modifier the token depends on, is the one thing that could soften
  it. Revisit if a system pins often.
- *Moot since 13 October 2026.* **Several collections and `:toghen()`.** A modifier found in two collections is
  an error unless a base names the collection. If systems with a shared
  modifier name turn out to be common, the pseudo-class could take a collection
  (`:toghen(ds.theme=dark)`); not done until someone needs it.
- *Closed 30 October 2026, see "A two-context colour modifier written with `light-dark()`".* **A form per modifier.** `light-dark()` for a two-context colour modifier, as a
  field in the document beside `selector` and `atRule`, is kept for later; its
  evaluation at the consumer was measured, its document shape was not designed.
- **`var()` fallbacks inside the token layer.** `var(--surface-accent, #0066cc)`
  between token tiers would make a missing declaration fail soft, at the cost of
  hiding the mistake. Only the consumer side has a fallback now (see
  `tokenLayer`).
- **An undeclared target.** The plugin cannot know whether a `var()`'s target
  is declared in another stylesheet. When `declare` and `references: 'var'`
  run together it could warn about a target this run never declared. Not done;
  the demo's test checks it from outside instead.

## Ruled and built: what the review of December 2026 left to rule (24 December 2026)

**Status:** built, not released. The plan's rulings 9a, 10a, 11a, 12a, 13a, 35a and 37a, and what lib's 3c, 5a and 8a ask of this package.

**The rulings:**

- **9a. A text style is one whole value.** A member that a context's or a part's style leaves out has its CSS initial value, from `mdn-data`. It holds for `contexts`, `declare`, mixins and reads.
- **10a. No `var()` where CSS allows none.** A read in `@property` or `@font-face` writes the value. `@counter-style` and `@font-palette-values` have the same rule in CSS, and are covered too.
- **11a. A read of one member that no part moves is warned of.** `t(button.border.width)`, where a part gives the border whole. It is always a warning. `as value` says that the value at rest is wanted.
- **12a. Two `light-dark()` modifiers are paired from both light and both dark.** Before, the pair of the later one was written and the other's dark colour was lost.
- **13a. A token that a mixin leaves out leaves a comment in its place.**
- **35a. A token that points elsewhere and lands on the same value** is written, where what it pointed to changes. Only under `references: 'var'`.
- **37a. A token that one modifier changes and a second gives back is reported,** with the way out. It goes through `onUnresolved`.

**What lib's rulings change here:**

- **8a.** A context replaces a composite's `$value` whole, so no `$value` is ever impossible to factor. The message `Cannot chain "<token>" ($value)` is gone.
- **3c.** A group that extends another has the inherited tokens and parts in its mixin. `$root` has the name of its group, and is left out of the group's mixin instead of silencing it.
- **5a.** A context named `default` is read by its name. Only a test was needed.

**What breaks:**

- A style in a context or in a part that counted on keeping the letter spacing at rest loses it. State it in that style.
- A build under `onUnresolved: 'throw'` stops at a token that a second modifier gives back, and at the refusal in the next line.
- Under `references: 'var'`, a token that is no colour, points elsewhere under a `light-dark()` modifier and lands on the same value is refused, as any other token that such a modifier varies and that is no colour. It was silently wrong.
- A read in the four at-rules no longer holds a `var()`.
- More lines in some stylesheets: a comment in a mixin, a line for a token of ruling 35.

**What the build found:**

- **Two parts can apply at once.** Where hover brings a letter spacing and pressed has none, and the style at rest has none either, there is no local property to give back. The pressed part then sets `letter-spacing: normal`. Where the group has a `letterSpacing` token beside the style, it gives that token back.
- **`bind: 'chain'` is not the way out for every token of ruling 37.** A text style, a member and a `light-dark()` modifier are not chained, so the message gives each its own advice.
- **The modifier that gives a token back can be the earlier one,** where the later only changes what the token refers to. It is warned of too.
- **It is also said where neither shows it alone.** Compact refers `t` to `rule`, which has the default's value, and dark changes `rule`: only the two together differ.
- **Some members have no single initial value** in `mdn-data`, such as `textAlign`. They are not reset. The reference lists them.

**Measured:**

- The plugin before this work and after it, on the new lib: the stylesheet of `@toghen/ui` and lib's example documents, under every setting of `references`, `typography` and `bind`. 56 runs, no difference in the CSS or in the warnings. The built stylesheet of `@toghen/ui`, through the mixins polyfill, is the same byte for byte.
- 1500 documents made at random, with one or two modifiers, each combination compared with the value lib gives. The new warning of ruling 37 named no property that was right. With one modifier, no value was wrong. With two, the values that were wrong and not reported are of the two kinds under *Noticed, not fixed*, or refer to a token that is.

**Not measured:** no browser was opened. The time of a build was only looked at, on one machine, and was up to a quarter longer on `@toghen/ui`, with much noise.

**Closes,** from the entry of 23 December 2026: the first three lines and the last of *Noticed, not fixed* (a part's style that leaves out a member, a context's, a token whose reference changes, a token that a second modifier gives back).

**Noticed, not fixed:**

- **Two modifiers that both write one token as a value, under `references: 'var'` without `bind`.** The later block wins whole, also its default context's, and nothing is said. The warning for it is given under `'resolve'` only. The specs say that the combination comes out right under `'var'`, which holds for a token made of references alone.
- **A token that no modifier changes alone, and two together do.** No block writes it and nothing is said. An example is `e` that refers to `b` in one modifier, where `b` has the value `e` had, while the other modifier changes `b`.

## Found in review: false warnings of ruling 37, and two lines that hid a value (24 December 2026)

**Status:** built, not released.

**Fixed:**

- **The warning of ruling 37 was given where nothing was wrong,** and stopped the build under `'throw'`. Under `references: 'var'` it did not see that the text left standing follows to the right value, as where compact says again the reference a token has by default. With a `light-dark()` modifier among three, it judged one side alone, which no `color-scheme` gives. Now the text is read in the combination, and the `light-dark()` modifiers are taken together. The entry before this one says that the warning named no property that was right: it did.
- **A line written for ruling 9 or 35 could win over an earlier block.** Under `'var'`, a later block's `letter-spacing: normal`, or a token written again, replaced a value that was right before this round, in silence. The line is right for its own modifier, so it stays, and a new warning names it. It is always a warning.
- **A group's own `letterSpacing` beside a `font`.** Where the style has a letter spacing in another context only, the mixin wrote the property twice, so a part's letter spacing was lost, or the token beside the style was. The token beside the style is read now, as before this round.

**Measured in Chromium:** documents made at random, with up to three modifiers, on one element and on nested ones, before this round and after it. No warning of ruling 37 was left that named a right value. The stylesheet of `@toghen/ui` is the same byte for byte, with no warning.

**Older than this round, not fixed:** both lines under *Noticed, not fixed* in the entry before this one. Version 0.3.0 gives the same CSS for them, and says nothing either.

**Open:** a part's style that has a letter spacing in one context only, in a group with a `letterSpacing` beside its `font`. In the other contexts the part writes `normal`, where a part that never has one gives the group's token back.

## Built: two silences of `@toghen contexts`, answers 3 and 4 (24 December 2026)

**Status:** built, not released. Both were under *Noticed, not fixed* in the entry of the rulings, and the owner answered *a* to both: warn.

- **3a. Two modifiers that both write a token, under `references: 'var'` without `bind`.** The later block wins whole. It is warned of where the value left standing is not the one of the two contexts together. The later block can be the one of a default context. It is also said where the later one writes the token again only because what it refers to changes, as in the test document of the chains, where `high` takes the alert colour of `dark` away.
- **4a. A token that no modifier changes alone, and two change together.** No block writes it. It is warned of under either setting. `bind: 'chain'` puts it right under `references: 'var'`, and under `'resolve'` only where no value of the token refers to a token that a modifier changes.

Both are always warnings, also under `onUnresolved: 'throw'`. Each names a token and a pair of modifiers once. Where a composite has different faults in its own property and in its members, or the ruling 37 message beside one of these, each fault has its message, about different properties.

**Changed with them, in the messages of ruling 37:**

- **The advice under `'resolve'`** was `Use bind: 'chain'` for a token whose value refers to a token that one of its own modifiers changes. The chain is refused there. The message now names `references: 'var'` too.
- **The advice beside `light-dark()`.** One modifier written with it refuses the chain for all, so the message says to spell it otherwise, also where the pair named is of two others. A member and a text style keep their own advice there.
- **A `calc()`, `min()`, `max()`, `clamp()`, `round()` or `color-mix()`** equalled no value, so a text that computes to the right value was reported. The core computes it now.

**Measured,** on documents made at random with two or three modifiers of two or three contexts, some with `light-dark()`, each pair of contexts compared with the value the resolver gives: about 4000 documents in a small simulation of the cascade, and 119 with two modifiers in Chromium 153. No warning named a value that was right, and the chain it names gave the right value each time, under the setting it names. The stylesheet of `@toghen/ui` is the same byte for byte, with no warning.

**Not reported, known:**

- What takes three modifiers to show.
- Under `'var'`, a member of a token that is one reference to a composite, where the fault is in that composite: the composite is named.
- A token that a later `light-dark()` modifier writes again with the text it has by default, over an earlier block. One document of about 1100 that had such a modifier.
- With `bind: 'chain'` on, a member of a token that is one reference to a composite two modifiers change. Its line can be wrong and nothing is said. It is older than this change.

## Found in review: the two silences (24 December 2026)

Found on documents made at random with every type the plugin writes, each text compared in Chromium 153, and fixed:

- **A `calc()` under `'resolve'`.** The core leaves the `calc()` of a number or a duration as text. That text was asked about as if it followed its references, so a stale one was not reported, ruling 37's error included.
- **A `calc()` of a number that computes to the right value** was reported as wrong, `calc(0.5 * 2)` against `1`. The two are now compared as numbers.
- **A colour in a string**, `{width} solid {color}`, was reported although nothing was wrong: the core writes the colour as `color(srgb …)` inside a string.
- **Two blocks with one text.** Under `'var'` such a text was taken as right for the two together. It is not where a default context has a value of its own that hides the other modifier's. It is now reported as under `'resolve'`.
- **Time.** Each question about a `calc()` built the whole system again: 3.3 seconds for 400 such tokens and three modifiers. It is built once for each pair of contexts now, and takes 1.4.

**Left:** a string or a duration whose text has a `calc()` or a `color-mix()` that computes to the right value is still reported, since the core computes neither. And with `bind: 'chain'` under `'resolve'`, a `fontFamily` list that refers to a list of several names writes those as one quoted name. That is older than this change.

## Fixed: a font family that refers to another, in a chain (25 December 2026)

**Status:** built, not released. The fault is in 0.4.0, and is the last line of the entry before this one.

With `bind: 'chain'` under `references: 'resolve'`, the token `["{f}", "serif"]`, where `f` is `["Foo Bar", "Inter"]`, was written `"\"Foo Bar\", Inter", serif`: one quoted name of a font that does not exist, with no warning. It is now `"Foo Bar", Inter, serif`, as without the option.

- **The cause:** the chain put the CSS of `f` in the place of the reference, and that text was then quoted again as one name. It now puts the names of `f` there, and the list is quoted once.
- **The same fault with one name:** a reference to a single name that needs quotes was quoted twice, and a double quote or a backslash in a name was escaped twice. Both are right now, in the base and in the links.
- **Not affected:** `references: 'var'`, which writes `var(--f), serif`, and a text style or its members, which are never chained.

**Measured,** on 450 documents made at random, each under both settings of `references`, with and without the chain, and with both forms of `typography`, against the commit before. Only the chain properties of font families under `'resolve'` changed. In each combination of contexts they give the value of the output without the chain, but for the case below.

**Noticed, not fixed:** a list that refers to a family written as one string with a reference in it, `"{x}", serif`. Without the chain it is written as one quoted name, because lib does not split that string before it puts it in the list. The chain writes the names apart, which is right.

**Not reported, known, one more (25 December 2026).** A token with no value in a context of the modifier that writes it, where the other modifier gives it one: the text at `:root` stays there, and no warning says so, as in 0.4.0. `check()` lists the token as incomplete, and `bind: 'chain'` writes the right value under `references: 'var'`.

## Released: 0.4.1 (25 December 2026)

The entries above marked *not released* since the last release are in this version.

## Ruled and built: the questions of 25 December 2026 (25 December 2026)

**Status:** built, not released. The answers 4a, 5a, 6a, 11a, 16a and 17a, for this package.

**The rulings:**

- **4a. A token with no value in one context, where a second modifier gives it one.** No block of the first writes it there, so another value stays. It is a warning, also under `onUnresolved: 'throw'`, and under both settings of `references`. It names the context, the two modifiers and the way out. This closes *Not reported, known, one more* in the entry on the font family in a chain. Where the default context has no spelling, the message was that the token changes under neither alone. It is the new one now, which says what is wrong.
- **5a. A group that gets no mixin because of a key that is no CSS property** is warned of where an `@apply` in the same stylesheet names the group. The message names the group and each such key. It is always a warning.
- **6a. With `bind: 'chain'`, a member of a token that is one reference to a whole composite** gets the `Cannot chain` warning, where the composite has no property for the member and two modifiers change it. This closes the last line of *Not reported, known* in the entry on the two silences.
- **11a. Plain words for *fall-through* and *home modifier*** in the specs. *Chain*, *link* and *hole* stay, and lib's glossary defines them.
- **16a. The default of the mixins polyfill stays the recommendation.** No document of this package shows `preserve: true` as the setup. The guide says what it does.
- **17a. Two shapes of a font family, and a needless warning.** A name beside a reference in one string is quoted, `var(--font-brand), "3D Font"`. A list that refers to such a string has each of its names on its own. And under `references: 'resolve'` with `bind: 'chain'`, nothing is said of a token that refers to another where one modifier alone is behind both.

**Why the `@apply` decides in 5a.** The other rule considered was a group with some keys that are properties and one that is not. The tokens of `@toghen/ui` have such a group that is no component: a scale of spaces with the keys `0` to `6` and one `inset`. An `@apply` says that the author wants the mixin, and there is no guess in it. The limit: an `@apply` in a stylesheet that is processed on its own, without the `@toghen mixins`, is not seen. The polyfill cannot expand that one either.

**What changes in the CSS:** only font families of the two shapes. An index in such a list counts the names as they are written.

**Measured:**

- The stylesheet of lib's five example documents and of the tokens of `@toghen/ui`, before and after, under every setting of `references`, `typography`, `composites` and `bind`: 96 runs, no difference in the CSS or in the warnings.
- Documents made at random with one or two modifiers of two or three contexts, in a small simulation of the cascade. For each combination of contexts, the value the stylesheet gives was compared with the value the resolver gives; with the chain, also with the two modifiers on nested elements.
  - *4a:* with colours and dimensions alone, version 0.4.1 left 24 wrong values unsaid under `'var'` and 21 under `'resolve'`, in about 2000 documents. Now none was found in 735 documents of the same series.
  - *4a, false alarms:* one, in that series. There the token's text is wrong and what it refers to is wrong too, which has a warning of its own, and the two faults give the right value together.
  - *6a:* with many borders, 7 wrong members unsaid in 665 documents before, none in 660 after.
  - *17a, the warning:* 372 documents with one modifier. No wrong value, and no warning of this kind.

**Not measured:** no browser was opened. `light-dark()` with a token that has no value on one side was tried on one document, not at random.

**Noticed, not fixed:**

- **A member of a text style that no context gives alone, and two together do.** Nothing declares it, so there is no value at `:root` to be wrong, and no warning. An example is a letter spacing.
- **Without the chain, under `'var'`, a member of a token that one modifier points at a composite and a second changes there,** where the composite has no property for the member. It can be wrong and nothing is said. It is what 6a is with the chain.
- **With the chain, under `'resolve'`, a text style that has no value by default** and refers to a family that a second modifier changes. It can be wrong and nothing is said.
- **A false alarm of ruling 37.** A font family with a name in quotes that has no value by default is said to be given back, though its value is right. The message goes through `onUnresolved`, so it stops a build under `'throw'`.
- **A reference inside one name of a family,** `"{font.brand} Pro"`, under `'var'`: `var(--font-brand) Pro` is no CSS where the brand's name needs quotes.

## The review of the questions of 25 December 2026 (25 December 2026)

**Status:** built, not released.

**Two faults found in the entry above, and repaired:**

- **5a.** The warning was also given where the stylesheet has a mixin of that name written by hand, such as `@mixin --space(--n)` beside a scale `space`. The `@apply` asks for that one, and it works. Now nothing is said there.
- **17a.** An entry of a list that is itself a string with a reference in it kept the old fault. `["{font.brand}, 3D Font", "serif"]` was written `var(--font-brand), 3D Font, serif` under `'var'`, which CSS does not accept, and `"Brand Sans, 3D Font", serif` under `'resolve'`. Now it is three names under both, with the chain too, and an index counts them. An entry that holds a comma and refers to nothing is still one name.

**Measured:** families made at random (strings, lists, references, text styles), written under both settings of `references` and `typography`, with and without the chain, and read by index. The names expected were worked out from the document without the plugin. 1826 documents, no difference.

**The two noticed faults of a token with no value by default have one cause.** They are the text style that can be wrong with nothing said, and the false alarm on a font family. The first happens without the chain too, under `'resolve'` with `typography: 'font'`. The comparison with the resolver asks for the token's type in the default context only, where it has none, so the value is spelled without its type. Asking in every context cured both in a trial. It is not in this change.

**Noticed, not fixed:** with a modifier written with `light-dark()`, under `'var'`, a token can be wrong and nothing is said. The two sides have one text there, so the token has no pair, and a block of the second modifier wins with another. It was so before this round, and all the tokens in the cases looked at had a value in every context.

## Released: 0.4.2 (25 December 2026)

The entries of 25 December 2026 above that no earlier release holds are in this version.

## Built: a token with no value by default, answer 2a (25 December 2026)

**Status:** built, not released. Answer 2 of the nine questions was *a*: repair. It closes *The two noticed faults of a token with no value by default have one cause* in the review above, and the two lines it names.

- **The cause:** the comparison with the resolver asked for the type of a token in the default context only. A token with no value there had no type, so its value was spelled without one. It asks in every context now, the default first.
- **The false alarm:** a font family whose name needs quotes, which one context alone gives, was said to be given back as by default. That stopped a build under `onUnresolved: 'throw'`. Now nothing is said where the value is right.
- **The silence:** under `references: 'resolve'` with `typography: 'font'`, a text style that one context alone gives, and that refers to a family a second modifier changes, was wrong with nothing said. It now gets the message of ruling 37, which does stop a build under `'throw'`, as for any other token.

**Measured,** on font families and text styles made at random, many with no value by default, with two modifiers, in a small simulation of the cascade. For each combination of contexts, the value shown was compared with the one of the same document with those contexts as its defaults. 1504 stylesheets could be judged in every combination. Version 0.4.2 left 51 wrong values unsaid, and now none is. It gave 42 false alarms, and now 6, all under `'var'` and all given before too. The CSS of all 5860 stylesheets written is the same byte for byte.

**Not covered:** the 6 that are left. Each is about a token that has a value by default. In the one looked into, its text reads a token that has no value in one context. A token with a different type in two contexts is asked about with the first type found.

## Built: a member that one modifier takes from a composite and a second changes there, answer 3a (25 December 2026)

**Status:** built, not released. Answer 3 of the nine questions was *a*: warn. It is what 6a is without the chain, and closes that line of *Noticed, not fixed* in the entry of the rulings.

Dark points `card.border` at `line.thick`, and compact changes the colour of `line.thick`. That composite has no property for its colour, since `thick` is no border property. So dark's block holds the colour itself, and with compact it is the wrong one. Under `references: 'var'` without `bind`, this is now a warning, also under `onUnresolved: 'throw'`. It names the property, the two modifiers and the way out.

- **Two holes, one message.** Compact was not asked about, since it does not give `card.border`. And where dark comes later and both blocks write the member, dark was taken as right for what it gives. A context that takes the composite from the base counts as pointing at it.
- **The way out is not the neighbours'.** Theirs, a token for the member, does not help while the token still refers to the whole composite. The composite is written out member by member, with a token for each value that changes. The block then holds a `var()`, which follows.
- **Changed with it:** a `calc()` in such a member was compared as if it followed the composite. It is now compared as the composite's own text. So some of the older messages come where they were missing, and some false ones are gone.

**Measured,** as in the entry above, on borders made at random that refer to one another, with two modifiers: 1720 stylesheets, half of them under `'var'`.

- **Unsaid:** no member of a token that a modifier points at a composite, where the two modifiers together make it wrong. Version 0.4.2 left some unsaid in the same series.
- **The way out:** followed as the message says for 116 members, it gave the right value in every combination each time. The script could not rewrite the document for 7 more messages.
- **False alarms:** 6 new ones. In each the member's text is wrong, and so is the value of what it refers to, and the two faults give the right value together. It is the known kind of the entry on 4a.
- **The CSS** is the same byte for byte. So are the CSS and the warnings of lib's five example documents and of the tokens of `@toghen/ui`, in 96 runs under every setting of `references`, `typography`, `composites` and `bind`.

**Not measured:** no browser was opened. Transitions, three modifiers and `light-dark()` were not made at random.

**Noticed, not fixed:**

- **The same fault where no modifier points the token.** `card.border` is `{line.thin}` in every context, and two modifiers change `line.thin`. The composite is named where it is wrong itself. Where its own block comes last and is right, the member can still be wrong, and nothing is said.
- **A wrong member under one modifier alone,** in the CSS. `card.border` is `{line.thin}`, whose width is `{w}`, 2px. Dark makes `w` 1px and the width of `line.thin` `calc({w} * 2)`, 2px again. The value of the member does not change, so dark's block leaves it out, and the `var(--w)` at `:root` gives 1px. Version 0.4.2 does the same, and nothing is said.

## Checked: answers 2a and 3a, and one silence more (25 December 2026)

**Status:** built, not released. A second reading of the two entries above.

- **The hole:** dark points `card.frame` at `line.thick`, and `x.border` is `{card.frame}`. `frame` is no border property, so `x.border` holds the colour of `line.thick` itself. With compact it was wrong and nothing was said, since only a token that the modifier itself gives was looked at. The block of `card.frame` is right, so no message named the composite either.
- **Now** any token on the way to the composite counts. The message and the way out are the same.

**Measured** with a second script, on borders and transitions made at random, with two modifiers: 2400 stylesheets, half of them under `'var'`.

- **The CSS** is the same byte for byte as version 0.4.2. So are 6000 builds of font families and text styles, of which 3836 write nothing, since a reference has no target in some context. Where all the combinations could be judged, no family or text style was wrong with nothing said, apart from one that refers to a token named itself.
- **Unsaid:** no member whose value is held by the block of a modifier that points a token on its way at a composite, where the two modifiers together make it wrong.
- **The way out:** right in every combination for the 226 members named, with every composite written out, also one that is itself one reference.
- **False alarms:** 3 new ones on borders, none on transitions, font families or text styles. In each the member's text is wrong and the shown value is right by chance, as in the entry above.

**Not measured:** no browser was opened. Three modifiers were tried on one document only.

**Noticed, not fixed:** the pointing modifier can leave the member at the value it has by default, and the second change the composite the token had before. `x.border` is `{card.frame}`, dark points `card.frame` from `line.thin` to `line.thick`, of the same width, and compact changes the width of `line.thin`. Dark's block leaves the width of `x.border` out, compact's stays where both apply, and nothing is said. For `card.border` itself, *gives it back as by default* is said.

## Ruled and built: a recipe for builds without PostCSS (25 December 2026)

**Status:** built, not released.

**Where it comes from.** The plan is house's `.reference/plans/workspace/plan-2026-12-25-lightningcss-plugin.md`. Its first question was what to build for a build that has no PostCSS step. Egildo ruled on 25 December 2026: "only the recipe for now".

- **Built:** a guide section, *When the build has no PostCSS*, and a test that runs its script. Toghen and the mixins polyfill run on the text of each file, with PostCSS as a library, and Lightning CSS runs after. `src/` does not change.
- **The wait of 23 November stands** for a plugin, an entry point or a package. No consumer without PostCSS is on record.
- **Rejected for now:** a second entry, `@toghen/postcss/lightningcss`, which the plan recommended. A visitor also waits: it receives the same number for `gray.5`, `gray.50` and `gray.500`.

**What the plan corrects in the findings of 23 November:**

- **The regression of the visitors, #1065,** is fixed in Lightning CSS's repository since 24 November 2026, and in no release. 1.33.0 is the latest and still has it.
- **"Nothing outside PostCSS can expand Toghen's mixins"** holds for the tools as they are, and is too strong as a reason. A visitor written for the plan expanded them on the tutorial's stylesheet, the same but for the order of declarations inside a rule. An `@apply` with a block was not solved. And the polyfill needs PostCSS as a library, not as a step of the build.
- **Parcel's and Rspack's configurations take no visitor.** The plan of 23 November said they do. The entry of that day here does not repeat it.

**What the build found,** which the plan does not have:

- **Bun 1.4.5 and Rspack rewrite `light-dark()` by default,** as Lightning CSS does at old targets. In Rspack the production minimizer does it, so `exclude` goes there. `builtin:lightningcss-loader` does it too when it has old targets, and the recipe does not need that loader: the output is the same without it. Bun 1.4.5 keeps the pair only under `target: 'bun'` or `'node'`. Bun 1.5.0 keeps it under every target, so the recipe sets none and the guide names the older version.
- **The hole in Vite is there under both settings of `css.transformer`,** for a Vite plugin that calls the recipe. The plan named it for `'lightningcss'` only. The two plugins listed under `css.postcss` have no hole.
- **Rspack needs `"type": "module"` in `package.json`.** It loads the loader with `require()`, which refuses the top-level `await` of `tokens/system.js`. A reader who had not read the plan found it, following the section from an empty folder. The guide now says it.

**Measured** with Lightning CSS 1.33.0, Bun 1.4.5 and 1.5.0, Rspack 2.3.7 and Vite 8.4.6, with the code of the guide and the released 0.4.2, on a small stylesheet with one import.

**Not measured:** no browser was opened. Parcel and Turbopack were not run. The test runs the script only, not the code for Bun, Rspack and Vite.

## Built: a member wrong under one modifier alone, and two silences beside answer 3a (26 December 2026)

**Status:** built, not released. Answers 5 and 4 of the six questions that followed the nine, both *a*. It closes the two lines of *Noticed, not fixed* in the entry of answer 3a, and the one in *Checked: answers 2a and 3a*.

**The rulings:**

- **5a.** A context's block writes a member whose reference has moved, though its value is the same, as 35a does for a whole token. Where no line is right beside another modifier, a warning.
- **4a.** Two silent cases beside 3a are warned of, and never more than warned of.

**5a, under `references: 'var'`:**

- **The cause:** 35a asks whether what a token refers to has another value, one reference away. A member taken from a composite with no property for it is written from further on. `card.border` is `{line.thin}`, whose width is `{w}`, 2px. Dark makes `w` 1px and that width `calc({w} * 2)`. The width of `line.thin` is the same, and the `var(--w)` at `:root` is not.
- **Now** the text of the defaults is read with the values of the context, and the member is written where it gives another value than its own. It is written in that context's block only, also with `bind: 'chain'`, and by `@toghen declare`.
- **Not written where it would undo another modifier.** Compact points `card.border` at `line.thick`, 5px, and its block comes before dark's. With both, compact's 5px is right, and dark's line would give 2px. The CSS stays as it was there, wrong under dark alone, and a warning says so. This is the cautious choice: 35a writes its line in such a case, and warns that the later one wins. It is a question for the maintainer.
- **No pair for `light-dark()`,** which takes no member. The member is warned of. It shows only where the directive names a part of the collection, since a border that such a modifier varies refuses the modifier already.

**4a, under `references: 'var'` without `bind`:** one message for both cases. In the first, `x.border` is `{card.frame}`, dark points `card.frame` from `line.thin` to `line.thick`, of the same width, and compact changes the width of `line.thin`. In the second, `card.border` is `{line.thin}` in every context, and two modifiers change `line.thin`. It is not given for a property that another message names.

**What the build found:**

- **The way out of 3a does not hold here.** With a token for each value, dark gives the token back as by default, and the same fault moves to that token. With `bind: 'chain'` as well it is right. The token itself has to be written out too, and not only the composites behind it: a modifier can point it elsewhere.
- **A modifier can now have a line in one context and none in another.** The comparisons for two modifiers asked by modifier, and ask by context now.
- **With the chain,** a later block of a default context can take the new line away, and `Cannot chain` does not name the member. The warning of 5a does.

**Measured** in a simulated cascade, on borders and transitions made at random that refer to one another, with two modifiers of two or three contexts. Each value shown was compared with the one of the same document with those contexts as its defaults. 1600 stylesheets under `'var'` without the chain:

| | Before | After |
|---|---|---|
| Wrong values, one modifier away from its default | 1138 | 1064 |
| Wrong values, two away | 2591 | 2519 |
| Properties wrong by their own text and not named, one away | 36 | 0 |
| The same, two away | 85 | 0 |

- **The CSS** changed in 61 stylesheets, and grew by 0.14 % over all. 146 values went from wrong to right on one element, and none from right to wrong. The wrong values that are left are named, or follow a token that is wrong itself.
- **New false alarms:** none in these. An earlier series of 300 had one, on a member whose text is wrong and whose shown value is right by chance.
- **The way out:** right in every combination for the 76 members named.
- **Nested elements,** in the stylesheets that changed: 258 values from wrong to right, none from right to wrong. Earlier series had a few from right to wrong. In those looked at, the value was right by chance before: it was inherited, or follows a token that has a warning.
- **With `bind: 'chain'`,** 300 stylesheets: 6 changed, 10 values from wrong to right, none back, nothing wrong by its own text and unsaid. **Under `'resolve'`,** 150 stylesheets: no difference in the CSS or in the warnings.
- **Three modifiers,** 150 stylesheets: no value from right to wrong. 3 members were wrong and unsaid, which take three modifiers to show.
- **lib's five example documents and the tokens of `@toghen/ui`,** 96 runs under every setting of `references`, `typography`, `composites` and `bind`: the CSS is the same byte for byte, and so are the warnings.

**Not measured:** no browser was opened. `light-dark()` and `@toghen declare` were tried in tests only, not at random.

**Noticed, not fixed:** the older messages about two modifiers advise "give the member a token of its own" for a member taken from a composite too. That advice does not help while the token still refers to the whole composite, as the entry of answer 3a says. Only the members this change writes get the other advice.

## Checked: a member wrong under one modifier alone, and two silences beside answer 3a (26 December 2026)

**Status:** built, not released. A second reading of the entry above.

**Repaired:**

- **A right value was taken away beside `light-dark()`.** The pairs of contexts were not asked about where the other modifier is written with `light-dark()`. Compact changes `c` and gives `line.thin` the colour `{e}`. Dark, written with `light-dark()`, comes later and gives `line.thin` the colour `{c}` again. The `var(--c)` at `:root` was right for `card.border` with both, and compact's new line held `var(--e)`. The line is now left out there, with the warning. Such a modifier has no line for a member, also where it changes the member's value through a pair.
- **A build that passed under `onUnresolved: 'throw'` could stop.** Dark's block holds the new line, and compact gives `card.border` a width of its own, the one by default. Before, the message was that neither changes it alone, a warning. With the line it became *gives it back as by default*, which goes through `onUnresolved`. For a member that a block writes only for this reason, that message is now always a warning.
- **A way out that could not be taken.** Beside a modifier written with `light-dark()` the new messages advised `bind: 'chain'`, which is refused there, or left it out where it is needed. They now say to spell the modifiers with a selector or an at-rule first. Where `light-dark()` itself takes no member, writing the tokens out is enough, and a test checks it.

**Measured** with a second script, which asks lib's resolver for the right value and has a cascade of its own. Borders and transitions at random, two modifiers, 1200 stylesheets under `'var'` without the chain:

| | Before | After |
|---|---|---|
| Wrong values, one modifier away from its default | 1029 | 946 |
| Wrong values, two away | 2639 | 2574 |
| Members wrong by their own text and not named, one away | 41 | 0 |
| The same, two away | 64 | 0 |

- **On one element:** the CSS changed in 61 stylesheets. 148 values went from wrong to right, and none from right to wrong.
- **On an element inside another,** the entry above says none went from right to wrong. It set both modifiers on the inner element. With only one of them set there, 178 values went from wrong to right, and 18 from right to wrong, 15 of them with no message. Compact, the later modifier, is on the outer element and points `card.border` at a border of 5px. Dark is on the inner one, and its new line replaces the inherited 5px. Any token that both modifiers change does the same in the plain form, and the chain does not take members. It is a question for the maintainer.
- **The way out:** right in every combination for the 88 members named, and for 53 more beside `light-dark()`.
- **False alarms:** 2 new ones. In one the shown value is right by chance. In the other the value is a `max()`, which the core leaves as text, so it is not found equal to a plain length.
- **Under `'throw'`,** 5 stylesheets that stopped now pass with a warning, and none the other way. The modifier that gave the value back now has a line, so the message is the one of the later block.
- **With `light-dark()`** for one of the two modifiers, 800 stylesheets: 95 values from wrong to right on one element, none back.
- **With `bind: 'chain'`,** 200 stylesheets: 47 values from wrong to right, none back. **Three modifiers,** 120 stylesheets: 14 and none. **Under `'resolve'`,** 80 stylesheets: the same byte for byte.
- **lib's five example documents and the tokens of `@toghen/ui`,** 96 runs: the CSS and the warnings are the same.

**Not measured:** no browser was opened. `@toghen declare` has tests only.

**Noticed, not fixed:** beside a modifier written with `light-dark()`, a value can still be wrong with nothing said. Compact gives `line.thick` a literal colour, and a later dark gives it `{c}` again and changes `c`. Compact's literal stays where both apply. It is so for the token and for the members taken from it, and was so before.

## Released: 0.4.3 (26 December 2026)

The entries of 25 and 26 December 2026 above that no earlier release holds are in this version.
