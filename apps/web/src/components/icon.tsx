import type {LucideIcon} from "lucide-react";

export type {LucideIcon as IconDrawing} from "lucide-react";

/** One icon of the interface. All icons have the same thin line, and the text or the label has the meaning. */
export function Icon({icon: Drawing, size = 24, ...position}: {
  readonly className?: string;
  /** The place in a button of `components/ui`. */
  readonly "data-icon"?: string;
  readonly "data-slot"?: string;
  readonly icon: LucideIcon;
  readonly size?: number;
}) {
  return <Drawing aria-hidden="true" size={size} strokeWidth={1.6} {...position} />;
}
