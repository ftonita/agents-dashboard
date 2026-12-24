import fs from "node:fs";
import path from "node:path";
import { parse } from "smol-toml";
import { Row, object, label, safeFile, walk } from "./files.js";
export function readToml(root: string, file: string): Row {
  if (!safeFile(file, root)) return {};
  if (fs.statSync(file).size > 1024 * 1024)
    throw Error("Configuration exceeds 1 MiB");
  return parse(fs.readFileSync(file, "utf8"));
}
export function settings(root: string): number {
  const data = readToml(root, path.join(root, "office.toml"));
  if (data.web !== undefined && !object(data.web))
    throw Error("office.toml web must be a table");
  const port = data.web?.port ?? 8000;
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("office.toml web.port must be an integer from 1 to 65535");
  return port;
}
export function inventory(root: string): Row {
  const result: Row = {
    agents: [],
    skills: [],
    mcp: [],
    instructions: [],
    resources: [],
    errors: 0,
  };
  const read = (file: string) => {
    try {
      return readToml(root, file);
    } catch {
      result.errors++;
      return {};
    }
  };
  const config = read(path.join(root, ".codex/config.toml")),
    candidates = new Map<string, string>();
  for (const file of walk(path.join(root, ".codex/agents"), 0, 200))
    if (file.endsWith(".toml"))
      candidates.set(path.basename(file, ".toml"), file);
  for (const [name, value] of Object.entries(
    object(config.agents) ? config.agents : {},
  ))
    if (object(value) && typeof value.config_file === "string")
      candidates.set(name, path.resolve(root, value.config_file));
  for (const [name, file] of [...candidates].sort())
    if (safeFile(file, root)) {
      const data = read(file),
        item: Row = { name: label(name), path: path.relative(root, file) };
      for (const key of ["model", "model_reasoning_effort", "description"])
        if (typeof data[key] === "string") item[key] = label(data[key]);
      result.agents.push(item);
    }
  for (const dir of [".agents/skills", ".codex/skills"])
    for (const file of walk(path.join(root, dir), 1, 1000))
      if (path.basename(file) === "SKILL.md" && safeFile(file, root))
        result.skills.push({
          name: label(path.basename(path.dirname(file))),
          path: path.relative(root, file),
        });
  for (const [name, value] of Object.entries(
    object(config.mcp_servers) ? config.mcp_servers : {},
  ))
    if (object(value))
      result.mcp.push({ name: label(name), enabled: value.enabled !== false });
  for (const name of [
    "AGENTS.md",
    "AGENTS.override.md",
    "CLAUDE.md",
    ".codex/AGENTS.md",
  ])
    if (safeFile(path.join(root, name), root))
      result.instructions.push({ name: path.basename(name), path: name });
  for (const name of ["office.toml", ".codex/config.toml", ".mcp.json"])
    if (safeFile(path.join(root, name), root))
      result.resources.push({ name: path.basename(name), path: name });
  const mcp = path.join(root, ".mcp.json");
  if (safeFile(mcp, root))
    try {
      if (fs.statSync(mcp).size > 1024 * 1024) throw Error();
      const data = JSON.parse(fs.readFileSync(mcp, "utf8"));
      for (const [name, value] of Object.entries(
        object(data) && object(data.mcpServers) ? data.mcpServers : {},
      ))
        if (
          object(value) &&
          !result.mcp.some((item: Row) => item.name === label(name))
        )
          result.mcp.push({
            name: label(name),
            enabled: value.disabled !== true,
          });
    } catch {
      result.errors++;
    }
  return result;
}
