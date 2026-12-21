import { createInterface } from "node:readline";
import {
  VERSION,
  runAiBotCheck,
  runAudit,
  runCompare,
  runLlmsTxtCheck,
} from "./client.mjs";
import {
  formatAuditMarkdown,
  formatBotsMarkdown,
  formatCompareMarkdown,
  formatLlmsMarkdown,
} from "./formatters.mjs";

export const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2024-11-05",
  "2025-03-26",
  "2025-06-18",
]);
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

export const TOOLS = [
  {
    name: "geoseotest_audit",
    description:
      "Run a full deterministic GEO & Technical SEO audit on a URL across HTTP/TTFB, 22 AI crawlers + 5 live WAF probes, /llms.txt, JSON-LD entity graphs, and passage citability.",
    annotations: {
      title: "GEO & Technical SEO Page Audit",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Target webpage URL (e.g. https://example.com).",
        },
        fresh: {
          type: "boolean",
          description: "Bypass the 120s cache for a fresh live fetch (default true).",
        },
        save: {
          type: "boolean",
          description: "Persist a shareable report and SVG badge link (default false).",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "geoseotest_check_ai_bots",
    description:
      "Inspect robots.txt RFC 9309 rules for 22 AI & search bots and run 5 live HTTP probes (OAI-SearchBot, PerplexityBot, Claude-SearchBot, GPTBot, Googlebot) to detect silent edge WAF 403/429 blocks.",
    annotations: {
      title: "AI Crawler robots.txt & Live WAF Probe",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Target site URL or robots.txt URL.",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "geoseotest_validate_llms_txt",
    description:
      "Validate a site's /llms.txt (and companion /llms-full.txt) against llmstxt.org conventions, checking H1/blockquote structure, link hygiene, and token count.",
    annotations: {
      title: "/llms.txt & /llms-full.txt Validator",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Target site root URL or direct /llms.txt URL.",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "geoseotest_compare",
    description:
      "Compare two URLs side by side across Overall, Technical SEO, AI Crawler Access, Structured Data, and Content Citability scores.",
    annotations: {
      title: "Side-by-Side Page GEO & SEO Comparison",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        urlA: { type: "string", description: "First URL (your page)." },
        urlB: { type: "string", description: "Second URL (competitor or baseline)." },
        save: {
          type: "boolean",
          description: "Persist a shareable comparison report URL (default false).",
        },
      },
      required: ["urlA", "urlB"],
    },
  },
];

function parseStrictBool(val, fieldName, fallback) {
  if (val === undefined) return fallback;
  if (typeof val === "boolean") return val;
  throw new Error(`Invalid boolean for '${fieldName}': expected true or false.`);
}

export async function handleMcpRequest(msg, options = {}) {
  if (
    !msg ||
    typeof msg !== "object" ||
    msg.jsonrpc !== "2.0" ||
    typeof msg.method !== "string" ||
    !msg.method.trim()
  ) {
    return {
      jsonrpc: "2.0",
      id: msg?.id ?? null,
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request." },
    };
  }

  // Notifications have no id and expect no response per JSON-RPC 2.0
  const isNotification = msg.id === undefined;
  const id = msg.id ?? null;

  try {
    switch (msg.method) {
      case "initialize": {
        if (isNotification) return null;
        const requestedVersion =
          msg.params && typeof msg.params === "object" && typeof msg.params.protocolVersion === "string"
            ? msg.params.protocolVersion.trim()
            : "";
        const negotiatedVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
          ? requestedVersion
          : DEFAULT_PROTOCOL_VERSION;
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: negotiatedVersion,
            capabilities: { tools: {} },
            serverInfo: {
              name: "geoseotest-mcp",
              version: VERSION,
            },
          },
        };
      }

      case "ping":
        if (isNotification) return null;
        return { jsonrpc: "2.0", id, result: {} };

      case "tools/list":
        if (isNotification) return null;
        return { jsonrpc: "2.0", id, result: { tools: TOOLS } };

      case "tools/call": {
        if (isNotification) return null;
        if (
          !msg.params ||
          typeof msg.params !== "object" ||
          Array.isArray(msg.params) ||
          typeof msg.params.name !== "string" ||
          !msg.params.name.trim()
        ) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "Invalid params: missing required tool 'name'." },
          };
        }
        if (
          msg.params.arguments !== undefined &&
          (typeof msg.params.arguments !== "object" ||
            msg.params.arguments === null ||
            Array.isArray(msg.params.arguments))
        ) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "Invalid params: 'arguments' must be an object." },
          };
        }
        const name = msg.params.name;
        const args = msg.params.arguments ?? {};
        const origin = options.origin;

        try {
          let text;
          if (name === "geoseotest_audit") {
            const fresh = parseStrictBool(args.fresh, "fresh", true);
            const save = parseStrictBool(args.save, "save", false);
            const data = await runAudit({
              url: args.url,
              fresh,
              save,
              origin,
            });
            text = formatAuditMarkdown(data, { origin });
          } else if (name === "geoseotest_check_ai_bots") {
            const data = await runAiBotCheck({ url: args.url, origin });
            text = formatBotsMarkdown(data);
          } else if (name === "geoseotest_validate_llms_txt") {
            const data = await runLlmsTxtCheck({ url: args.url, origin });
            text = formatLlmsMarkdown(data);
          } else if (name === "geoseotest_compare") {
            const save = parseStrictBool(args.save, "save", false);
            const data = await runCompare({
              urlA: args.urlA,
              urlB: args.urlB,
              save,
              origin,
            });
            text = formatCompareMarkdown(data, { origin });
          } else {
            return {
              jsonrpc: "2.0",
              id,
              error: { code: -32601, message: `Unknown tool: ${String(name)}` },
            };
          }

          return {
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text }],
              isError: false,
            },
          };
        } catch (err) {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: err instanceof Error ? err.message : String(err),
                },
              ],
              isError: true,
            },
          };
        }
      }

      default:
        if (isNotification) return null;
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${String(msg.method)}` },
        };
    }
  } catch (err) {
    if (isNotification) return null;
    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: -32603,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

export function startMcpServer(options = {}) {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const rl = createInterface({ input, crlfDelay: Infinity });

  const inFlight = new Set();
  let chain = Promise.resolve();
  let closed = false;
  let outputClosed = false;
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  const onOutputError = (err) => {
    outputClosed = true;
    if (err && (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED")) {
      rl.close();
      return;
    }
    stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  };

  if (typeof output.on === "function") {
    output.on("error", onOutputError);
  }

  const safeWrite = (payload) => {
    if (outputClosed || output.destroyed || output.writableEnded) return;
    try {
      output.write(payload);
    } catch (err) {
      onOutputError(err);
    }
  };

  const handleLine = async (line) => {
    if (outputClosed) return;
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      safeWrite(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        })}\n`,
      );
      return;
    }

    const res = await handleMcpRequest(parsed, options);
    if (res) {
      safeWrite(`${JSON.stringify(res)}\n`);
    }
  };

  rl.on("line", (line) => {
    const task = chain
      .then(() => handleLine(line))
      .catch((err) => {
        stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      })
      .finally(() => {
        inFlight.delete(task);
      });
    chain = task;
    inFlight.add(task);
  });

  rl.on("close", () => {
    if (closed) return;
    closed = true;
    Promise.allSettled([...inFlight]).finally(() => {
      if (typeof output.off === "function") {
        output.off("error", onOutputError);
      }
      resolveDone();
    });
  });

  return { rl, done };
}
