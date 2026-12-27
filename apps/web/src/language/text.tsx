import {Fragment, type ReactNode} from "react";

import {type Message, template} from "./language.ts";

type ValueName<Text extends string> =
  Text extends `${string}{${infer Name}}${infer Rest}` ? Name | ValueName<Rest> : never;

/** Translate a sentence that has elements in it, such as a name in bold. */
export function Text<Key extends Message>({message, values}: {
  readonly message: Key;
  readonly values: Readonly<Record<ValueName<Key>, ReactNode>>;
}) {
  const nodes: Readonly<Record<string, ReactNode>> = values;
  return template(message).split(/\{(\w+)\}/u).map((part, index) => (
    // Each second part is a name. The parts of one text keep their order.
    <Fragment key={index}>{index % 2 === 1 ? nodes[part] : part}</Fragment>
  ));
}
