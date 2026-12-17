#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  VERSION,
  runAiBotCheck,
  runAudit,
  runCompare,
  runLlmsTxtCheck,
} from "../src/client.mjs";
import {
  formatAuditMarkdown,
  formatAuditText,
  formatBotsMarkdown,
  formatBotsText,
  formatCompareMarkdown,
  formatCompareText,
  formatLlmsMarkdown,
  formatLlmsText,
} from "../src/formatters.mjs";
import { startMcpServer } from "../src/mcp-server.mjs";

const HELP_TEXT = `geoseotest v${VERSION} — GEO & Technical SEO CLI, GitHub Action & MCP Server

Usage:
  geoseotest audit <url> [options]       Run 4-pillar GEO & SEO audit
  geoseotest bots <url> [options]        Inspect robots.txt (22 bots) + 5 live WAF probes
  geoseotest llms <url> [options]        Validate /llms.txt & /llms-full.txt
  geoseotest compare <urlA> <urlB>       Compare two URLs side by side
  geoseotest mcp                         Start stdio MCP server

Options:
  --min-score <0-100>   Exit 1 if overall score is below threshold (audit)
  --fail-on-error       Exit 1 if any diagnostic check fails (audit)
  --fail-on-waf-block   Exit 1 if live WAF blocks AI search bots (bots)
  --strict              Exit 1 if /llms.txt is missing or non-compliant (llms)
  --save                Save shareable web report & SVG badge URL (audit, compare)
  --no-fresh            Allow cached audit results within 120s TTL (audit)
  --json                Output raw JSON response
  --markdown            Output GitHub-Flavored Markdown
  --origin <url>        Override API origin (default: https://geoseotest.com)
  -v, --version         Print version
  -h, --help            Show help
`;

export function parseCliArgs(argv) {
  const positionals = [];
  const flags = {
    minScore: null,
    failOnError: false,
    failOnWafBlock: false,
    strict: false,
    save: false,
    fresh: true,
    json: false,
    markdown: false,
    origin: undefined,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") flags.help = true;
    else if (arg === "-v" || arg === "--version") flags.version = true;
    else if (arg === "--fail-on-error") flags.failOnError = true;
    else if (arg === "--fail-on-waf-block") flags.failOnWafBlock = true;
    else if (arg === "--strict") flags.strict = true;
    else if (arg === "--save") flags.save = true;
    else if (arg === "--no-fresh") flags.fresh = false;
    else if (arg === "--json") flags.json = true;
    else if (arg === "--markdown") flags.markdown = true;
    else if (arg === "--min-score") {
      const next = argv[++i];
      const trimmed = next === undefined ? "" : next.trim();
      const num = Number(trimmed);
      if (!trimmed || !Number.isFinite(num) || num < 0 || num > 100) {
        throw new Error(`Invalid --min-score value: ${next ?? "(missing)"}`);
      }
      flags.minScore = num;
    } else if (arg.startsWith("--min-score=")) {
      const trimmed = arg.slice("--min-score=".length).trim();
      const num = Number(trimmed);
      if (!trimmed || !Number.isFinite(num) || num < 0 || num > 100) {
        throw new Error(`Invalid --min-score value: ${arg}`);
      }
      flags.minScore = num;
    } else if (arg === "--origin") {
      const next = argv[++i];
      const trimmed = next === undefined ? "" : next.trim();
      if (!trimmed) throw new Error("Missing value for --origin");
      flags.origin = trimmed;
    } else if (arg.startsWith("--origin=")) {
      const trimmed = arg.slice("--origin=".length).trim();
      if (!trimmed) throw new Error("Missing value for --origin");
      flags.origin = trimmed;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  return { command: positionals[0] || "", args: positionals.slice(1), flags };
}

export async function runCli(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const color = io.color ?? (Boolean(stdout.isTTY) && !process.env.NO_COLOR);

  let parsed;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }

  const { command, args, flags } = parsed;
  if (flags.version) {
    stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (flags.help || !command || command === "help") {
    stdout.write(HELP_TEXT);
    return 0;
  }

  if (command === "mcp") {
    startMcpServer({ origin: flags.origin });
    return null;
  }

  try {
    if (command === "audit") {
      const target = args[0];
      if (!target) {
        stderr.write("Usage: geoseotest audit <url> [options]\n");
        return 2;
      }
      const data = await runAudit({
        url: target,
        fresh: flags.fresh,
        save: flags.save,
        origin: flags.origin,
      });
      if (flags.json) stdout.write(`${JSON.stringify(data, null, 2)}\n`);
      else if (flags.markdown) stdout.write(`${formatAuditMarkdown(data, { origin: flags.origin })}\n`);
      else stdout.write(`${formatAuditText(data, { color, origin: flags.origin })}\n`);

      const r = data.result ?? data;
      const overall = Number(r.scores?.overall ?? 0);
      const failingCount = Array.isArray(r.checks)
        ? r.checks.filter((c) => c.status === "fail").length
        : 0;

      if (flags.minScore !== null && overall < flags.minScore) {
        stderr.write(`Threshold failed: score ${overall} < --min-score ${flags.minScore}\n`);
        return 1;
      }
      if (flags.failOnError && failingCount > 0) {
        stderr.write(`Audit failed: ${failingCount} failing check(s)\n`);
        return 1;
      }
      return 0;
    }

    if (command === "bots") {
      const target = args[0];
      if (!target) {
        stderr.write("Usage: geoseotest bots <url> [options]\n");
        return 2;
      }
      const data = await runAiBotCheck({ url: target, origin: flags.origin });
      if (flags.json) stdout.write(`${JSON.stringify(data, null, 2)}\n`);
      else if (flags.markdown) stdout.write(`${formatBotsMarkdown(data)}\n`);
      else stdout.write(`${formatBotsText(data, { color })}\n`);

      const r = data.result ?? data;
      const lhp = r.liveHttpProbes ?? {};
      const probes = Array.isArray(lhp.probes) ? lhp.probes : [];
      const wafBlocked =
        (lhp.wafMismatchCount ?? 0) > 0 ||
        probes.some((p) => p.category === "ai-search" && Boolean(p.wafBlocked));
      if (flags.failOnWafBlock && wafBlocked) {
        stderr.write("Gate failed: live WAF block or mismatch detected for AI bots\n");
        return 1;
      }
      return 0;
    }

    if (command === "llms") {
      const target = args[0];
      if (!target) {
        stderr.write("Usage: geoseotest llms <url> [options]\n");
        return 2;
      }
      const data = await runLlmsTxtCheck({ url: target, origin: flags.origin });
      if (flags.json) stdout.write(`${JSON.stringify(data, null, 2)}\n`);
      else if (flags.markdown) stdout.write(`${formatLlmsMarkdown(data)}\n`);
      else stdout.write(`${formatLlmsText(data, { color })}\n`);

      const r = data.result ?? data;
      if (flags.strict && !r.specCompliant) {
        stderr.write("Validation failed: /llms.txt is missing or not spec-compliant\n");
        return 1;
      }
      return 0;
    }

    if (command === "compare") {
      const [urlA, urlB] = args;
      if (!urlA || !urlB) {
        stderr.write("Usage: geoseotest compare <urlA> <urlB> [options]\n");
        return 2;
      }
      const data = await runCompare({
        urlA,
        urlB,
        save: flags.save,
        origin: flags.origin,
      });
      if (flags.json) stdout.write(`${JSON.stringify(data, null, 2)}\n`);
      else if (flags.markdown) stdout.write(`${formatCompareMarkdown(data, { origin: flags.origin })}\n`);
      else stdout.write(`${formatCompareText(data, { color, origin: flags.origin })}\n`);
      return 0;
    }

    stderr.write(`Unknown command '${command}'. Run 'geoseotest --help' for usage.\n`);
    return 2;
  } catch (err) {
    stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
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
  runCli(process.argv.slice(2)).then((code) => {
    if (typeof code === "number") process.exit(code);
  });
}
