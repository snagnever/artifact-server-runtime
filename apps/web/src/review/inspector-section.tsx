import type {ReactNode} from "react";

/** A section of Details that a menu or the header opens directly. */
export type DetailsAnchor = "files" | "history";

/** Go to a section of Details after React draws the panel. */
export function focusDetailsAnchor(panel: HTMLElement | null, anchor: DetailsAnchor): void {
  const heading = panel?.querySelector<HTMLElement>(`[data-anchor="${anchor}"] h2`);
  heading?.focus({preventScroll: true});
  heading?.scrollIntoView({block: "start"});
}

export function InspectorSection({
  action,
  anchor,
  children,
  count,
  title,
}: {
  readonly action?: ReactNode;
  /** The name that a button outside the panel uses to go to this section. */
  readonly anchor?: DetailsAnchor;
  readonly children: ReactNode;
  readonly count?: number;
  readonly title: string;
}) {
  return (
    <section className="as-inspector-section" data-anchor={anchor}>
      <header>
        <h2 tabIndex={anchor === undefined ? undefined : -1}>{title}</h2>
        {count === undefined ? null : <span>{count}</span>}
        {action}
      </header>
      <div className="as-inspector-section__body">{children}</div>
    </section>
  );
}

export function InspectorRow({
  label,
  mono = false,
  value,
}: {
  readonly label: string;
  readonly mono?: boolean;
  readonly value: ReactNode;
}) {
  return (
    <dl className="as-inspector-row">
      <dt>{label}</dt>
      <dd className={mono ? "as-mono" : undefined}>{value}</dd>
    </dl>
  );
}
