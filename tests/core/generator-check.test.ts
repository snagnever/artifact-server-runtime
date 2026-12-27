import {describe, expect, test} from "vitest";

import {
  maximumGeneratorImageBytes,
  maximumGeneratorTextBytes,
} from "../../src/core/generator.js";
import {
  generatorFileProblem,
  generatorMediaType,
  inspectGeneratorCommand,
  inspectGeneratorFile,
} from "../../src/core/generator-check.js";

const bytesOf = (text: string) => new TextEncoder().encode(text);
const start = (hex: string) =>
  new Uint8Array(Buffer.concat([Buffer.from(hex, "hex"), Buffer.alloc(8)]));
const inspect = (text: string) => inspectGeneratorFile("build.py", bytesOf(text));

// No complete example is in this file, because a scan of the repository finds it.
const letters = "aB3".repeat(30);
const joined = (...parts: readonly string[]) => parts.join("");
const secrets = {
  "Anthropic key": joined("sk-", "ant-api03-", letters),
  "AWS access key": joined("AK", "IA", "ABCDEFGHIJKLMNOP"),
  "GitHub fine-grained token": joined("github", "_pat_", letters),
  "GitHub token": joined("gh", "p_", letters.slice(0, 36)),
  "GitLab token": joined("gl", "pat-", letters.slice(0, 20)),
  "Google key": joined("AI", "za", letters.slice(0, 35)),
  "npm token": joined("np", "m_", letters.slice(0, 36)),
  "OpenAI key": joined("sk-", "proj-", letters),
  password: joined("postgres://admin:", "hunter2", "@db.example.com/sales"),
  "private key": joined("-----BEGIN RSA ", "PRIVATE", " KEY-----"),
  "PyPI token": joined("py", "pi-", letters),
  "server key": joined("as_", "key_", letters),
  "Slack token": joined("xo", "xb-", letters.slice(0, 30)),
  "Slack webhook": joined(
    "https://hooks.slack.",
    "com/services/T0000AAAA/B0000AAAA/",
    letters.slice(0, 24),
  ),
  "Stripe key": joined("sk_", "live_", letters.slice(0, 24)),
  "upload grant": joined("as_", "upg_", letters),
};

describe("the checks of a generator", () => {
  test.each(Object.entries(secrets))("a file with a secret is refused: %s", (_name, secret) => {
    const {problem, warnings} = inspect(`import os\n\nvalue = "${secret}"\n`);
    expect(problem).toMatchObject({kind: "refused"});
    expect(problem?.message).toContain("in line 3");
    expect(problem?.message).not.toContain(secret);
    expect(warnings).toEqual([]);
    expect(inspectGeneratorCommand(`KEY=${secret} python build.py`).problem)
      .toMatchObject({kind: "refused"});
  });

  test("usual code has no problem and no warning", () => {
    const code = [
      "key = os.environ['OPENAI_API_KEY']",
      "url = f\"postgres://{user}:{password}@{host}/sales\"",
      "url = `https://${user}:${password}@example.com`",
      "fonts = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;700'",
      "server = 'http://localhost:8080/@vite/client'",
      "api_key: str",
      "token = tokens[0]",
      "out = pathlib.Path('/usr/share/home')",
    ].join("\n");
    expect(inspect(code)).toEqual({problem: null, warnings: []});
  });

  test("a private path and a possible credential give a warning with the line", () => {
    const code = [
      "rows = open('/Users/ana/work/rows.csv')",
      "logo = open('C:\\\\Users\\\\ana\\\\logo.png')",
      "rows = open('/home/ana/rows.csv')",
      joined("db_password = ", "\"correct-horse\""),
    ].join("\n");
    expect(inspect(code)).toEqual({
      problem: null,
      warnings: [
        {kind: "possible_credential", line: 4, path: "build.py"},
        {kind: "private_path", line: 1, path: "build.py"},
        {kind: "private_path", line: 2, path: "build.py"},
        {kind: "private_path", line: 3, path: "build.py"},
      ],
    });
    expect(inspect("open('/home/ana/a')\n".repeat(50)).warnings).toHaveLength(5);
    expect(inspectGeneratorCommand("python /home/ana/build.py").warnings)
      .toEqual([{kind: "private_path", line: 1, path: null}]);
  });

  test("only known text types and images with visible names are permitted", () => {
    const permitted = [
      "build.py", "src/build.ts", "data/rows.CSV", "Makefile", "logo.png",
      "photo.JPEG", "template.html.j2", "requirements.txt",
    ];
    expect(permitted.filter((name) => generatorFileProblem(name, 10) !== null)).toEqual([]);
    const refused = [
      ".env", "config/.env.local", ".ssh/id_rsa", "id_rsa", "server.pem", "data.sqlite",
      "tool.exe", "files.zip", "module.pyc", "report.pdf",
    ];
    expect(refused.map((name) => generatorFileProblem(name, 10)?.kind))
      .toEqual(refused.map(() => "refused"));
    expect(generatorMediaType("template.html.j2")).toBe("text/plain; charset=utf-8");
    expect(generatorFileProblem("build.py", maximumGeneratorTextBytes)).toBeNull();
    expect(generatorFileProblem("build.py", maximumGeneratorTextBytes + 1))
      .toMatchObject({kind: "too_large"});
    expect(generatorFileProblem("logo.png", maximumGeneratorImageBytes)).toBeNull();
    expect(generatorFileProblem("logo.png", maximumGeneratorImageBytes + 1))
      .toMatchObject({kind: "too_large"});
  });

  test("the content must agree with the name", () => {
    const images = {
      "a.gif": start("474946383961"),
      "a.jpg": start("ffd8ffe0"),
      "a.png": start("89504e470d0a1a0a"),
      "a.webp": start("524946460000000057454250"),
    };
    for (const [name, bytes] of Object.entries(images)) {
      expect(inspectGeneratorFile(name, bytes)).toEqual({problem: null, warnings: []});
      expect(inspectGeneratorFile(name, bytesOf("import os")).problem)
        .toMatchObject({kind: "refused"});
    }
    expect(inspectGeneratorFile("build.py", images["a.png"]).problem)
      .toMatchObject({kind: "refused"});
    expect(inspect("a\0b").problem).toMatchObject({kind: "refused"});
  });

  test("the time of a check grows with the size of the file only", () => {
    const parts = [
      "a.", "eyJaaaaaaaaaa-", "a://a:", "token = ", "/Users/", "C:\\Users\\",
      "-----BEGIN A ", "sk-ant-", "secret_key=\"",
    ];
    const startedAt = performance.now();
    for (const part of parts) {
      inspect(part.repeat(Math.floor(maximumGeneratorTextBytes / part.length)));
    }
    expect(performance.now() - startedAt).toBeLessThan(10_000);
  });
});
