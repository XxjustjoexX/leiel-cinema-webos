import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));

function splitModule(text) {
  const lines = text.split(/\r?\n/);
  const imports = [];
  const body = [];
  let buf = [];
  let inImport = false;
  for (const line of lines) {
    if (!inImport && /^\s*import\s/.test(line)) {
      inImport = true;
      buf = [line];
      if (/from\s+["'][^"']+["']\s*;?\s*$/.test(line) || /^import\s+["'][^"']+["']\s*;?\s*$/.test(line)) {
        imports.push(buf.join("\n"));
        inImport = false;
        buf = [];
      }
      continue;
    }
    if (inImport) {
      buf.push(line);
      if (/from\s+["'][^"']+["']\s*;?\s*$/.test(line)) {
        imports.push(buf.join("\n"));
        inImport = false;
        buf = [];
      }
      continue;
    }
    body.push(line.replace(/^export /, ""));
  }
  return { imports, body: body.join("\n") };
}

const sources = splitModule(fs.readFileSync(path.join(dir, "sources.mjs"), "utf8"));
const server = splitModule(fs.readFileSync(path.join(dir, "server.mjs"), "utf8"));
const header = `import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import dgram from "node:dgram";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { URL } from "node:url";
import crypto from "node:crypto";
`;
const serverBody = server.body.replace(/const VIDEO_EXT = new Set\(\[[^\]]+\]\);\r?\n/, "");
const bundled = `${header}\n${sources.body}\n\n${serverBody}\n`;
fs.writeFileSync(path.join(dir, "sea-main.mjs"), bundled, "utf8");
console.log("wrote sea-main.mjs", bundled.length);
