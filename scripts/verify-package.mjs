import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Verify the archive that will be published, including its installed CLI and SDK.
const archive = path.resolve(process.argv[2] || "");
assert.ok(archive.endsWith(".tgz"), "Pass the npm archive path");
const expected = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url)));
const files = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trim().split("\n");
for (const file of files) {
  assert.equal(path.posix.normalize(file), file, `Non-canonical archive path: ${file}`);
  assert.ok(
    ["package/package.json", "package/README.md", "package/LICENSE"].includes(file) ||
      /^package\/dist\/[\w./-]+\.(?:js|d\.ts|html|css)$/.test(file),
    `Unexpected archive file: ${file}`,
  );
  assert.ok(!file.split("/").includes("node_modules"), `Bundled dependencies: ${file}`);
}
for (const file of ["dist/cli.js", "dist/knowledge.js", "dist/knowledge.d.ts", "dist/web/index.html"]) {
  assert.ok(files.includes(`package/${file}`), `Missing ${file}`);
}
assert.ok(files.includes("package/LICENSE"), "Missing LICENSE");
assert.deepEqual(
  execFileSync("tar", ["-xOf", archive, "package/LICENSE"]),
  fs.readFileSync(new URL("../LICENSE", import.meta.url)),
  "Archive license differs from the repository",
);
assert.ok(files.some((file) => /^package\/dist\/web\/assets\/.+\.js$/.test(file)));
assert.ok(files.some((file) => /^package\/dist\/web\/assets\/.+\.css$/.test(file)));
const manifest = JSON.parse(execFileSync("tar", ["-xOf", archive, "package/package.json"], { encoding: "utf8" }));
assert.equal(manifest.name, "agents-dashboard");
assert.equal(expected.license, "MIT");
assert.equal(manifest.license, "MIT");
assert.equal(manifest.version, expected.version);
assert.equal(manifest.bin["agents-dashboard"], "dist/cli.js");
assert.equal(manifest.repository.url, expected.repository.url);
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "agents-dashboard-package-"));
try {
  fs.writeFileSync(path.join(temporary, "package.json"), '{"private":true,"type":"module"}\n');
  execFileSync("npm", ["install", "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund", archive], {
    cwd: temporary,
    stdio: "inherit",
  });
  const help = execFileSync(path.join(temporary, "node_modules/.bin/agents-dashboard"), ["--help"], { encoding: "utf8" });
  assert.match(help, /^Usage: agents-dashboard /);
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import fs from "node:fs";
    import { trackRetrieval } from "agents-dashboard";
    trackRetrieval(process.cwd(), { id: "package-smoke", client: "other", result_count: 3 });
    const event = JSON.parse(fs.readFileSync(".runtime/retrieval.jsonl", "utf8").trim());
    assert.equal(event.id, "package-smoke");
    assert.equal(event.result_count, 3);
  `], { cwd: temporary, stdio: "inherit" });
  console.log(`Verified ${manifest.name}@${manifest.version}, ${files.length} archive files, installed CLI and SDK.`);
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
