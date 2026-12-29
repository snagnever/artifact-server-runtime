import {
  BookOpenIcon,
  BriefcaseIcon,
  BugIcon,
  BuildingIcon,
  CalculatorIcon,
  CalendarIcon,
  CameraIcon,
  CarIcon,
  ChartColumnIcon,
  ClockIcon,
  CloudIcon,
  CodeIcon,
  CpuIcon,
  DatabaseIcon,
  DumbbellIcon,
  FileTextIcon,
  FilmIcon,
  FlaskConicalIcon,
  Gamepad2Icon,
  GiftIcon,
  GlobeIcon,
  GraduationCapIcon,
  HandshakeIcon,
  HeartPulseIcon,
  HouseIcon,
  LeafIcon,
  LightbulbIcon,
  ListChecksIcon,
  MailIcon,
  MapIcon,
  MegaphoneIcon,
  MessageCircleIcon,
  MusicIcon,
  NewspaperIcon,
  PackageIcon,
  PaletteIcon,
  PawPrintIcon,
  PlaneIcon,
  PresentationIcon,
  ReceiptIcon,
  RocketIcon,
  ScaleIcon,
  ServerIcon,
  ShieldIcon,
  ShoppingCartIcon,
  TargetIcon,
  TerminalIcon,
  TrophyIcon,
  TruckIcon,
  UsersIcon,
  UtensilsIcon,
  VoteIcon,
  WalletIcon,
  WrenchIcon,
} from "lucide-react";
import {createElement, type CSSProperties} from "react";

import {Icon, type IconDrawing} from "@/components/icon";
import type {ArtifactIcon} from "../../../../src/core/artifact-icon.js";
import type {ArtifactPicture as PictureIcon, IconMark} from "../../../../src/core/drawn-icon.js";

/** The drawing of each icon that a page can choose. */
const drawings = {
  "book-open": BookOpenIcon,
  briefcase: BriefcaseIcon,
  bug: BugIcon,
  building: BuildingIcon,
  calculator: CalculatorIcon,
  calendar: CalendarIcon,
  camera: CameraIcon,
  car: CarIcon,
  "chart-column": ChartColumnIcon,
  clock: ClockIcon,
  cloud: CloudIcon,
  code: CodeIcon,
  cpu: CpuIcon,
  database: DatabaseIcon,
  dumbbell: DumbbellIcon,
  "file-text": FileTextIcon,
  film: FilmIcon,
  "flask-conical": FlaskConicalIcon,
  "gamepad-2": Gamepad2Icon,
  gift: GiftIcon,
  globe: GlobeIcon,
  "graduation-cap": GraduationCapIcon,
  handshake: HandshakeIcon,
  "heart-pulse": HeartPulseIcon,
  house: HouseIcon,
  leaf: LeafIcon,
  lightbulb: LightbulbIcon,
  "list-checks": ListChecksIcon,
  mail: MailIcon,
  map: MapIcon,
  megaphone: MegaphoneIcon,
  "message-circle": MessageCircleIcon,
  music: MusicIcon,
  newspaper: NewspaperIcon,
  package: PackageIcon,
  palette: PaletteIcon,
  "paw-print": PawPrintIcon,
  plane: PlaneIcon,
  presentation: PresentationIcon,
  receipt: ReceiptIcon,
  rocket: RocketIcon,
  scale: ScaleIcon,
  server: ServerIcon,
  shield: ShieldIcon,
  "shopping-cart": ShoppingCartIcon,
  target: TargetIcon,
  terminal: TerminalIcon,
  trophy: TrophyIcon,
  truck: TruckIcon,
  users: UsersIcon,
  utensils: UtensilsIcon,
  vote: VoteIcon,
  wallet: WalletIcon,
  wrench: WrenchIcon,
} satisfies Record<ArtifactIcon, IconDrawing>;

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

/** React names the attributes of SVG without a hyphen. */
const reactName = (name: string) =>
  name.replaceAll(/-([a-z])/gu, (_, letter: string) => letter.toUpperCase());

/** An icon that an agent drew. It has only the attributes that `readIcon` accepts. */
function Drawing({marks}: {readonly marks: readonly IconMark[]}) {
  return (
    <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} viewBox="0 0 24 24">
      {marks.map(({attributes, element}, index) => createElement(element, {
        ...Object.fromEntries(Object.entries(attributes).map(([name, value]) => [reactName(name), value])),
        key: index,
      }))}
    </svg>
  );
}

function IconOf({icon}: {readonly icon: PictureIcon}) {
  return icon.kind === "name" ? <Icon icon={drawings[icon.name]} /> : <Drawing marks={icon.marks} />;
}

/**
 * The picture of an artifact in a list: its icon, or the
 * first letter of its name. The name is in the text near it.
 */
export function ArtifactPicture({artifact, icon}: {
  readonly artifact: {readonly id: string; readonly name: string};
  readonly icon: PictureIcon | null;
}) {
  const hue: CSSProperties & Record<"--as-picture-hue", number> = {"--as-picture-hue": hueOf(artifact.id)};
  return (
    <span aria-hidden="true" className="as-picture" style={hue}>
      {icon === null ? letterOf(artifact.name) : <IconOf icon={icon} />}
    </span>
  );
}
