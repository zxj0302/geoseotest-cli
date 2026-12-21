import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, before, describe, it } from "node:test";
import { runCli } from "../bin/geoseotest.mjs";
import { runMcpCli } from "../bin/geoseotest-mcp.mjs";
import { runAction } from "../src/action-runner.mjs";
import {
  VERSION,
  countAiSearchWafBlocks,
  normalizeUrl,
  resolveOrigin,
} from "../src/client.mjs";
import {
  extractReportLinks,
  formatAuditMarkdown,
  formatAuditText,
  formatBotsMarkdown,
  formatBotsText,
  formatCompareMarkdown,
  formatCompareText,
  formatLlmsMarkdown,
  formatLlmsText,
} from "../src/formatters.mjs";
import { handleMcpRequest, startMcpServer } from "../src/mcp-server.mjs";

const MOCK_AUDIT = {
  result: {
    kind: "audit",
    url: "https://example.com/",
    finalUrl: "https://example.com/",
    scores: {
      overall: 84,
      technicalSeo: 95,
      aiCrawlerAccess: 82,
      structuredData: 75,
      contentCitability: 80,
    },
    evidence: {
      http: { status: 200, ttfbMs: 42 },
      aiBotHttpProbes: {
        targetUrl: "https://example.com/",
        probedAt: "2026-12-17T12:00:00.000Z",
        aiSearchHttpAllowed: 2,
        aiSearchHttpTotal: 3,
        wafMismatchCount: 1,
        wafDetected: true,
        probes: [
          {
            bot: "OAI-SearchBot",
            category: "ai-search",
            status: 403,
            ok: false,
            wafBlocked: true,
            wafProvider: "Cloudflare WAF",
            robotsAllowed: true,
            discrepancy: "waf-blocked-despite-robots-allow",
          },
        ],
      },
    },
    checks: [
      { id: "http-status", status: "pass", score: 100, detail: "HTTP 200 OK" },
      { id: "json-ld-entities", status: "warn", score: 75, detail: "Missing WebSite potentialAction" },
      {
        id: "ai-bot-http-probe",
        status: "warn",
        score: 67,
        detail: "1 AI search bot blocked by WAF despite robots.txt allow",
        evidence: { wafMismatchCount: 1 },
      },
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
      probedAt: "2026-12-17T12:00:00.000Z",
      aiSearchHttpAllowed: 1,
      aiSearchHttpTotal: 3,
      wafMismatchCount: 1,
      wafDetected: true,
      probes: [
        {
          bot: "OAI-SearchBot",
          category: "ai-search",
          status: 403,
          ok: false,
          wafBlocked: true,
          wafProvider: "Cloudflare WAF",
          robotsAllowed: true,
          discrepancy: "waf-blocked-despite-robots-allow",
        },
        {
          bot: "PerplexityBot",
          category: "ai-search",
          status: 0,
          ok: false,
          wafBlocked: false,
          wafProvider: null,
          robotsAllowed: null,
          discrepancy: "none",
          error: "timeout",
        },
        {
          bot: "GPTBot",
          category: "ai-training",
          status: 403,
          ok: false,
          wafBlocked: true,
          wafProvider: "Cloudflare WAF",
          robotsAllowed: false,
          discrepancy: "none",
        },
      ],
    },
  },
};

const MOCK_ROBOTS_TRAINING_ONLY_BLOCK = {
  result: {
    url: "https://training-only.example/robots.txt",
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
      targetUrl: "https://training-only.example/",
      probedAt: "2026-12-17T12:00:00.000Z",
      aiSearchHttpAllowed: 3,
      aiSearchHttpTotal: 3,
      wafMismatchCount: 1,
      wafDetected: true,
      probes: [
        {
          bot: "OAI-SearchBot",
          category: "ai-search",
          status: 200,
          ok: true,
          wafBlocked: false,
          wafProvider: null,
          robotsAllowed: true,
          discrepancy: "none",
        },
        {
          bot: "GPTBot",
          category: "ai-training",
          status: 403,
          ok: false,
          wafBlocked: true,
          wafProvider: "Cloudflare WAF",
          robotsAllowed: true,
          discrepancy: "waf-blocked-despite-robots-allow",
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
    llmsFullTxt: {
      url: "https://example.com/llms-full.txt",
      found: true,
      status: 200,
      byteLength: 15360,
    },
    issues: [
      {
        code: "MISSING_BLOCKQUOTE",
        en: "Missing blockquote summary after H1.",
        zh: "H1 标题后缺少摘要引用块。",
      },
    ],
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
  let recordedRequests = [];

  before(async () => {
    server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : {};
      recordedRequests.push({ path: req.url, body });

      if (body.url === "https://rate-limit.example/" || body.url === "https://rate-limit.example") {
        res.writeHead(429, { "content-type": "application/json", "retry-after": "12" });
        res.end(JSON.stringify({ error: "Too many requests" }));
        return;
      }

      if (body.url === "https://bad-input.example/") {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Validation failed", code: "VALIDATION_ERROR", details: { url: "Invalid URL" } }));
        return;
      }

      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/api/audit") {
        if (body.url === "https://training-only.example/") {
          res.end(
            JSON.stringify({
              ...MOCK_AUDIT,
              result: {
                ...MOCK_AUDIT.result,
                evidence: {
                  ...MOCK_AUDIT.result.evidence,
                  aiBotHttpProbes: MOCK_ROBOTS_TRAINING_ONLY_BLOCK.result.liveHttpProbes,
                },
              },
            }),
          );
          return;
        }
        if (body.url === "https://nan-score.example/") {
          res.end(
            JSON.stringify({
              result: {
                ...MOCK_AUDIT.result,
                scores: { ...MOCK_AUDIT.result.scores, overall: "not-a-number" },
              },
            }),
          );
          return;
        }
        if (body.url === "https://failing-audit.example/") {
          res.end(
            JSON.stringify({
              result: {
                ...MOCK_AUDIT.result,
                scores: { ...MOCK_AUDIT.result.scores, overall: 50 },
                checks: [
                  ...MOCK_AUDIT.result.checks,
                  { id: "http-status", status: "fail", score: 0, detail: "HTTP 500" },
                ],
              },
            }),
          );
          return;
        }
        if (body.url === "https://probe-check-only.example/") {
          res.end(
            JSON.stringify({
              result: {
                ...MOCK_AUDIT.result,
                evidence: { http: { status: 200, ttfbMs: 42 } },
                checks: [
                  {
                    id: "ai-bot-http-probe",
                    status: "warn",
                    score: 85,
                    detail: "Training bot mismatch only",
                    evidence: MOCK_ROBOTS_TRAINING_ONLY_BLOCK.result.liveHttpProbes,
                  },
                ],
              },
            }),
          );
          return;
        }
        res.end(JSON.stringify(MOCK_AUDIT));
      } else if (req.url === "/api/tools/robots-txt") {
        assert.equal(body.action, "analyze");
        const payload =
          body.url === "https://training-only.example/"
            ? MOCK_ROBOTS_TRAINING_ONLY_BLOCK
            : body.url === "https://blocked-robots-list.example/"
              ? {
                  ...MOCK_ROBOTS_WAF_BLOCK,
                  result: {
                    ...MOCK_ROBOTS_WAF_BLOCK.result,
                    url: "https://blocked-robots-list.example/robots.txt",
                    summary: {
                      ...MOCK_ROBOTS_WAF_BLOCK.result.summary,
                      aiSearchAllowed: 8,
                      aiTrainingAllowed: 9,
                      score: 70,
                    },
                    bots: [
                      { bot: "OAI-SearchBot", category: "ai-search", allowed: true },
                      { bot: "PerplexityBot", category: "ai-search", allowed: false },
                      { bot: "ClaudeBot", category: "ai-training", allowed: false },
                      { bot: "Bytespider", category: "ai-training", allowed: false },
                      { bot: "Googlebot", category: "search", allowed: true },
                    ],
                  },
                }
              : body.url === "https://low-score-bots.example/"
                ? {
                    ...MOCK_ROBOTS_WAF_BLOCK,
                    result: {
                      ...MOCK_ROBOTS_WAF_BLOCK.result,
                      url: "https://low-score-bots.example/robots.txt",
                      summary: { ...MOCK_ROBOTS_WAF_BLOCK.result.summary, score: 60 },
                      liveHttpProbes: {
                        targetUrl: "https://low-score-bots.example/",
                        probedAt: "2026-12-17T12:00:00.000Z",
                        aiSearchHttpAllowed: 3,
                        aiSearchHttpTotal: 3,
                        wafMismatchCount: 0,
                        wafDetected: false,
                        probes: [],
                      },
                    },
                  }
                : body.url === "https://top-level-probes.example/"
                  ? {
                      result: {
                        url: "https://top-level-probes.example/robots.txt",
                        found: true,
                        status: 200,
                        summary: { ...MOCK_ROBOTS_WAF_BLOCK.result.summary, score: 85 },
                      },
                      liveHttpProbes: MOCK_ROBOTS_WAF_BLOCK.result.liveHttpProbes,
                    }
                : body.url === "https://nan-bots.example/"
                  ? {
                      ...MOCK_ROBOTS_WAF_BLOCK,
                      result: {
                        ...MOCK_ROBOTS_WAF_BLOCK.result,
                        summary: { ...MOCK_ROBOTS_WAF_BLOCK.result.summary, score: null },
                      },
                    }
                  : MOCK_ROBOTS_WAF_BLOCK;
        res.end(JSON.stringify(payload));
      } else if (req.url === "/api/tools/llms-txt") {
        assert.equal(body.action, "validate");
        if (body.url === "https://nan-llms.example/") {
          res.end(JSON.stringify({ result: { ...MOCK_LLMS.result, score: "NaN" } }));
          return;
        }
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

  it("normalizes bare domains and validates origin/protocol edge cases", () => {
    assert.equal(normalizeUrl("example.com"), "https://example.com/");
    assert.equal(normalizeUrl("http://example.com/docs"), "http://example.com/docs");
    assert.throws(() => normalizeUrl("ftp://example.com"), /Unsupported URL protocol/);
    assert.throws(() => normalizeUrl("javascript:alert(1)"), /Unsupported URL protocol/);
    assert.throws(() => normalizeUrl("https://user:pass@example.com/"), /embedded credentials/);

    const prevEnv = process.env.GEOSEOTEST_ORIGIN;
    try {
      process.env.GEOSEOTEST_ORIGIN = "   ";
      assert.equal(resolveOrigin(undefined), "https://geoseotest.com");
      assert.throws(() => resolveOrigin("ftp://bad.example"), /Unsupported origin protocol/);
      assert.throws(() => resolveOrigin("javascript:alert(1)"), /Unsupported origin protocol/);
      assert.throws(() => resolveOrigin("https://u:p@bad.example"), /embedded credentials/);
    } finally {
      if (prevEnv === undefined) delete process.env.GEOSEOTEST_ORIGIN;
      else process.env.GEOSEOTEST_ORIGIN = prevEnv;
    }
  });

  it("rejects empty --min-score and --origin flags instead of silently coercing", async () => {
    for (const badArgs of [
      ["audit", "example.com", "--min-score="],
      ["audit", "example.com", "--min-score", "   "],
      ["audit", "example.com", "--origin="],
      ["audit", "example.com", "--origin", "   "],
    ]) {
      const err = makeBufferStream();
      const code = await runCli(badArgs, { stdout: makeBufferStream(), stderr: err, color: false });
      assert.equal(code, 2, `Expected exit 2 for ${badArgs.join(" ")}`);
    }
  });

  it("runs CLI audit with score thresholds, report links, and markdown/json modes", async () => {
    recordedRequests = [];
    const out1 = makeBufferStream();
    const err1 = makeBufferStream();
    const code1 = await runCli(["audit", "example.com", "--min-score", "80", "--save", "--origin", origin], {
      stdout: out1,
      stderr: err1,
      color: false,
    });
    assert.equal(code1, 0);
    assert.deepEqual(recordedRequests[0], {
      path: "/api/audit",
      body: { url: "https://example.com/", fresh: true, save: true },
    });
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

  it("formats failed/null probes cleanly and enforces --fail-on-waf-block", async () => {
    const out = makeBufferStream();
    const err = makeBufferStream();
    const code = await runCli(["bots", "blocked.example", "--fail-on-waf-block", "--origin", origin], {
      stdout: out,
      stderr: err,
      color: false,
    });
    assert.equal(code, 1);
    assert.match(out.text(), /OAI-SearchBot/);
    assert.match(out.text(), /WAF BLOCKED: Cloudflare WAF/);
    assert.match(out.text(), /PerplexityBot\s+robots=unknown\s+live=ERR/);
    assert.doesNotMatch(out.text(), /HTTP 0/);
    assert.match(err.text(), /live WAF block/);

    const mdOut = makeBufferStream();
    await runCli(["bots", "blocked.example", "--markdown", "--origin", origin], {
      stdout: mdOut,
      stderr: makeBufferStream(),
      color: false,
    });
    assert.match(mdOut.text(), /\| `PerplexityBot` \| ai-search \| Unknown \| `ERR` \|/);

    const emptyProbes = { result: { url: "https://empty.example/robots.txt", found: false, status: 404, summary: {} } };
    assert.match(formatBotsText(emptyProbes, { color: false }), /Live HTTP Probes: N\/A/);
    assert.match(formatBotsMarkdown(emptyProbes), /Silent WAF Mismatches:\*\* N\/A/);

    // M1: ai-training-only WAF mismatch must not fail ai-search WAF gate
    const trainOnlyCode = await runCli(["bots", "training-only.example", "--fail-on-waf-block", "--origin", origin], {
      stdout: makeBufferStream(),
      stderr: makeBufferStream(),
      color: false,
    });
    assert.equal(trainOnlyCode, 0);
  });

  it("formats llms issues with real LocalizedIssue code and llmsFullTxt byteLength", async () => {
    const out = makeBufferStream();
    const llmsCode = await runCli(["llms", "example.com", "--strict", "--origin", origin], {
      stdout: out,
      stderr: makeBufferStream(),
      color: false,
    });
    assert.equal(llmsCode, 1);
    assert.match(out.text(), /\/llms-full\.txt: found \(15\.0 KB\)/);
    assert.match(out.text(), /\[MISSING_BLOCKQUOTE\] Missing blockquote summary after H1\./);

    const cmpOut = makeBufferStream();
    const cmpCode = await runCli(["compare", "example.com", "competitor.example", "--markdown", "--origin", origin], {
      stdout: cmpOut,
      stderr: makeBufferStream(),
      color: false,
    });
    assert.equal(cmpCode, 0);
    assert.match(cmpOut.text(), /\| Overall \| 84 \| 70 \| \+14 \| A \|/);
  });

  it("surfaces 429 retry hints and 400 validation details with exit code 2", async () => {
    const err429 = makeBufferStream();
    const code429 = await runCli(["audit", "rate-limit.example", "--origin", origin], {
      stdout: makeBufferStream(),
      stderr: err429,
      color: false,
    });
    assert.equal(code429, 2);
    assert.match(err429.text(), /HTTP 429.*Retry after 12s/);

    const err400 = makeBufferStream();
    const code400 = await runCli(["audit", "bad-input.example", "--origin", origin], {
      stdout: makeBufferStream(),
      stderr: err400,
      color: false,
    });
    assert.equal(code400, 2);
    assert.match(err400.text(), /HTTP 400.*Invalid URL/);
  });

  it("handles MCP JSON-RPC validation, notifications, strict booleans, and stdio stream", async () => {
    const missingMethod = await handleMcpRequest({ jsonrpc: "2.0", id: 99 }, { origin });
    assert.equal(missingMethod.error.code, -32600);

    const notifReply = await handleMcpRequest({ jsonrpc: "2.0", method: "ping" }, { origin });
    assert.equal(notifReply, null);

    const badBool = await handleMcpRequest(
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "geoseotest_audit", arguments: { url: "example.com", fresh: "false" } } },
      { origin },
    );
    assert.equal(badBool.result.isError, true);
    assert.match(badBool.result.content[0].text, /Invalid boolean/);

    const initDefault = await handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize" }, { origin });
    assert.equal(initDefault.result.protocolVersion, "2025-03-26");

    const initLegacy = await handleMcpRequest(
      { jsonrpc: "2.0", id: 101, method: "initialize", params: { protocolVersion: "2024-11-05" } },
      { origin },
    );
    assert.equal(initLegacy.result.protocolVersion, "2024-11-05");

    const listRes = await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { origin });
    assert.equal(listRes.result.tools.length, 4);
    for (const tool of listRes.result.tools) {
      assert.equal(typeof tool.annotations?.readOnlyHint, "boolean", `${tool.name} readOnlyHint`);
      assert.equal(typeof tool.annotations?.destructiveHint, "boolean", `${tool.name} destructiveHint`);
      assert.equal(typeof tool.annotations?.idempotentHint, "boolean", `${tool.name} idempotentHint`);
      assert.equal(typeof tool.annotations?.openWorldHint, "boolean", `${tool.name} openWorldHint`);
      assert.equal(tool.annotations.destructiveHint, false, `${tool.name} non-destructive`);
      assert.equal(tool.annotations.openWorldHint, true, `${tool.name} open-world`);
    }
    const byName = Object.fromEntries(listRes.result.tools.map((t) => [t.name, t]));
    assert.equal(byName.geoseotest_check_ai_bots.annotations.readOnlyHint, true);
    assert.equal(byName.geoseotest_check_ai_bots.annotations.idempotentHint, true);
    assert.equal(byName.geoseotest_validate_llms_txt.annotations.readOnlyHint, true);
    assert.equal(byName.geoseotest_validate_llms_txt.annotations.idempotentHint, true);
    assert.equal(byName.geoseotest_audit.annotations.readOnlyHint, false);
    assert.equal(byName.geoseotest_compare.annotations.readOnlyHint, false);

    const botsRes = await handleMcpRequest(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "geoseotest_check_ai_bots", arguments: { url: "blocked.example" } } },
      { origin },
    );
    assert.match(botsRes.result.content[0].text, /Silent WAF Mismatches:\*\* \*\*1\*\*/);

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

  it("reports real waf-mismatches and enforces fail-on-waf-block + min-score validation in action-runner", async () => {
    const dir = mkdtempSync(join(tmpdir(), "geoseo-action-"));
    const outFile = join(dir, "github_output.txt");
    const summaryFile = join(dir, "github_summary.md");
    try {
      const passCode = await runAction({
        INPUT_URL: "https://example.com/",
        INPUT_COMMAND: "audit",
        INPUT_MIN_SCORE: "80",
        INPUT_FAIL_ON_ERROR: "true",
        INPUT_FAIL_ON_WAF_BLOCK: "false",
        INPUT_SAVE_REPORT: "true",
        INPUT_FRESH: "true",
        INPUT_ORIGIN: origin,
        GITHUB_OUTPUT: outFile,
        GITHUB_STEP_SUMMARY: summaryFile,
      });
      assert.equal(passCode, 0);
      const outputs = readFileSync(outFile, "utf8");
      assert.match(outputs, /overall-score=84/);
      assert.match(outputs, /waf-mismatches=1/);
      assert.match(outputs, /badge-url=.*\/api\/badge\/abc123def4567890\.svg/);

      const wafFailCode = await runAction({
        INPUT_URL: "https://example.com/",
        INPUT_COMMAND: "audit",
        INPUT_FAIL_ON_WAF_BLOCK: "true",
        INPUT_ORIGIN: origin,
      });
      assert.equal(wafFailCode, 1);

      const botsFailCode = await runAction({
        INPUT_URL: "https://blocked.example/",
        INPUT_COMMAND: "bots",
        INPUT_FAIL_ON_WAF_BLOCK: "true",
        INPUT_ORIGIN: origin,
      });
      assert.equal(botsFailCode, 1);

      const llmsFailCode = await runAction({
        INPUT_URL: "https://example.com/",
        INPUT_COMMAND: "llms",
        INPUT_FAIL_ON_ERROR: "true",
        INPUT_ORIGIN: origin,
      });
      assert.equal(llmsFailCode, 1);

      await assert.rejects(
        () =>
          runAction({
            INPUT_URL: "https://example.com/",
            INPUT_COMMAND: "audit",
            INPUT_MIN_SCORE: "abc",
            INPUT_ORIGIN: origin,
          }),
        /Invalid min-score value/,
      );

      // M1: ai-training-only WAF mismatch must not fail fail-on-waf-block in audit or bots
      const trainAuditPass = await runAction({
        INPUT_URL: "https://training-only.example/",
        INPUT_COMMAND: "audit",
        INPUT_FAIL_ON_WAF_BLOCK: "true",
        INPUT_ORIGIN: origin,
      });
      assert.equal(trainAuditPass, 0);

      const trainBotsPass = await runAction({
        INPUT_URL: "https://training-only.example/",
        INPUT_COMMAND: "bots",
        INPUT_FAIL_ON_WAF_BLOCK: "true",
        INPUT_ORIGIN: origin,
      });
      assert.equal(trainBotsPass, 0);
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

  it("keeps VERSION synced with package.json, supports URL shorthand, audit --fail-on-waf-block, bots/llms --min-score, strict flag conflicts, Markdown escaping, and MCP bin flags", async () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    );
    assert.equal(VERSION, pkg.version);

    // Shorthand URL & bare domain map to audit
    for (const target of ["example.com", "https://example.com"]) {
      const out = makeBufferStream();
      const code = await runCli([target, "--origin", origin], {
        stdout: out,
        stderr: makeBufferStream(),
        color: false,
      });
      assert.equal(code, 0);
      assert.match(out.text(), /Overall:\s+84\/100/);
    }

    // audit --fail-on-waf-block enforces ai-search WAF gate in CLI just like GitHub Action
    const wafFailErr = makeBufferStream();
    const wafFailCode = await runCli(["audit", "example.com", "--fail-on-waf-block", "--origin", origin], {
      stdout: makeBufferStream(),
      stderr: wafFailErr,
      color: false,
    });
    assert.equal(wafFailCode, 1);
    assert.match(wafFailErr.text(), /live WAF block/);

    const trainOnlyAuditPass = await runCli(
      ["audit", "training-only.example", "--fail-on-waf-block", "--origin", origin],
      { stdout: makeBufferStream(), stderr: makeBufferStream(), color: false },
    );
    assert.equal(trainOnlyAuditPass, 0);

    // bots/llms --min-score in CLI and runAction
    const llmsFailCli = await runCli(["llms", "example.com", "--min-score", "80", "--origin", origin], {
      stdout: makeBufferStream(),
      stderr: makeBufferStream(),
      color: false,
    });
    assert.equal(llmsFailCli, 1);

    const botsPassCli = await runCli(["bots", "blocked.example", "--min-score", "80", "--origin", origin], {
      stdout: makeBufferStream(),
      stderr: makeBufferStream(),
      color: false,
    });
    assert.equal(botsPassCli, 0);

    const botsFailCli = await runCli(["bots", "low-score-bots.example", "--min-score", "80", "--origin", origin], {
      stdout: makeBufferStream(),
      stderr: makeBufferStream(),
      color: false,
    });
    assert.equal(botsFailCli, 1);

    const llmsFailAction = await runAction({
      INPUT_URL: "https://example.com/",
      INPUT_COMMAND: "llms",
      INPUT_MIN_SCORE: "80",
      INPUT_ORIGIN: origin,
    });
    assert.equal(llmsFailAction, 1);

    const botsFailAction = await runAction({
      INPUT_URL: "https://low-score-bots.example/",
      INPUT_COMMAND: "bots",
      INPUT_MIN_SCORE: "80",
      INPUT_ORIGIN: origin,
    });
    assert.equal(botsFailAction, 1);

    // Conflicting, mismatched, and extra positional arguments fail fast with exit code 2
    for (const badFlags of [
      ["audit", "example.com", "--json", "--markdown"],
      ["audit", "example.com", "--strict"],
      ["bots", "example.com", "--strict"],
      ["llms", "example.com", "--fail-on-waf-block"],
      ["compare", "example.com", "competitor.example", "--min-score", "80"],
      ["mcp", "--json"],
      ["mcp", "--origin", "javascript:alert(1)"],
      ["mcp", "extra"],
      ["https://example.com", "https://other.com"],
      ["audit", "https://example.com", "https://other.com"],
      ["bots", "https://example.com", "extra"],
      ["llms", "https://example.com", "extra"],
      ["compare", "a.example", "b.example", "c.example"],
    ]) {
      const err = makeBufferStream();
      const code = await runCli(badFlags, {
        stdout: makeBufferStream(),
        stderr: err,
        color: false,
      });
      assert.equal(code, 2, `Expected exit 2 for ${badFlags.join(" ")}`);
    }

    // Markdown pipe escaping is scoped to table cells; headings keep verbatim pipes
    const auditMd = formatAuditMarkdown({
      result: {
        url: "https://ex|ample.com\npath`quote",
        scores: { overall: 50, technicalSeo: 50, aiCrawlerAccess: 50, structuredData: 50, contentCitability: 50 },
        checks: [{ id: "check-x", status: "fail", score: 0, detail: "line1\nline2 | pipe" }],
      },
    });
    assert.match(auditMd, /`https:\/\/ex\|ample\.com pathquote`/);
    assert.doesNotMatch(auditMd, /ex\\\|ample/);
    assert.match(auditMd, /line1 line2 \| pipe/);

    const botsMd = formatBotsMarkdown({
      result: {
        url: "https://example.com/robots.txt",
        found: true,
        status: 200,
        summary: { score: 80 },
        liveHttpProbes: {
          wafMismatchCount: 1,
          probes: [
            {
              bot: "OAI-SearchBot",
              category: "ai-search",
              robotsAllowed: true,
              status: 403,
              wafBlocked: true,
              wafProvider: "CF | Edge\nWAF",
              discrepancy: "waf-blocked-despite-robots-allow",
            },
          ],
        },
      },
    });
    assert.match(botsMd, /Yes \(CF \\\| Edge WAF\)/);

    // geoseotest-mcp entrypoint supports --help, --version, and rejects unknown flags cleanly
    const mcpHelpOut = makeBufferStream();
    assert.equal(runMcpCli(["--help"], { stdout: mcpHelpOut, stderr: makeBufferStream() }), 0);
    assert.match(mcpHelpOut.text(), /geoseotest-mcp v/);

    const mcpVerOut = makeBufferStream();
    assert.equal(runMcpCli(["--version"], { stdout: mcpVerOut, stderr: makeBufferStream() }), 0);
    assert.equal(mcpVerOut.text().trim(), VERSION);

    const mcpBadErr = makeBufferStream();
    assert.equal(runMcpCli(["--unknown"], { stdout: makeBufferStream(), stderr: mcpBadErr }), 2);
    assert.match(mcpBadErr.text(), /Unknown argument/);

    const mcpSpawnHelp = execFileSync(
      process.execPath,
      [new URL("../bin/geoseotest-mcp.mjs", import.meta.url).pathname, "--help"],
      { encoding: "utf8" },
    );
    assert.match(mcpSpawnHelp, /Usage:/);
  });

  it("enforces v1.0.7 hardening across action-runner, origin/arg parsing, formatters, multi-gate reporting, and MCP protocol edge cases", async () => {
    // H1: parseBool rejects non-boolean strings and falls back on whitespace
    for (const [key, badVal] of [
      ["INPUT_FAIL_ON_ERROR", "yes"],
      ["INPUT_FAIL_ON_WAF_BLOCK", "1"],
      ["INPUT_SAVE_REPORT", "ture"],
      ["INPUT_FRESH", "0"],
    ]) {
      await assert.rejects(
        () =>
          runAction({
            INPUT_URL: "https://example.com/",
            INPUT_COMMAND: "audit",
            [key]: badVal,
            INPUT_ORIGIN: origin,
          }),
        /Invalid boolean value/,
      );
    }

    recordedRequests = [];
    const wsPass = await runAction({
      INPUT_URL: "https://example.com/",
      INPUT_COMMAND: "audit",
      INPUT_FRESH: "   ",
      INPUT_FAIL_ON_ERROR: "   ",
      INPUT_ORIGIN: origin,
    });
    assert.equal(wsPass, 0);
    assert.equal(recordedRequests.at(-1)?.body.fresh, true);

    // M4: action-runner rejects inapplicable explicitly-enabled inputs per command
    for (const envCase of [
      { INPUT_COMMAND: "bots", INPUT_FAIL_ON_ERROR: "true" },
      { INPUT_COMMAND: "bots", INPUT_SAVE_REPORT: "true" },
      { INPUT_COMMAND: "bots", INPUT_FRESH: "false" },
      { INPUT_COMMAND: "llms", INPUT_FAIL_ON_WAF_BLOCK: "true" },
      { INPUT_COMMAND: "llms", INPUT_SAVE_REPORT: "true" },
      { INPUT_COMMAND: "llms", INPUT_FRESH: "false" },
    ]) {
      await assert.rejects(
        () =>
          runAction({
            INPUT_URL: "https://example.com/",
            INPUT_ORIGIN: origin,
            ...envCase,
          }),
        /not supported with command/,
      );
    }

    // M1: formatBotsText & formatBotsMarkdown survive missing p.bot and null probe rows
    const malformedProbes = {
      result: {
        url: "https://malformed.example/robots.txt",
        found: true,
        status: 200,
        summary: { score: 80 },
        liveHttpProbes: {
          wafMismatchCount: 0,
          probes: [null, { category: "ai-search", status: 200, ok: true }],
        },
      },
    };
    assert.match(formatBotsText(malformedProbes, { color: false }), /unknown\s+robots=unknown\s+live=HTTP 200/);
    assert.match(formatBotsMarkdown(malformedProbes), /\| `unknown` \| ai-search \| Unknown \| `200` \|/);

    // M2: blocked robots.txt bots rendered by category in text, markdown, and MCP
    const blockedTextOut = makeBufferStream();
    assert.equal(
      await runCli(["bots", "blocked-robots-list.example", "--origin", origin], {
        stdout: blockedTextOut,
        stderr: makeBufferStream(),
        color: false,
      }),
      0,
    );
    assert.match(blockedTextOut.text(), /Blocked in robots\.txt:/);
    assert.match(blockedTextOut.text(), /AI Search:\s+PerplexityBot/);
    assert.match(blockedTextOut.text(), /AI Training:\s+ClaudeBot, Bytespider/);

    const mcpBlockedBots = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: { name: "geoseotest_check_ai_bots", arguments: { url: "blocked-robots-list.example" } },
      },
      { origin },
    );
    assert.equal(mcpBlockedBots.result.isError, false);
    assert.match(mcpBlockedBots.result.content[0].text, /Blocked in `robots\.txt`:/);
    assert.match(mcpBlockedBots.result.content[0].text, /`ClaudeBot`, `Bytespider`/);
    assert.match(mcpBlockedBots.result.content[0].text, /`PerplexityBot`/);

    // M3 & M5: reject flag-swallowing --origin/--min-score, leading-hyphen hosts, //, and non-root paths
    for (const badOrigin of [
      "//evil.example",
      "https://-bad.example",
      "--json",
      "https://proxy.example.com/geoseotest",
      "https://proxy.example.com?foo=1",
      "https://proxy.example.com#frag",
    ]) {
      assert.throws(() => resolveOrigin(badOrigin), `Expected resolveOrigin to reject ${badOrigin}`);
    }
    assert.equal(resolveOrigin("https://proxy.example.com/"), "https://proxy.example.com");
    assert.throws(() => normalizeUrl("//evil.example"), /protocol-relative/);

    for (const badCli of [
      ["audit", "--origin", "--json", "https://example.com"],
      ["audit", "--origin=--json", "https://example.com"],
      ["audit", "--min-score", "--json", "https://example.com"],
      ["--json", "--markdown"],
      ["help", "--strict"],
    ]) {
      const code = await runCli(badCli, {
        stdout: makeBufferStream(),
        stderr: makeBufferStream(),
        color: false,
      });
      assert.equal(code, 2, `Expected exit 2 for ${badCli.join(" ")}`);
    }

    // M3 + L4: geoseotest-mcp --origin --help fails fast (exit 2), while --help --origin bad prints help (exit 0)
    const mcpFlagSwallowErr = makeBufferStream();
    assert.equal(
      runMcpCli(["--origin", "--help"], { stdout: makeBufferStream(), stderr: mcpFlagSwallowErr }),
      2,
    );
    assert.match(mcpFlagSwallowErr.text(), /Missing value for --origin/);

    const mcpHelpFirstOut = makeBufferStream();
    assert.equal(
      runMcpCli(["--help", "--origin", "javascript:alert(1)"], {
        stdout: mcpHelpFirstOut,
        stderr: makeBufferStream(),
      }),
      0,
    );
    assert.match(mcpHelpFirstOut.text(), /Usage:/);

    const mcpVerFirstOut = makeBufferStream();
    assert.equal(
      runMcpCli(["--version", "--origin", "javascript:alert(1)"], {
        stdout: mcpVerFirstOut,
        stderr: makeBufferStream(),
      }),
      0,
    );
    assert.equal(mcpVerFirstOut.text().trim(), VERSION);

    // M6: collect and report ALL failing gates in CLI & action-runner + ai-search-waf-blocks output
    const multiErr = makeBufferStream();
    const multiCode = await runCli(
      ["audit", "failing-audit.example", "--min-score", "80", "--fail-on-error", "--fail-on-waf-block", "--origin", origin],
      { stdout: makeBufferStream(), stderr: multiErr, color: false },
    );
    assert.equal(multiCode, 1);
    assert.match(multiErr.text(), /Threshold failed/);
    assert.match(multiErr.text(), /Audit failed: 1 failing check/);
    assert.match(multiErr.text(), /live WAF block/);

    const dir = mkdtempSync(join(tmpdir(), "geoseo-v107-"));
    const outFile = join(dir, "github_output.txt");
    try {
      const trainActionCode = await runAction({
        INPUT_URL: "https://training-only.example/",
        INPUT_COMMAND: "bots",
        INPUT_FAIL_ON_WAF_BLOCK: "true",
        INPUT_ORIGIN: origin,
        GITHUB_OUTPUT: outFile,
      });
      assert.equal(trainActionCode, 0);
      const trainOutputs = readFileSync(outFile, "utf8");
      assert.match(trainOutputs, /waf-mismatches=1/);
      assert.match(trainOutputs, /ai-search-waf-blocks=0/);

      const failAuditActionCode = await runAction({
        INPUT_URL: "https://failing-audit.example/",
        INPUT_COMMAND: "audit",
        INPUT_MIN_SCORE: "80",
        INPUT_FAIL_ON_ERROR: "true",
        INPUT_FAIL_ON_WAF_BLOCK: "true",
        INPUT_ORIGIN: origin,
      });
      assert.equal(failAuditActionCode, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // L2: -- separator, NaN score fails closed, probeCheck.evidence.probes preserved
    assert.equal(
      await runCli(["audit", "--origin", origin, "--", "https://example.com"], {
        stdout: makeBufferStream(),
        stderr: makeBufferStream(),
        color: false,
      }),
      0,
    );

    assert.equal(
      await runCli(["audit", "nan-score.example", "--min-score", "0", "--origin", origin], {
        stdout: makeBufferStream(),
        stderr: makeBufferStream(),
        color: false,
      }),
      1,
    );
    assert.equal(
      await runCli(["bots", "nan-bots.example", "--min-score", "10", "--origin", origin], {
        stdout: makeBufferStream(),
        stderr: makeBufferStream(),
        color: false,
      }),
      1,
    );
    assert.equal(
      await runCli(["llms", "nan-llms.example", "--min-score", "10", "--origin", origin], {
        stdout: makeBufferStream(),
        stderr: makeBufferStream(),
        color: false,
      }),
      1,
    );
    assert.equal(
      await runAction({
        INPUT_URL: "https://nan-score.example/",
        INPUT_COMMAND: "audit",
        INPUT_MIN_SCORE: "10",
        INPUT_ORIGIN: origin,
      }),
      1,
    );
    assert.equal(
      await runCli(["audit", "probe-check-only.example", "--fail-on-waf-block", "--origin", origin], {
        stdout: makeBufferStream(),
        stderr: makeBufferStream(),
        color: false,
      }),
      0,
    );
    assert.equal(countAiSearchWafBlocks(MOCK_ROBOTS_TRAINING_ONLY_BLOCK.result.liveHttpProbes), 0);

    // L3: sanitizeCode in backticks, untrusted wafProvider escaping, and safe extractReportLinks
    const dirtyAuditMd = formatAuditMarkdown({
      result: {
        url: "https://example.com/",
        scores: { overall: 50, technicalSeo: 50, aiCrawlerAccess: 50, structuredData: 50, contentCitability: 50 },
        checks: [{ id: "bad`id", status: "fail`x", detail: "ctrl\x07char" }],
      },
      report: {
        id: "rep)\n`bad",
        shareUrlEn: "/en/reports/rep)\n`bad",
      },
    });
    assert.match(dirtyAuditMd, /\*\*`FAILX`\*\* `badid` \(0\/100\): ctrlchar/);
    assert.doesNotMatch(dirtyAuditMd, /rep\)/);

    const dirtyLlmsMd = formatLlmsMarkdown({
      result: {
        url: "https://example.com/llms.txt",
        found: true,
        status: 200,
        specCompliant: false,
        score: 50,
        issues: [{ code: "BAD`CODE", en: "Issue" }],
      },
    });
    assert.match(dirtyLlmsMd, /- `BADCODE`: Issue/);

    const dirtyWafMd = formatBotsMarkdown({
      result: {
        url: "https://example.com/robots.txt",
        found: true,
        status: 200,
        summary: { score: 80 },
        liveHttpProbes: {
          wafMismatchCount: 1,
          probes: [
            {
              bot: "OAI-SearchBot",
              category: "ai-search",
              robotsAllowed: true,
              status: 403,
              wafBlocked: true,
              wafProvider: "<img src=x>[evil](https://x.test)",
              discrepancy: "waf-blocked-despite-robots-allow",
            },
          ],
        },
      },
    });
    assert.match(dirtyWafMd, /&lt;img src=x&gt;\\\[evil\\\]\(https:\/\/x\.test\)/);

    const prevOriginEnv = process.env.GEOSEOTEST_ORIGIN;
    try {
      process.env.GEOSEOTEST_ORIGIN = "javascript:alert(1)";
      const standaloneLinks = extractReportLinks({ report: { id: "abc)123" } });
      assert.equal(standaloneLinks.reportUrl, "https://geoseotest.com/en/reports/abc%29123");
      assert.equal(standaloneLinks.badgeUrl, "https://geoseotest.com/api/badge/abc%29123.svg");
    } finally {
      if (prevOriginEnv === undefined) delete process.env.GEOSEOTEST_ORIGIN;
      else process.env.GEOSEOTEST_ORIGIN = prevOriginEnv;
    }

    // L5 + L7: MCP -32602 missing params/name, initialize/audit/compare, pipelined -32700 ordering, EPIPE guard, symlink
    const missingParams = await handleMcpRequest({ jsonrpc: "2.0", id: 30, method: "tools/call" }, { origin });
    assert.equal(missingParams.error.code, -32602);
    const missingName = await handleMcpRequest(
      { jsonrpc: "2.0", id: 31, method: "tools/call", params: { arguments: {} } },
      { origin },
    );
    assert.equal(missingName.error.code, -32602);
    const badArgsType = await handleMcpRequest(
      { jsonrpc: "2.0", id: 32, method: "tools/call", params: { name: "geoseotest_audit", arguments: [] } },
      { origin },
    );
    assert.equal(badArgsType.error.code, -32602);
    const unknownTool = await handleMcpRequest(
      { jsonrpc: "2.0", id: 33, method: "tools/call", params: { name: "no_such_tool" } },
      { origin },
    );
    assert.equal(unknownTool.error.code, -32601);

    const auditMcp = await handleMcpRequest(
      { jsonrpc: "2.0", id: 34, method: "tools/call", params: { name: "geoseotest_audit", arguments: { url: "example.com" } } },
      { origin },
    );
    assert.equal(auditMcp.result.isError, false);
    assert.match(auditMcp.result.content[0].text, /Overall Score:\*\* \*\*84\/100\*\*/);

    const compareMcp = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 35,
        method: "tools/call",
        params: { name: "geoseotest_compare", arguments: { urlA: "example.com", urlB: "competitor.example" } },
      },
      { origin },
    );
    assert.equal(compareMcp.result.isError, false);
    assert.match(compareMcp.result.content[0].text, /\| Overall \| 84 \| 70 \| \+14 \| A \|/);

    // Pipelined initialize + invalid JSON preserves FIFO order
    const pipeIn = new PassThrough();
    const pipeOut = new PassThrough();
    const pipeLines = [];
    pipeOut.on("data", (c) => pipeLines.push(c.toString("utf8")));
    const { done: pipeDone } = startMcpServer({ input: pipeIn, output: pipeOut, origin });
    pipeIn.write('{"jsonrpc":"2.0","id":1,"method":"initialize"}\n{bad json\n');
    pipeIn.end();
    await pipeDone;
    const parsedOut = pipeLines
      .join("")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.equal(parsedOut.length, 2);
    assert.equal(parsedOut[0].id, 1);
    assert.equal(parsedOut[0].result.serverInfo.version, VERSION);
    assert.equal(parsedOut[1].error.code, -32700);

    // EPIPE error on output stream does not throw uncaught exception
    const epIn = new PassThrough();
    const epOut = new PassThrough();
    const epErr = makeBufferStream();
    const { done: epDone } = startMcpServer({ input: epIn, output: epOut, stderr: epErr, origin });
    epOut.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    epIn.end();
    await epDone;
    assert.equal(epErr.text(), "");

    // Symlink execution of geoseotest-mcp
    const symDir = mkdtempSync(join(tmpdir(), "geoseo-mcp-sym-"));
    const mcpLink = join(symDir, "geoseotest-mcp");
    try {
      symlinkSync(new URL("../bin/geoseotest-mcp.mjs", import.meta.url).pathname, mcpLink);
      const verOut = execFileSync(process.execPath, [mcpLink, "--version"], { encoding: "utf8" });
      assert.equal(verOut.trim(), VERSION);
    } finally {
      rmSync(symDir, { recursive: true, force: true });
    }
  });

  it("enforces v1.0.8 hardening: backslash/leading-slash URLs, help flags, top-level liveHttpProbes, finite audit outputs, link escaping, chunked NDJSON, and action.yml node check", async () => {
    // Leading slash & backslash protocol-relative URL bypasses rejected
    for (const bad of ["\\\\evil.example", "/evil.example", "\\evil.example"]) {
      assert.throws(() => resolveOrigin(bad), /Invalid origin URL/);
      assert.throws(() => normalizeUrl(bad), /Invalid target URL/);
    }

    // help / missing-command rejects --origin and extra args
    for (const badHelp of [
      ["help", "--origin", origin],
      ["--origin", origin],
      ["help", "extra-arg"],
    ]) {
      const code = await runCli(badHelp, {
        stdout: makeBufferStream(),
        stderr: makeBufferStream(),
        color: false,
      });
      assert.equal(code, 2, `Expected exit 2 for ${badHelp.join(" ")}`);
    }

    // Top-level liveHttpProbes (RobotsToolResponse) handled in CLI, action-runner, and formatters
    const topCliOut = makeBufferStream();
    const topCliCode = await runCli(
      ["bots", "top-level-probes.example", "--fail-on-waf-block", "--origin", origin],
      { stdout: topCliOut, stderr: makeBufferStream(), color: false },
    );
    assert.equal(topCliCode, 1);
    assert.match(topCliOut.text(), /OAI-SearchBot/);

    const dir = mkdtempSync(join(tmpdir(), "geoseo-v108-"));
    const outFile = join(dir, "github_output.txt");
    const nanOutFile = join(dir, "nan_output.txt");
    try {
      const topActionCode = await runAction({
        INPUT_URL: "https://top-level-probes.example/",
        INPUT_COMMAND: "bots",
        INPUT_FAIL_ON_WAF_BLOCK: "true",
        INPUT_ORIGIN: origin,
        GITHUB_OUTPUT: outFile,
      });
      assert.equal(topActionCode, 1);
      const topOutputs = readFileSync(outFile, "utf8");
      assert.match(topOutputs, /waf-mismatches=1/);
      assert.match(topOutputs, /ai-search-waf-blocks=1/);

      // Non-finite audit scores write finite numeric 0 to GITHUB_OUTPUT and format cleanly
      const nanCode = await runAction({
        INPUT_URL: "https://nan-score.example/",
        INPUT_COMMAND: "audit",
        INPUT_ORIGIN: origin,
        GITHUB_OUTPUT: nanOutFile,
      });
      assert.equal(nanCode, 0);
      const nanOutputs = readFileSync(nanOutFile, "utf8");
      assert.match(nanOutputs, /overall-score=0/);
      assert.doesNotMatch(nanOutputs, /not-a-number|NaN/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    const nanText = formatAuditText(
      { result: { url: "https://nan.example/", scores: { overall: "bad", contentCitability: Infinity } } },
      { color: false },
    );
    assert.match(nanText, /Overall:\s+0\/100/);
    assert.match(nanText, /Content Citability:\s+0\/100/);
    assert.doesNotMatch(nanText, /NaN|Infinity/);

    const nanMd = formatAuditMarkdown({
      result: { url: "https://nan.example/", scores: { overall: "bad" } },
    });
    assert.match(nanMd, /\*\*0\/100\*\*/);
    assert.doesNotMatch(nanMd, /bad\/100/);

    // extractReportLinks: whitespace/protocol-relative shareUrlEn fallback + bracket encoding
    const wsLinks = extractReportLinks(
      { report: { id: "a]b[c", shareUrlEn: "   \n  " } },
      "https://geoseotest.com",
    );
    assert.equal(wsLinks.reportUrl, "https://geoseotest.com/en/reports/a%5Db%5Bc");
    assert.equal(wsLinks.badgeUrl, "https://geoseotest.com/api/badge/a%5Db%5Bc.svg");

    const protoRelLinks = extractReportLinks(
      { report: { id: "abc123", shareUrlEn: "//evil.example/phish" } },
      "https://geoseotest.com",
    );
    assert.equal(protoRelLinks.reportUrl, "https://geoseotest.com/en/reports/abc123");

    // Backtick-only blocked bot name does not render empty backticks
    const tickBotMd = formatBotsMarkdown({
      result: {
        url: "https://example.com/robots.txt",
        found: true,
        status: 200,
        summary: { score: 80 },
        bots: [{ bot: "```", category: "ai-search", allowed: false }],
      },
    });
    assert.match(tickBotMd, /- AI Search: `unknown`/);
    assert.doesNotMatch(tickBotMd, /``/);

    // Chunked NDJSON split mid-JSON across writes + runCli mcp io forwarding
    const cIn = new PassThrough();
    const cOut = new PassThrough();
    const cLines = [];
    cOut.on("data", (chunk) => cLines.push(chunk.toString("utf8")));
    const mcpExit = await runCli(["mcp", "--origin", origin], {
      input: cIn,
      output: cOut,
      stderr: makeBufferStream(),
    });
    assert.equal(mcpExit, null);
    cIn.write('{"jsonrpc":"2.0",');
    cIn.write('"id":42,"method":');
    cIn.write('"ping"}\n');
    cIn.end();
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.match(cLines.join(""), /"id":42,"result":\{\}/);

    // action.yml check-node bash snippet survives Windows CRLF and non-numeric values
    const checkSnippet = `
      MAJOR=$(printf '%s' "$RAW_MAJOR" | tr -d '\\r\\n')
      case "$MAJOR" in
        ''|*[!0-9]*) MAJOR=0 ;;
      esac
      if [ "$MAJOR" -ge 20 ]; then echo "skip=true"; else echo "skip=false"; fi
    `;
    for (const [rawMajor, expected] of [
      ["22\r\n", "skip=true"],
      ["20\r\n", "skip=true"],
      ["18\r\n", "skip=false"],
      ["NaN\r\n", "skip=false"],
      ["", "skip=false"],
    ]) {
      const res = execFileSync("bash", ["-e", "-c", checkSnippet], {
        env: { ...process.env, RAW_MAJOR: rawMajor },
        encoding: "utf8",
      }).trim();
      assert.equal(res, expected, `Unexpected check-node result for ${JSON.stringify(rawMajor)}`);
    }
  });

  it("handles null check/issue entries, non-finite check/compare scores, and llms text control chars cleanly", () => {
    const auditPayload = {
      result: {
        url: "https://a.com\npath",
        scores: { overall: 50 },
        checks: [null, { id: "x", status: "fail", score: "bad", detail: "d\n2" }],
      },
    };
    const aText = formatAuditText(auditPayload, { color: false });
    assert.match(aText, /GeoSeoTest Audit · https:\/\/a\.com path/);
    assert.match(aText, /\[FAIL\] x \(0\/100\): d 2/);

    const aMd = formatAuditMarkdown(auditPayload);
    assert.match(aMd, /- \*\*`FAIL`\*\* `x` \(0\/100\): d 2/);

    const llmsPayload = {
      result: {
        url: "https://a.com/llms.txt\nx",
        found: true,
        status: 200,
        score: "bad",
        issues: [null, undefined, "raw\nissue", { code: "C\n1", en: "line1\nline2" }],
      },
    };
    const lText = formatLlmsText(llmsPayload, { color: false });
    assert.match(lText, /Score:\s+0\/100/);
    assert.match(lText, /- raw issue/);
    assert.match(lText, /- \[C 1\] line1 line2/);

    const lMd = formatLlmsMarkdown(llmsPayload);
    assert.match(lMd, /- \*\*Score:\*\* \*\*0\/100\*\*/);
    assert.match(lMd, /- raw issue/);
    assert.match(lMd, /- `C 1`: line1 line2/);

    const cmpPayload = {
      result: {
        urlA: "a\n1",
        urlB: "b\n2",
        auditA: { scores: { overall: "bad" } },
        auditB: { scores: { overall: Infinity } },
        deltas: { overall: NaN, technicalSeo: Infinity },
        dimensionWinners: { overall: "A\n1" },
      },
    };
    const cText = formatCompareText(cmpPayload, { color: false });
    assert.doesNotMatch(cText, /bad|NaN|Infinity/);
    assert.match(cText, /Overall\s+A=\s*0\s+B=\s*0\s+delta=\s*—\s+winner=A 1/);

    const cMd = formatCompareMarkdown(cmpPayload);
    assert.doesNotMatch(cMd, /bad|NaN|Infinity/);
    assert.match(cMd, /\| Overall \| 0 \| 0 \| — \| A 1 \|/);
  });
});
