#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createServer } from "./server.js";
import { settings } from "./workspace.js";
export function argumentsFor(argv: string[]) {
  let port: number | undefined,
    browser = true,
    help = false,
    otlp = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--otlp") otlp = true;
    else if (argv[i] === "--no-browser") browser = false;
    else if (argv[i] === "--help" || argv[i] === "-h") help = true;
    else if (argv[i] === "--port") {
      const value = argv[++i];
      if (!value || !/^\d+$/.test(value) || +value < 1 || +value > 65535)
        throw Error("--port must be an integer from 1 to 65535");
      port = +value;
    } else throw Error("Unknown option: " + argv[i]);
  }
  return { port, browser, help, otlp };
}
function openBrowser(url: string) {
  const command =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "rundll32"
        : "xdg-open";
  const args =
    process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  try {
    const child = spawn(command, args, {
      stdio: "ignore",
      detached: true,
      shell: false,
    });
    child.on("error", () =>
      console.error("Open the dashboard URL in your browser."),
    );
    child.unref();
  } catch {
    console.error("Open the dashboard URL in your browser.");
  }
}
async function main() {
  const args = argumentsFor(process.argv.slice(2));
  if (args.help) {
    console.log(
      "Usage: agents-dashboard [--port 8000] [--no-browser] [--otlp]\nView Codex, Claude Code and Cursor activity in the current project.",
    );
    return;
  }
  const root = process.cwd(),
    port = args.port ?? settings(root);
  const { server, monitor } = await createServer(root, { otlp: args.otlp });
  server.on("error", (error: NodeJS.ErrnoException) => {
    monitor.stop();
    console.error(
      error.code === "EADDRINUSE"
        ? `Port ${port} is already in use.`
        : error.message,
    );
    process.exitCode = 1;
  });
  server.listen(port, "127.0.0.1", () => {
    const url = `http://127.0.0.1:${port}`;
    console.log(`Workspace ${monitor.root}\nAgents Dashboard ${url}`);
    if (args.browser) openBrowser(url);
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () =>
      server.close(() => {
        process.exitCode = 0;
      }),
    );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
