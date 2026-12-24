import { cpSync, rmSync } from "node:fs";
rmSync(new URL("../dist/web/", import.meta.url), {
  recursive: true,
  force: true,
});
cpSync(
  new URL("../frontend/dist/", import.meta.url),
  new URL("../dist/web/", import.meta.url),
  { recursive: true },
);
