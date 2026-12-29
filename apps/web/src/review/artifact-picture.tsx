/** The hue of an artifact, as the server selects it for the icon of an installed window. */
function hueOf(artifactId: string): number {
  let hue = 0;
  for (const character of artifactId) hue = (hue * 31 + (character.codePointAt(0) ?? 0)) % 360;
  return hue;
}

/** A name can start with a character that has no shape. */
function letterOf(name: string): string {
  return /[\p{L}\p{N}]\p{M}*/u.exec(name)?.[0].toLocaleUpperCase("en") ?? "•";
}

/** The picture of an artifact in a list. The name is in the text near it. */
export function ArtifactPicture({artifact}: {
  readonly artifact: {readonly id: string; readonly name: string};
}) {
  return (
    <span aria-hidden="true" className="as-picture" style={{backgroundColor: `hsl(${hueOf(artifact.id)} 45% 34%)`}}>
      {letterOf(artifact.name)}
    </span>
  );
}
