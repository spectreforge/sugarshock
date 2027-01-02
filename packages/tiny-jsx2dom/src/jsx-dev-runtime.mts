import type { JsxDevFn } from "./core.mts";
import { jsx } from "./jsx-runtime.mts";

export { Fragment, type JSX } from "./jsx-runtime.mts";

export const jsxDEV: JsxDevFn = jsx;
