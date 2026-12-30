import type {ReactNode} from "react";

import {AppMark, AppName} from "./app-mark.tsx";

/** One message in the middle of the window, in place of the application. */
export function ReviewGate({
  action,
  children,
  description,
  title,
}: {
  readonly action?: ReactNode;
  /** More text after the description. */
  readonly children?: ReactNode;
  readonly description: string;
  readonly title: string;
}) {
  return (
    <main className="as-gate">
      <section>
        <p><AppMark className="as-gate__mark" /><AppName /></p>
        <h1>{title}</h1>
        <small>{description}</small>
        {children}
        {action}
      </section>
    </main>
  );
}
