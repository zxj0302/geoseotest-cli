#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  VERSION,
  countAiSearchWafBlocks,
  resolveOrigin,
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
  geoseotest <url> [options]             Shorthand for 'geoseotest audit <url>'
  geoseotest audit <url> [options]       Run 4-pillar GEO & SEO audit
  geoseotest bots <url> [options]        Inspect robots.txt (22 bots) + 5 live WAF probes
  geoseotest llms <url> [options]        Validate /llms.txt & /llms-full.txt
  geoseotest compare <urlA> <urlB>       Compare two URLs side by side
  geoseotest mcp                         Start stdio MCP server

Options:
  --min-score <0-100>   Exit 1 if score is below threshold (audit, bots, llms)
  --fail-on-error       Exit 1 if any diagnostic check fails (audit)
  --fail-on-waf-block   Exit 1 if live WAF blocks AI search bots (audit, bots)
  --strict              Exit 1 if /llms.txt is missing or non-compliant (llms)
  --save                Save shareable web report & SVG badge URL (audit, compare)
  --no-fresh            Allow cached audit results within 120s TTL (audit)
  --json                Output raw JSON response
  --markdown            Output GitHub-Flavored Markdown
  --origin <url>        Override API origin (default: https://geoseotest.com)
  -v, --version         Print version
  -h, --help            Show help
`;

const KNOWN_COMMANDS = new Set(["audit", "bots", "llms", "compare", "mcp", "help"]);
const URL_SHORTHAND_RE =
  /^(?:https?:\/\/.+|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::\d{1,5})?(?:[/:?#].*)?)$/i;

const ALLOWED_FLAGS_BY_COMMAND = {
  audit: new Set(["minScore", "failOnError", "failOnWafBlock", "save", "noFresh", "json", "markdown", "origin"]),
  bots: new Set(["minScore", "failOnWafBlock", "json", "markdown", "origin"]),
  llms: new Set(["minScore", "strict", "json", "markdown", "origin"]),
  compare: new Set(["save", "json", "markdown", "origin"]),
  mcp: new Set(["origin"]),
  help: new Set(),
};

function toFiniteScore(val) {
  if (val === undefined || val === null || val === "" || typeof val === "boolean") {
    return Number.NaN;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : Number.NaN;
}

const FLAG_NAMES = {
  minScore: "--min-score",
  failOnError: "--fail-on-error",
  failOnWafBlock: "--fail-on-waf-block",
  strict: "--strict",
  save: "--save",
  noFresh: "--no-fresh",
  json: "--json",
  markdown: "--markdown",
  origin: "--origin",
};

function validateCommandFlags(command, flags) {
  if (flags.json && flags.markdown) {
    return "Cannot combine --json and --markdown.";
  }
  const allowed = ALLOWED_FLAGS_BY_COMMAND[command];
  if (!allowed) return null;
  const active = [];
  if (flags.minScore !== null) active.push("minScore");
  if (flags.failOnError) active.push("failOnError");
  if (flags.failOnWafBlock) active.push("failOnWafBlock");
  if (flags.strict) active.push("strict");
  if (flags.save) active.push("save");
  if (!flags.fresh) active.push("noFresh");
  if (flags.json) active.push("json");
  if (flags.markdown) active.push("markdown");
  if (flags.origin !== undefined) active.push("origin");

  const unsupported = active.filter((k) => !allowed.has(k)).map((k) => FLAG_NAMES[k]);
  if (unsupported.length > 0) {
    return `Option ${unsupported.join(", ")} is not supported with '${command}'.`;
  }
  return null;
}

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
    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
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
      if (!trimmed || trimmed.startsWith("-") || !Number.isFinite(num) || num < 0 || num > 100) {
        throw new Error(`Invalid --min-score value: ${next ?? "(missing)"}`);
      }
      flags.minScore = num;
    } else if (arg.startsWith("--min-score=")) {
      const trimmed = arg.slice("--min-score=".length).trim();
      const num = Number(trimmed);
      if (!trimmed || trimmed.startsWith("-") || !Number.isFinite(num) || num < 0 || num > 100) {
        throw new Error(`Invalid --min-score value: ${arg}`);
      }
      flags.minScore = num;
    } else if (arg === "--origin") {
      const next = argv[++i];
      const trimmed = next === undefined ? "" : next.trim();
      if (!trimmed || trimmed.startsWith("-")) throw new Error("Missing value for --origin");
      flags.origin = trimmed;
    } else if (arg.startsWith("--origin=")) {
      const trimmed = arg.slice("--origin=".length).trim();
      if (!trimmed || trimmed.startsWith("-")) throw new Error("Missing value for --origin");
      flags.origin = trimmed;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  const rawCommand = positionals[0] || "";
  if (rawCommand && !KNOWN_COMMANDS.has(rawCommand) && URL_SHORTHAND_RE.test(rawCommand)) {
    return { command: "audit", args: positionals, flags };
  }
  return { command: rawCommand, args: positionals.slice(1), flags };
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
  if (flags.help) {
    stdout.write(HELP_TEXT);
    return 0;
  }
  if (!command || command === "help") {
    const helpFlagError = validateCommandFlags("help", flags);
    if (helpFlagError) {
      stderr.write(`${helpFlagError}\n`);
      return 2;
    }
    if (args.length > 0) {
      stderr.write(`Unexpected argument(s) for 'help': ${args.join(" ")}\n`);
      return 2;
    }
    stdout.write(HELP_TEXT);
    return 0;
  }

  const flagError = validateCommandFlags(command, flags);
  if (flagError) {
    stderr.write(`${flagError}\n`);
    return 2;
  }

  if (command === "mcp") {
    if (args.length > 0) {
      stderr.write(`Unexpected argument(s) for 'mcp': ${args.join(" ")}\n`);
      return 2;
    }
    try {
      const resolvedOrigin =
        flags.origin !== undefined ? resolveOrigin(flags.origin) : undefined;
      startMcpServer({
        origin: resolvedOrigin,
        input: io.input,
        output: io.output,
        stderr,
      });
      return null;
    } catch (err) {
      stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      return 2;
    }
  }

  try {
    if (command === "audit") {
      if (args.length > 1) {
        stderr.write(
          "Too many arguments for 'audit'. Use 'geoseotest compare <urlA> <urlB>' to compare two URLs.\n",
        );
        return 2;
      }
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
      const overall = toFiniteScore(r.scores?.overall);
      const checks = Array.isArray(r.checks)
        ? r.checks.filter((c) => c && typeof c === "object")
        : [];
      const failingCount = checks.filter((c) => c.status === "fail").length;
      const probeCheck = checks.find((c) => c.id === "ai-bot-http-probe");
      const probeSummary =
        r.evidence?.aiBotHttpProbes ??
        probeCheck?.evidence ?? {
          wafMismatchCount: 0,
        };
      const aiSearchWafBlocks = countAiSearchWafBlocks(probeSummary);

      const gateErrors = [];
      if (flags.minScore !== null && (!Number.isFinite(overall) || overall < flags.minScore)) {
        gateErrors.push(
          `Threshold failed: score ${Number.isFinite(overall) ? overall : "N/A"} < --min-score ${flags.minScore}`,
        );
      }
      if (flags.failOnError && failingCount > 0) {
        gateErrors.push(`Audit failed: ${failingCount} failing check(s)`);
      }
      if (flags.failOnWafBlock && aiSearchWafBlocks > 0) {
        gateErrors.push(
          `Gate failed: live WAF block or mismatch detected for ${aiSearchWafBlocks} AI search bot(s)`,
        );
      }
      if (gateErrors.length > 0) {
        for (const msg of gateErrors) stderr.write(`${msg}\n`);
        return 1;
      }
      return 0;
    }

    if (command === "bots") {
      if (args.length > 1) {
        stderr.write(`Unexpected extra argument(s) for 'bots': ${args.slice(1).join(" ")}\n`);
        return 2;
      }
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
      const botScore = toFiniteScore(r.summary?.score);
      const lhp = r.liveHttpProbes ?? data?.liveHttpProbes ?? {};
      const aiSearchWafBlocks = countAiSearchWafBlocks(lhp);
      const gateErrors = [];
      if (flags.minScore !== null && (!Number.isFinite(botScore) || botScore < flags.minScore)) {
        gateErrors.push(
          `Threshold failed: score ${Number.isFinite(botScore) ? botScore : "N/A"} < --min-score ${flags.minScore}`,
        );
      }
      if (flags.failOnWafBlock && aiSearchWafBlocks > 0) {
        gateErrors.push(
          `Gate failed: live WAF block or mismatch detected for ${aiSearchWafBlocks} AI search bot(s)`,
        );
      }
      if (gateErrors.length > 0) {
        for (const msg of gateErrors) stderr.write(`${msg}\n`);
        return 1;
      }
      return 0;
    }

    if (command === "llms") {
      if (args.length > 1) {
        stderr.write(`Unexpected extra argument(s) for 'llms': ${args.slice(1).join(" ")}\n`);
        return 2;
      }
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
      const llmsScore = toFiniteScore(r.score);
      const gateErrors = [];
      if (flags.minScore !== null && (!Number.isFinite(llmsScore) || llmsScore < flags.minScore)) {
        gateErrors.push(
          `Threshold failed: score ${Number.isFinite(llmsScore) ? llmsScore : "N/A"} < --min-score ${flags.minScore}`,
        );
      }
      if (flags.strict && !r.specCompliant) {
        gateErrors.push("Validation failed: /llms.txt is missing or not spec-compliant");
      }
      if (gateErrors.length > 0) {
        for (const msg of gateErrors) stderr.write(`${msg}\n`);
        return 1;
      }
      return 0;
    }

    if (command === "compare") {
      if (args.length > 2) {
        stderr.write(`Unexpected extra argument(s) for 'compare': ${args.slice(2).join(" ")}\n`);
        return 2;
      }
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
