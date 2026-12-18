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
import { VERSION, normalizeUrl, resolveOrigin } from "../src/client.mjs";
import { formatAuditMarkdown, formatBotsMarkdown, formatBotsText } from "../src/formatters.mjs";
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
        res.end(JSON.stringify(MOCK_AUDIT));
      } else if (req.url === "/api/tools/robots-txt") {
        assert.equal(body.action, "analyze");
        const payload =
          body.url === "https://training-only.example/"
            ? MOCK_ROBOTS_TRAINING_ONLY_BLOCK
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
              : MOCK_ROBOTS_WAF_BLOCK;
        res.end(JSON.stringify(payload));
      } else if (req.url === "/api/tools/llms-txt") {
        assert.equal(body.action, "validate");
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

    const listRes = await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { origin });
    assert.equal(listRes.result.tools.length, 4);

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
});
