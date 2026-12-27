import type {ReactNode} from "react";

export function InspectorSection({
  action,
  children,
  count,
  title,
}: {
  readonly action?: ReactNode;
  readonly children: ReactNode;
  readonly count?: number;
  readonly title: string;
}) {
  return (
    <section className="as-inspector-section">
      <header>
        <h2>{title}</h2>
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
