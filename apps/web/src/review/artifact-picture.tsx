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
import type {CSSProperties} from "react";

import {Icon, type IconDrawing} from "@/components/icon";
import type {ArtifactIcon} from "../../../../src/core/artifact-icon.js";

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

/**
 * The picture of an artifact in a list: the icon that its page chose, or the
 * first letter of its name. The name is in the text near it.
 */
export function ArtifactPicture({artifact, icon}: {
  readonly artifact: {readonly id: string; readonly name: string};
  readonly icon: ArtifactIcon | null;
}) {
  const hue: CSSProperties & Record<"--as-picture-hue", number> = {"--as-picture-hue": hueOf(artifact.id)};
  return (
    <span aria-hidden="true" className="as-picture" style={hue}>
      {icon === null ? letterOf(artifact.name) : <Icon icon={drawings[icon]} />}
    </span>
  );
}
