/*
 * The checks of the files that create a page again. They are pure functions,
 * so the server and the CLI apply the same rules. No message contains the text
 * that a check found.
 */
import path from "node:path";

import {
  type GeneratorWarning,
  type GeneratorWarningKind,
  generatorWarningKinds,
  maximumGeneratorImageBytes,
  maximumGeneratorTextBytes,
} from "./generator.js";
import {isTextMediaType, knownMediaTypeForPath} from "./media-types.js";
import {uploadGrantPrefix} from "./upload-grant.js";

/** Why the server does not store a file. */
export interface GeneratorProblem {
  readonly kind: "refused" | "too_large";
  readonly message: string;
}

/** The result of the check of one text or one image. */
export interface GeneratorInspection {
  readonly problem: GeneratorProblem | null;
  readonly warnings: readonly GeneratorWarning[];
}

/** The most warnings of each kind for one text. */
const maximumWarningsOfOneKind = 5;

const textExtensions = new Set([
  ".bash", ".c", ".cc", ".cfg", ".cjs", ".cpp", ".cs", ".css", ".csv", ".cts",
  ".dart", ".ejs", ".ex", ".exs", ".go", ".graphql", ".h", ".hbs", ".hpp",
  ".htm", ".html", ".ini", ".ipynb", ".j2", ".java", ".jinja", ".jl", ".js",
  ".json", ".jsonl", ".jsx", ".kt", ".less", ".lock", ".lua", ".md", ".mjs",
  ".mts", ".mustache", ".ndjson", ".php", ".pl", ".ps1", ".py", ".r", ".rb",
  ".rs", ".scala", ".scss", ".sh", ".sql", ".svelte", ".svg", ".swift",
  ".text", ".tmpl", ".toml", ".ts", ".tsv", ".tsx", ".txt", ".vue", ".xml",
  ".yaml", ".yml",
]);
const textNames = new Set(["dockerfile", "gemfile", "makefile", "rakefile"]);

/** The first bytes of each image format, by its extension. */
const imageSignatures = new Map<string, (bytes: Uint8Array) => boolean>([
  [".gif", (bytes) => ["GIF87a", "GIF89a"].includes(latin1(bytes, 0, 6))],
  [".jpeg", isJpeg],
  [".jpg", isJpeg],
  [".png", (bytes) => latin1(bytes, 0, 8) === "\u0089PNG\r\n\u001A\n"],
  [".webp", (bytes) =>
    latin1(bytes, 0, 4) === "RIFF" && latin1(bytes, 8, 12) === "WEBP"],
]);

/**
 * Text that is a secret of a known kind. Each repetition has a limit or a fixed
 * start, so that a large file cannot make a check slow.
 */
const secretPatterns: readonly {
  readonly kind: string;
  readonly pattern: RegExp;
}[] = [
  {kind: "a private key", pattern: /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY/u},
  {kind: "an AWS access key", pattern: /\b(?:AKIA|ASIA)[A-Z2-7]{16}\b/u},
  {kind: "a GitHub token", pattern: /\b(?:gh[oprsu]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22})/u},
  {kind: "a GitLab token", pattern: /\bglpat-[A-Za-z0-9_-]{20}/u},
  {kind: "a Slack token", pattern: /\bxox[abeoprs]-[A-Za-z0-9-]{10}/u},
  {
    kind: "a Slack webhook",
    pattern: /hooks\.slack\.com\/services\/[A-Z0-9]{6,20}\/[A-Z0-9]{6,20}\/[A-Za-z0-9]{20}/u,
  },
  {kind: "an Anthropic key", pattern: /\bsk-ant-[A-Za-z0-9_-]{20}/u},
  {
    kind: "an OpenAI key",
    pattern: /\bsk-(?:(?:admin|proj|svcacct)-[A-Za-z0-9_-]{20}|[A-Za-z0-9]{20}T3BlbkFJ)/u,
  },
  {kind: "a Google API key", pattern: /\bAIza[A-Za-z0-9_-]{35}/u},
  {kind: "a Stripe key", pattern: /\b[rs]k_live_[A-Za-z0-9]{20}/u},
  {kind: "an npm token", pattern: /\bnpm_[A-Za-z0-9]{36}/u},
  {kind: "a PyPI token", pattern: /\bpypi-[A-Za-z0-9_-]{50}/u},
  {
    kind: "a credential of Artifact Server",
    pattern: new RegExp(`\\b(?:as_key_|${uploadGrantPrefix})[A-Za-z0-9_-]{20}`, "u"),
  },
  {
    // A name in braces or in angle brackets stands for a value of the reader.
    kind: "an address with a password",
    pattern:
      /\b[A-Za-z][A-Za-z0-9+.-]{1,20}:\/\/[^\s:/@"'`<>{}]{0,200}:(?![$%*])[^\s/@"'`<>{}]{1,200}@/u,
  },
];

const warningPatterns = {
  possible_credential:
    /(?:access|api|auth|private|secret)[_-]?key["']?\s{0,4}[:=]\s{0,4}["'][^"'\s{}<>$]{8,200}["']|(?:passw(?:or)?d|secret|token)["']?\s{0,4}[:=]\s{0,4}["'][^"'\s{}<>$]{8,200}["']|\beyJ[A-Za-z0-9_-]{10,500}\.eyJ[A-Za-z0-9_-]{10,2000}\./giu,
  private_path:
    /(?:\/Users|\/home)\/[^\s/"'`<>{}$]{1,64}|\b[A-Za-z]:\\{1,2}Users\\{1,2}[^\s\\"'`<>{}$]{1,64}/gu,
} satisfies Record<GeneratorWarningKind, RegExp>;

/** The media type of a file of a generator, or null for a file with no known type. */
export function generatorMediaType(filePath: string): string | null {
  const extension = path.posix.extname(filePath).toLowerCase();
  if (imageSignatures.has(extension)) return knownMediaTypeForPath(filePath);
  if (
    !textExtensions.has(extension) &&
    !textNames.has(path.posix.basename(filePath).toLowerCase())
  ) {
    return null;
  }
  const known = knownMediaTypeForPath(filePath);
  return known !== null && isTextMediaType(known)
    ? known
    : "text/plain; charset=utf-8";
}

/** Check the name and the size of a file before a read of its content. */
export function generatorFileProblem(
  filePath: string,
  size: number,
): GeneratorProblem | null {
  const name = JSON.stringify(filePath);
  if (filePath.split("/").some((segment) => segment.startsWith("."))) {
    return refused(
      `${name} has a hidden file or folder in its path. Such a file, for example .env, often contains secrets.`,
    );
  }
  const mediaType = generatorMediaType(filePath);
  if (mediaType === null) {
    return refused(
      `${name} has a type that a generator cannot have. Permitted types are source code, text data, and PNG, JPEG, GIF, and WebP images.`,
    );
  }
  const maximum = isTextMediaType(mediaType)
    ? maximumGeneratorTextBytes
    : maximumGeneratorImageBytes;
  return size > maximum
    ? {kind: "too_large", message: `${name} has more than ${maximum} bytes.`}
    : null;
}

/** Check the content of one file whose name and size are correct. */
export function inspectGeneratorFile(
  filePath: string,
  bytes: Uint8Array,
): GeneratorInspection {
  const name = JSON.stringify(filePath);
  const isImage = imageSignatures.get(path.posix.extname(filePath).toLowerCase());
  if (isImage !== undefined) {
    return {
      problem: isImage(bytes)
        ? null
        : refused(`${name} does not contain an image of the type that its name says.`),
      warnings: [],
    };
  }
  const text = utf8Text(bytes);
  return text === null
    ? {problem: refused(`${name} is not UTF-8 text.`), warnings: []}
    : inspectText(text, filePath, name);
}

/** Check the command that starts a generator. */
export function inspectGeneratorCommand(command: string): GeneratorInspection {
  return inspectText(command, null, "The command");
}

function inspectText(
  text: string,
  filePath: string | null,
  name: string,
): GeneratorInspection {
  for (const {kind, pattern} of secretPatterns) {
    const found = pattern.exec(text);
    if (found !== null) {
      return {
        problem: refused(
          `${name} contains ${kind} in line ${lineAt(text, found.index)}. Read the value from an environment variable, and change the key if other people could see it.`,
        ),
        warnings: [],
      };
    }
  }
  return {
    problem: null,
    warnings: generatorWarningKinds.flatMap((kind) => {
      const lines = new Set<number>();
      for (const {index} of text.matchAll(warningPatterns[kind])) {
        lines.add(lineAt(text, index));
        if (lines.size === maximumWarningsOfOneKind) break;
      }
      return [...lines].map((line) => ({kind, line, path: filePath}));
    }),
  };
}

function refused(message: string): GeneratorProblem {
  return {kind: "refused", message};
}

function utf8Text(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    return text.includes("\0") ? null : text;
  } catch {
    return null;
  }
}

function lineAt(text: string, index: number): number {
  let line = 1;
  let next = text.indexOf("\n");
  while (next !== -1 && next < index) {
    line += 1;
    next = text.indexOf("\n", next + 1);
  }
  return line;
}

function isJpeg(bytes: Uint8Array): boolean {
  return latin1(bytes, 0, 3) === "\u00FF\u00D8\u00FF";
}

function latin1(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}
