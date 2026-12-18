import { randomBytes } from "node:crypto";
import { appendFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  countAiSearchWafBlocks,
  runAiBotCheck,
  runAudit,
  runLlmsTxtCheck,
} from "./client.mjs";
import {
  extractReportLinks,
  formatAuditMarkdown,
  formatAuditText,
  formatBotsMarkdown,
  formatBotsText,
  formatLlmsMarkdown,
  formatLlmsText,
} from "./formatters.mjs";

function parseBool(val, fieldName, fallback = false) {
  if (val === undefined || val === null) return fallback;
  const trimmed = String(val).trim().toLowerCase();
  if (!trimmed) return fallback;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  throw new Error(
    `Invalid boolean value for '${fieldName}': '${String(val).trim()}'. Expected 'true' or 'false'.`,
  );
}

function toFiniteScore(val) {
  if (val === undefined || val === null || val === "" || typeof val === "boolean") {
    return Number.NaN;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : Number.NaN;
}

function formatFiniteScoreOutput(val) {
  const n = toFiniteScore(val);
  return Number.isFinite(n) ? n : 0;
}

function parseMinScore(raw) {
  if (raw === undefined || raw === null) return 0;
  const trimmed = String(raw).trim();
  if (!trimmed) return 0;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    throw new Error(`Invalid min-score value: '${trimmed}'. Expected a number between 0 and 100.`);
  }
  return num;
}

function writeGithubOutput(outputs, env = process.env) {
  const outputPath = env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(outputs).map(([k, v]) => {
    const str = String(v ?? "");
    if (str.includes("\n") || str.includes("\r")) {
      const delimiter = `GEOSEO_EOF_${randomBytes(6).toString("hex")}`;
      return `${k}<<${delimiter}\n${str}\n${delimiter}`;
    }
    return `${k}=${str}`;
  });
  appendFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
}

function writeStepSummary(markdown, env = process.env) {
  const summaryPath = env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  appendFileSync(summaryPath, `${markdown}\n\n`, "utf8");
}

export async function runAction(env = process.env) {
  const url = (env.INPUT_URL || "").trim();
  if (!url) {
    throw new Error("Missing required input: url");
  }
  const command = (env.INPUT_COMMAND || "audit").trim().toLowerCase();
  if (command !== "audit" && command !== "bots" && command !== "llms") {
    throw new Error(`Unsupported command '${command}'. Use audit, bots, or llms.`);
  }
  const minScore = parseMinScore(env.INPUT_MIN_SCORE);
  const failOnError = parseBool(env.INPUT_FAIL_ON_ERROR, "fail-on-error", false);
  const failOnWafBlock = parseBool(env.INPUT_FAIL_ON_WAF_BLOCK, "fail-on-waf-block", false);
  const saveReport = parseBool(env.INPUT_SAVE_REPORT, "save-report", false);
  const fresh = parseBool(env.INPUT_FRESH, "fresh", true);
  const origin = (env.INPUT_ORIGIN || "").trim() || undefined;

  if (command === "bots") {
    const unsupported = [];
    if (failOnError) unsupported.push("fail-on-error");
    if (saveReport) unsupported.push("save-report");
    if (!fresh) unsupported.push("fresh=false");
    if (unsupported.length > 0) {
      throw new Error(`Input(s) ${unsupported.join(", ")} are not supported with command 'bots'.`);
    }
  } else if (command === "llms") {
    const unsupported = [];
    if (failOnWafBlock) unsupported.push("fail-on-waf-block");
    if (saveReport) unsupported.push("save-report");
    if (!fresh) unsupported.push("fresh=false");
    if (unsupported.length > 0) {
      throw new Error(`Input(s) ${unsupported.join(", ")} are not supported with command 'llms'.`);
    }
  }

  if (command === "audit") {
    const data = await runAudit({ url, fresh, save: saveReport, origin });
    const r = data.result ?? data;
    const sc = r.scores ?? {};
    const overallScore = toFiniteScore(sc.overall);
    const checks = Array.isArray(r.checks)
      ? r.checks.filter((c) => c && typeof c === "object")
      : [];
    const failingChecks = checks.filter((c) => c.status === "fail").length;
    const probeCheck = checks.find((c) => c.id === "ai-bot-http-probe");
    const probeSummary = r.evidence?.aiBotHttpProbes ?? probeCheck?.evidence;
    const wafMismatches = probeSummary?.wafMismatchCount ?? 0;
    const aiSearchWafBlocks = countAiSearchWafBlocks(
      probeSummary ?? { wafMismatchCount: wafMismatches },
    );
    const links = extractReportLinks(data, origin);

    console.log(formatAuditText(data, { color: false, origin }));
    writeStepSummary(formatAuditMarkdown(data, { origin }), env);
    writeGithubOutput(
      {
        "overall-score": Number.isFinite(overallScore) ? overallScore : 0,
        "technical-seo": formatFiniteScoreOutput(sc.technicalSeo),
        "ai-crawler-access": formatFiniteScoreOutput(sc.aiCrawlerAccess),
        "structured-data": formatFiniteScoreOutput(sc.structuredData),
        "content-citability": formatFiniteScoreOutput(sc.contentCitability),
        "failing-checks": failingChecks,
        "waf-mismatches": wafMismatches,
        "ai-search-waf-blocks": aiSearchWafBlocks,
        "report-url": links?.reportUrl ?? "",
        "badge-url": links?.badgeUrl ?? "",
      },
      env,
    );

    const gateErrors = [];
    if (minScore > 0 && (!Number.isFinite(overallScore) || overallScore < minScore)) {
      gateErrors.push(
        `Gate failed: overall score ${Number.isFinite(overallScore) ? overallScore : "N/A"} is below min-score ${minScore}.`,
      );
    }
    if (failOnError && failingChecks > 0) {
      gateErrors.push(`Gate failed: ${failingChecks} diagnostic check(s) failed.`);
    }
    if (failOnWafBlock && aiSearchWafBlocks > 0) {
      gateErrors.push(
        `Gate failed: live WAF block or mismatch detected for ${aiSearchWafBlocks} AI search bot(s) (total waf-mismatches: ${wafMismatches}).`,
      );
    }
    if (gateErrors.length > 0) {
      for (const msg of gateErrors) console.error(msg);
      return 1;
    }
    return 0;
  }

  if (command === "bots") {
    const data = await runAiBotCheck({ url, origin });
    const r = data.result ?? data;
    const botScore = toFiniteScore(r.summary?.score);
    const lhp = r.liveHttpProbes ?? data?.liveHttpProbes ?? {};
    const wafMismatches = lhp.wafMismatchCount ?? 0;
    const aiSearchWafBlocks = countAiSearchWafBlocks(lhp);

    console.log(formatBotsText(data, { color: false }));
    writeStepSummary(formatBotsMarkdown(data), env);
    writeGithubOutput(
      {
        "overall-score": Number.isFinite(botScore) ? botScore : 0,
        "technical-seo": "",
        "ai-crawler-access": Number.isFinite(botScore) ? botScore : 0,
        "structured-data": "",
        "content-citability": "",
        "failing-checks": aiSearchWafBlocks > 0 ? 1 : 0,
        "waf-mismatches": wafMismatches,
        "ai-search-waf-blocks": aiSearchWafBlocks,
        "report-url": "",
        "badge-url": "",
      },
      env,
    );

    const gateErrors = [];
    if (minScore > 0 && (!Number.isFinite(botScore) || botScore < minScore)) {
      gateErrors.push(
        `Gate failed: bots score ${Number.isFinite(botScore) ? botScore : "N/A"} is below min-score ${minScore}.`,
      );
    }
    if (failOnWafBlock && aiSearchWafBlocks > 0) {
      gateErrors.push(
        `Gate failed: live WAF block or mismatch detected for ${aiSearchWafBlocks} AI search bot(s) (total waf-mismatches: ${wafMismatches}).`,
      );
    }
    if (gateErrors.length > 0) {
      for (const msg of gateErrors) console.error(msg);
      return 1;
    }
    return 0;
  }

  const data = await runLlmsTxtCheck({ url, origin });
  const r = data.result ?? data;
  const llmsScore = toFiniteScore(r.score);
  console.log(formatLlmsText(data, { color: false }));
  writeStepSummary(formatLlmsMarkdown(data), env);
  writeGithubOutput(
    {
      "overall-score": Number.isFinite(llmsScore) ? llmsScore : 0,
      "technical-seo": "",
      "ai-crawler-access": Number.isFinite(llmsScore) ? llmsScore : 0,
      "structured-data": "",
      "content-citability": "",
      "failing-checks": r.specCompliant ? 0 : 1,
      "waf-mismatches": 0,
      "ai-search-waf-blocks": 0,
      "report-url": "",
      "badge-url": "",
    },
    env,
  );

  const gateErrors = [];
  if (minScore > 0 && (!Number.isFinite(llmsScore) || llmsScore < minScore)) {
    gateErrors.push(
      `Gate failed: llms score ${Number.isFinite(llmsScore) ? llmsScore : "N/A"} is below min-score ${minScore}.`,
    );
  }
  if (failOnError && !r.specCompliant) {
    gateErrors.push("Gate failed: /llms.txt is not spec-compliant.");
  }
  if (gateErrors.length > 0) {
    for (const msg of gateErrors) console.error(msg);
    return 1;
  }
  return 0;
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
  runAction()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(2);
    });
}
