#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { VERSION, resolveOrigin } from "../src/client.mjs";
import { startMcpServer } from "../src/mcp-server.mjs";

const MCP_HELP_TEXT = `geoseotest-mcp v${VERSION} — GeoSeoTest stdio MCP server

Usage:
  geoseotest-mcp [--origin <url>]

Options:
  --origin <url>   Override API origin (default: https://geoseotest.com)
  -v, --version    Print version
  -h, --help       Show help
`;

export function runMcpCli(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  let origin;
  let help = false;
  let version = false;

  try {
    for (let i = 0; i < argv.length; i += 1) {
      const arg = argv[i];
      if (arg === "-h" || arg === "--help") help = true;
      else if (arg === "-v" || arg === "--version") version = true;
      else if (arg === "--origin") {
        const next = argv[++i];
        const trimmed = next === undefined ? "" : next.trim();
        if (!trimmed || trimmed.startsWith("-")) throw new Error("Missing value for --origin");
        origin = trimmed;
      } else if (arg.startsWith("--origin=")) {
        const trimmed = arg.slice("--origin=".length).trim();
        if (!trimmed || trimmed.startsWith("-")) throw new Error("Missing value for --origin");
        origin = trimmed;
      } else {
        throw new Error(`Unknown argument: ${arg}`);
      }
    }
  } catch (err) {
    stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }

  if (version) {
    stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (help) {
    stdout.write(MCP_HELP_TEXT);
    return 0;
  }

  if (origin !== undefined) {
    try {
      origin = resolveOrigin(origin);
    } catch (err) {
      stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      return 2;
    }
  }

  startMcpServer({ origin, input: io.input, output: io.output, stderr });
  return null;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  const code = runMcpCli(process.argv.slice(2));
  if (typeof code === "number") process.exit(code);
}
