# @spectreforge/tiny-jsx2dom

A minimal JSX runtime that creates real DOM nodes directly. It has no virtual
DOM, no diffing, and no reactivity.

## Features

- Zero runtime dependencies and pure ESM.
- Supports the automatic JSX runtime (`jsx-runtime` and `jsx-dev-runtime`).
- Types intrinsic HTML elements directly from the DOM `HTMLElementTagNameMap`.
- Supports `Fragment`, function components, `ref` callbacks, `dataset`, and
  raw `attrs`.
- Provides `createRuntime(doc)` for custom `Document` instances (such as tests
  or iframes).

## Installation

```sh
yarn add @spectreforge/tiny-jsx2dom
# or
npm install @spectreforge/tiny-jsx2dom
```

Configure TypeScript to use the automatic JSX runtime in `tsconfig.json`:

```json
{
	"compilerOptions": {
		"jsx": "react-jsx",
		"jsxImportSource": "@spectreforge/tiny-jsx2dom"
	}
}
```

## Usage

Write JSX as usual. Each expression returns a real `Element` or
`DocumentFragment`.

```tsx
import type { Component, PropsWithChildren } from "@spectreforge/tiny-jsx2dom";

const Panel: Component<PropsWithChildren<{ title: string }>> = ({
	title,
	children,
}) => (
	<section className="panel">
		<h2>{title}</h2>
		{children}
	</section>
);

const root = (
	<Panel title="Settings">
		<button type="button" onclick={() => console.log("clicked")}>
			Save
		</button>
	</Panel>
);

document.body.append(root);
```

### Properties and special props

Intrinsic elements assign props as DOM properties (for example `className`,
`htmlFor`, and `onclick`), not HTML attributes.

- `children`: Accepts `Node`, `string`, `number`, `boolean`, `null`,
  `undefined`, or nested iterables. The runtime ignores `boolean`, `null`, and
  `undefined` values.
- `dataset`: Assigns `el.dataset[key]`. Pass `true` for an empty string value,
  or a `string`.
- `attrs`: Calls `el.setAttribute(name, value)` after all other properties.
  Use this for custom or ARIA attributes that have no DOM property.
- `ref`: Calls `ref(el)` last, after children, properties, `dataset`, and
  `attrs` are applied.

Props apply in this order:

1. `children` (so `<select value={...}>` has its `<option>` nodes attached)
2. `type` (so `<input type="range">` initializes before type-specific props)
3. All other DOM properties
4. `value`, `checked`, `defaultValue`, `defaultChecked`
5. `dataset`
6. `attrs`
7. `ref`

Function components that return `null` produce an empty `DocumentFragment`.

### Custom document runtime

The default `jsx-runtime` and `jsx-dev-runtime` entry points use
`globalThis.document`. Call `createRuntime` when you need a different
`Document` instance:

```ts
import { createRuntime } from "@spectreforge/tiny-jsx2dom";

const { jsx, jsxs, Fragment } = createRuntime(customDocument);
```

### Exported types

- `Component<P = {}>`: Function component type returning `JSX.Element | null`.
- `PropsWithChildren<P = {}>`: Adds optional `children?: JSX.Children` to `P`.
- `IntrinsicProps<K>`: Prop type for an intrinsic HTML tag `K`.
- `JSX`: Namespace with `Element`, `Child`, `Children`, `HTMLProps`, and
  `IntrinsicElements`.
- `Runtime`: Return type of `createRuntime`.

## AI usage

Generative AI was used for the following parts of this package:

- README: mostly AI written.
- package.json: description AI written
- CI workflows: AI assisted adaptation of non-AI written workflows.

## License

MIT
