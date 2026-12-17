import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, before, describe, it } from "node:test";
import { runCli } from "../bin/geoseotest.mjs";
import { runAction } from "../src/action-runner.mjs";
import { normalizeUrl } from "../src/client.mjs";
import { handleMcpRequest, startMcpServer } from "../src/mcp-server.mjs";

const MOCK_AUDIT = {
  result: {
    url: "https://example.com/",
    finalUrl: "https://example.com/",
    scores: {
      overall: 84,
      technicalSeo: 95,
      aiCrawlerAccess: 100,
      structuredData: 75,
      contentCitability: 72,
    },
    evidence: {
      http: { status: 200, ttfbMs: 42 },
    },
    checks: [
      { id: "http-status", status: "pass", score: 100, detail: "HTTP 200 OK" },
      { id: "schema-graph", status: "warn", score: 75, detail: "Missing WebSite potentialAction" },
    ],
  },
  report: {
    id: "abc123def4567890",
    shareUrlEn: "/en/reports/abc123def4567890",
    shareUrlZh: "/zh/reports/abc123def4567890",
  },
};

const MOCK_ROBOTS_WAF_BLOCK = {
  result: {
    url: "https://blocked.example/robots.txt",
    found: true,
    status: 200,
    summary: {
      aiSearchAllowed: 9,
      aiSearchTotal: 9,
      aiTrainingAllowed: 11,
      aiTrainingTotal: 11,
      searchAllowed: 2,
      searchTotal: 2,
      score: 100,
    },
    liveHttpProbes: {
      targetUrl: "https://blocked.example/",
      aiSearchHttpAllowed: 2,
      aiSearchHttpTotal: 3,
      wafMismatchCount: 1,
      wafDetected: "Cloudflare WAF",
      probes: [
        {
          bot: "OAI-SearchBot",
          category: "ai-search",
          status: 403,
          ok: false,
          wafBlocked: true,
          wafProvider: "Cloudflare",
          robotsAllowed: true,
          discrepancy: "robots_allowed_but_http_blocked",
        },
        {
          bot: "PerplexityBot",
          category: "ai-search",
          status: 200,
          ok: true,
          wafBlocked: false,
          wafProvider: null,
          robotsAllowed: true,
          discrepancy: "none",
        },
      ],
    },
  },
};

const MOCK_LLMS = {
  result: {
    url: "https://example.com/llms.txt",
    found: true,
    status: 200,
    specCompliant: false,
    score: 65,
    links: [{ title: "Docs", url: "https://example.com/docs" }],
    estimatedTokens: 120,
    llmsFullTxt: { found: false },
    issues: [{ severity: "warn", en: "Missing blockquote summary after H1." }],
  },
};

const MOCK_COMPARE = {
  result: {
    urlA: "https://example.com/",
    urlB: "https://competitor.example/",
    auditA: { scores: { overall: 84, technicalSeo: 95, aiCrawlerAccess: 100, structuredData: 75, contentCitability: 72 } },
    auditB: { scores: { overall: 70, technicalSeo: 80, aiCrawlerAccess: 80, structuredData: 60, contentCitability: 65 } },
    deltas: { overall: 14, technicalSeo: 15, aiCrawlerAccess: 20, structuredData: 15, contentCitability: 7 },
    dimensionWinners: { overall: "A", technicalSeo: "A", aiCrawlerAccess: "A", structuredData: "A", contentCitability: "A" },
  },
};

function makeBufferStream() {
  let out = "";
  return {
    isTTY: false,
    write(chunk) {
      out += String(chunk);
    },
    text() {
      return out;
    },
  };
}

describe("geoseotest-cli unit & integration tests", () => {
  let server;
  let origin;

  before(async () => {
    server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : {};

      if (body.url === "https://rate-limit.example/" || body.url === "https://rate-limit.example") {
        res.writeHead(429, { "content-type": "application/json", "retry-after": "12" });
        res.end(JSON.stringify({ error: "Too many requests" }));
        return;
      }

      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/api/audit") {
        res.end(JSON.stringify(MOCK_AUDIT));
      } else if (req.url === "/api/tools/robots-txt") {
        res.end(JSON.stringify(MOCK_ROBOTS_WAF_BLOCK));
      } else if (req.url === "/api/tools/llms-txt") {
        res.end(JSON.stringify(MOCK_LLMS));
      } else if (req.url === "/api/compare") {
        res.end(JSON.stringify(MOCK_COMPARE));
      } else {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Not found" }));
      }
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    origin = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("normalizes bare domains and validates protocols", () => {
    assert.equal(normalizeUrl("example.com"), "https://example.com/");
    assert.equal(normalizeUrl("http://example.com/docs"), "http://example.com/docs");
    assert.throws(() => normalizeUrl("ftp://example.com"), /Unsupported URL protocol/);
  });

  it("runs CLI audit with score thresholds, report links, and markdown/json modes", async () => {
    const out1 = makeBufferStream();
    const err1 = makeBufferStream();
    const code1 = await runCli(["audit", "example.com", "--min-score", "80", "--save", "--origin", origin], {
      stdout: out1,
      stderr: err1,
      color: false,
    });
    assert.equal(code1, 0);
    assert.match(out1.text(), /Overall:\s+84\/100/);
    assert.match(out1.text(), /\/en\/reports\/abc123def4567890/);
    assert.match(out1.text(), /\/api\/badge\/abc123def4567890\.svg/);

    const outFail = makeBufferStream();
    const errFail = makeBufferStream();
    const codeFail = await runCli(["audit", "example.com", "--min-score", "90", "--origin", origin], {
      stdout: outFail,
      stderr: errFail,
      color: false,
    });
    assert.equal(codeFail, 1);
    assert.match(errFail.text(), /Threshold failed/);

    const outJson = makeBufferStream();
    const codeJson = await runCli(["audit", "example.com", "--json", "--origin", origin], {
      stdout: outJson,
      stderr: makeBufferStream(),
    });
    assert.equal(codeJson, 0);
    assert.equal(JSON.parse(outJson.text()).result.scores.overall, 84);
  });

  it("detects live WAF blocks in bots command and enforces --fail-on-waf-block", async () => {
    const out = makeBufferStream();
    const err = makeBufferStream();
    const code = await runCli(["bots", "blocked.example", "--fail-on-waf-block", "--origin", origin], {
      stdout: out,
      stderr: err,
      color: false,
    });
    assert.equal(code, 1);
    assert.match(out.text(), /OAI-SearchBot/);
    assert.match(out.text(), /WAF BLOCKED: Cloudflare/);
    assert.match(err.text(), /live WAF block/);
  });

  it("enforces --strict on llms command and formats compare command", async () => {
    const llmsCode = await runCli(["llms", "example.com", "--strict", "--origin", origin], {
      stdout: makeBufferStream(),
      stderr: makeBufferStream(),
      color: false,
    });
    assert.equal(llmsCode, 1);

    const cmpOut = makeBufferStream();
    const cmpCode = await runCli(["compare", "example.com", "competitor.example", "--markdown", "--origin", origin], {
      stdout: cmpOut,
      stderr: makeBufferStream(),
      color: false,
    });
    assert.equal(cmpCode, 0);
    assert.match(cmpOut.text(), /\| Overall \| 84 \| 70 \| \+14 \| A \|/);
  });

  it("reports HTTP 429 rate-limit errors cleanly with exit code 2", async () => {
    const err = makeBufferStream();
    const code = await runCli(["audit", "rate-limit.example", "--origin", origin], {
      stdout: makeBufferStream(),
      stderr: err,
      color: false,
    });
    assert.equal(code, 2);
    assert.match(err.text(), /HTTP 429.*Retry after 12s/);
  });

  it("handles MCP JSON-RPC initialize, tools/list, tools/call, and stdio stream", async () => {
    const initRes = await handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize" }, { origin });
    assert.equal(initRes.result.serverInfo.name, "geoseotest-mcp");

    const listRes = await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { origin });
    assert.equal(listRes.result.tools.length, 4);

    const auditRes = await handleMcpRequest(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "geoseotest_audit", arguments: { url: "example.com", save: true } } },
      { origin },
    );
    assert.equal(auditRes.result.isError, false);
    assert.match(auditRes.result.content[0].text, /\*\*84\/100\*\*/);

    const botsRes = await handleMcpRequest(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "geoseotest_check_ai_bots", arguments: { url: "blocked.example" } } },
      { origin },
    );
    assert.match(botsRes.result.content[0].text, /Silent WAF Mismatches:\*\* \*\*1\*\*/);

    // End-to-end stdio stream test
    const input = new PassThrough();
    const output = new PassThrough();
    const lines = [];
    output.on("data", (chunk) => lines.push(chunk.toString("utf8")));
    const { done } = startMcpServer({ input, output, origin });
    input.write('{"jsonrpc":"2.0","id":10,"method":"ping"}\n');
    input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    input.write('{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"geoseotest_validate_llms_txt","arguments":{"url":"example.com"}}}\n');
    input.end();
    await done;
    const joined = lines.join("");
    assert.match(joined, /"id":10,"result":\{\}/);
    assert.match(joined, /"id":11,"result":/);
  });

  it("writes GITHUB_OUTPUT and GITHUB_STEP_SUMMARY in action-runner", async () => {
    const dir = mkdtempSync(join(tmpdir(), "geoseo-action-"));
    const outFile = join(dir, "github_output.txt");
    const summaryFile = join(dir, "github_summary.md");
    try {
      const code = await runAction({
        INPUT_URL: "https://example.com/",
        INPUT_COMMAND: "audit",
        INPUT_MIN_SCORE: "80",
        INPUT_FAIL_ON_ERROR: "true",
        INPUT_SAVE_REPORT: "true",
        INPUT_FRESH: "true",
        INPUT_ORIGIN: origin,
        GITHUB_OUTPUT: outFile,
        GITHUB_STEP_SUMMARY: summaryFile,
      });
      assert.equal(code, 0);
      const outputs = readFileSync(outFile, "utf8");
      const summary = readFileSync(summaryFile, "utf8");
      assert.match(outputs, /overall-score=84/);
      assert.match(outputs, /badge-url=.*\/api\/badge\/abc123def4567890\.svg/);
      assert.match(summary, /GeoSeoTest Audit/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("executes CLI cleanly when invoked via symlink (npx / npm global bin)", () => {
    const dir = mkdtempSync(join(tmpdir(), "geoseo-sym-"));
    const linkPath = join(dir, "geoseotest-cli");
    try {
      symlinkSync(new URL("../bin/geoseotest.mjs", import.meta.url).pathname, linkPath);
      const out = execFileSync(process.execPath, [linkPath, "--version"], { encoding: "utf8" });
      assert.match(out.trim(), /^\d+\.\d+\.\d+$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
