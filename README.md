# @toghen/postcss

The PostCSS plugin of [Toghen](https://codeberg.org/Toghen/house), a design-tokens toolkit. At build time it turns a stylesheet's token reads into custom properties with the value as fallback, and writes a design system's tokens as layers, custom properties and mixins.

A component is a group of tokens. A part is a state or a variant of it that changes some of them. A modifier, such as theme, is chosen for a whole page or area, and its choices are contexts, such as light and dark. The [component model](https://codeberg.org/Toghen/lib/src/branch/main/model.md) explains the words.

It reads five things in a stylesheet:

| Directive | What it writes |
|---|---|
| `t()` (the long form, `toghen()`, is the same) | A token's value in a rule, as a `var()` with the value as fallback |
| `@toghen contexts` | The custom properties of every context, one block per context, in a layer |
| `@toghen mixins` | Mixins for `@apply`: one per component, with its parts, one per part, one per text style and one per context |
| `@toghen spellings` | A name for each spelling of a part or a context, for your own rules |
| `@toghen declare` | The custom properties of one group, one token or a whole collection, in a rule of yours |

Three of them in one stylesheet:

```css
@layer tokens {
    @toghen contexts;
}

@toghen mixins;

.button {
    display: inline-flex;
    gap: t(space.sm);
    @apply --button;
}
```

After the mixins polyfill, which expands `@apply`, the `.button` rule starts:

```css
.button {
    display: inline-flex;
    gap: var(--space-sm, 8px);
    --_button-background-color: initial;
    --_button-color: initial;
    background-color: var(--_button-background-color, var(--button-background-color, #ffffff));
    color: var(--_button-color, var(--button-color, #1a1a1a));
```

Its parts follow as nested rules, the hover among them:

```css
    &:where(:hover) {
        --_button-background-color: var(--button-hover-background-color, #e0ebfc)
    }
```

## Install

```sh
pnpm add -D @toghen/postcss @toghen/lib @csstools/postcss-mixins postcss
```

It needs Node 24 or later, and is ESM only.

`@toghen/lib` is a peer: the plugin uses your copy. To use a commit not yet released, install both from their repositories by git URL with pnpm; see [installing from the repository](https://codeberg.org/Toghen/lib/src/branch/main/guide.md#from-the-repository).

`@csstools/postcss-mixins` is your dependency, not the plugin's: the plugin does not depend on it, and you run it after the plugin.

## Use

```js
// postcss.config.js
import toghenPlugin from '@toghen/postcss';
import postcssMixins from '@csstools/postcss-mixins';
import { system } from './tokens/system.js';

export default {
  plugins: [toghenPlugin({ system }), postcssMixins()]
};
```

The plugin reads a design system from `@toghen/lib`. The [tutorial](https://codeberg.org/Toghen/postcss/src/branch/main/tutorial.md) shows how to build one from a resolver document.

## Documentation

- **[tutorial.md](https://codeberg.org/Toghen/postcss/src/branch/main/tutorial.md)**: build a button with modifiers and parts, one step at a time
- **[guide.md](https://codeberg.org/Toghen/postcss/src/branch/main/guide.md)**: setup, the directives as tasks, build integration
- **[reference.md](https://codeberg.org/Toghen/postcss/src/branch/main/reference.md)**: options, directive syntax, messages
- **[model.md](https://codeberg.org/Toghen/lib/src/branch/main/model.md)**: modifiers, components, parts and the glossary
- **[specs.md](https://codeberg.org/Toghen/postcss/src/branch/main/specs.md)**: how the plugin works and why, for a change to it; the rules are in the [constitution](https://codeberg.org/Toghen/postcss/src/branch/main/.specify/memory/constitution.md)

## License

MIT. See [LICENSE](https://codeberg.org/Toghen/postcss/src/branch/main/LICENSE).
