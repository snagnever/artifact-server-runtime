import {ArtifactMark} from "./artifact-mark.tsx";
import {useAppLogo} from "./app-appearance.ts";

/**
 * The logo that an administrator chose, or the mark of Artifact Lib. A square
 * place cannot show a wide logo, so it keeps the mark.
 */
export function AppMark({className, square = false}: {
  readonly className?: string;
  readonly square?: boolean;
}) {
  const logo = useAppLogo();
  if (logo === null || (square && logo.wide)) {
    return className === undefined ? <ArtifactMark /> : <ArtifactMark className={className} />;
  }
  return (
    <img
      alt=""
      className={className === undefined ? "as-app-logo" : `as-app-logo ${className}`}
      data-wide={logo.wide}
      src={logo.url}
    />
  );
}

/** The name beside the mark. A wide logo already has a name in it. */
export function AppName({className}: {readonly className?: string}) {
  const logo = useAppLogo();
  if (logo?.wide === true) return <span className="as-visually-hidden">Artifact Lib</span>;
  return className === undefined ? <>Artifact Lib</> : <strong className={className}>Artifact Lib</strong>;
}
