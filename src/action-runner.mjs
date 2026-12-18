import { randomBytes } from "node:crypto";
import { appendFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { hasAiSearchWafBlock, runAiBotCheck, runAudit, runLlmsTxtCheck } from "./client.mjs";
import {
  extractReportLinks,
  formatAuditMarkdown,
  formatAuditText,
  formatBotsMarkdown,
  formatBotsText,
  formatLlmsMarkdown,
  formatLlmsText,
} from "./formatters.mjs";

function parseBool(val, fallback = false) {
  if (val === undefined || val === null || val === "") return fallback;
  return String(val).trim().toLowerCase() === "true";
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
  const minScore = parseMinScore(env.INPUT_MIN_SCORE);
  const failOnError = parseBool(env.INPUT_FAIL_ON_ERROR, false);
  const failOnWafBlock = parseBool(env.INPUT_FAIL_ON_WAF_BLOCK, false);
  const saveReport = parseBool(env.INPUT_SAVE_REPORT, false);
  const fresh = parseBool(env.INPUT_FRESH, true);
  const origin = (env.INPUT_ORIGIN || "").trim() || undefined;

  if (command === "audit") {
    const data = await runAudit({ url, fresh, save: saveReport, origin });
    const r = data.result ?? data;
    const sc = r.scores ?? {};
    const checks = Array.isArray(r.checks) ? r.checks : [];
    const failingChecks = checks.filter((c) => c.status === "fail").length;
    const probeSummary = r.evidence?.aiBotHttpProbes;
    const probeCheck = checks.find((c) => c.id === "ai-bot-http-probe");
    const wafMismatches =
      probeSummary?.wafMismatchCount ?? probeCheck?.evidence?.wafMismatchCount ?? 0;
    const aiSearchWafBlocked = hasAiSearchWafBlock(
      probeSummary ?? { wafMismatchCount: wafMismatches },
    );
    const links = extractReportLinks(data, origin);

    console.log(formatAuditText(data, { color: false, origin }));
    writeStepSummary(formatAuditMarkdown(data, { origin }), env);
    writeGithubOutput(
      {
        "overall-score": sc.overall ?? 0,
        "technical-seo": sc.technicalSeo ?? 0,
        "ai-crawler-access": sc.aiCrawlerAccess ?? 0,
        "structured-data": sc.structuredData ?? 0,
        "content-citability": sc.contentCitability ?? 0,
        "failing-checks": failingChecks,
        "waf-mismatches": wafMismatches,
        "report-url": links?.reportUrl ?? "",
        "badge-url": links?.badgeUrl ?? "",
      },
      env,
    );

    if (minScore > 0 && Number(sc.overall ?? 0) < minScore) {
      console.error(`Gate failed: overall score ${sc.overall ?? 0} is below min-score ${minScore}.`);
      return 1;
    }
    if (failOnError && failingChecks > 0) {
      console.error(`Gate failed: ${failingChecks} diagnostic check(s) failed.`);
      return 1;
    }
    if (failOnWafBlock && aiSearchWafBlocked) {
      console.error("Gate failed: live WAF block or mismatch detected for AI search bots.");
      return 1;
    }
    return 0;
  }

  if (command === "bots") {
    const data = await runAiBotCheck({ url, origin });
    const r = data.result ?? data;
    const botScore = Number(r.summary?.score ?? 0);
    const lhp = r.liveHttpProbes ?? {};
    const wafBlocked = hasAiSearchWafBlock(lhp);

    console.log(formatBotsText(data, { color: false }));
    writeStepSummary(formatBotsMarkdown(data), env);
    writeGithubOutput(
      {
        "overall-score": botScore,
        "technical-seo": "",
        "ai-crawler-access": botScore,
        "structured-data": "",
        "content-citability": "",
        "failing-checks": wafBlocked ? 1 : 0,
        "waf-mismatches": lhp.wafMismatchCount ?? 0,
        "report-url": "",
        "badge-url": "",
      },
      env,
    );

    if (minScore > 0 && botScore < minScore) {
      console.error(`Gate failed: bots score ${botScore} is below min-score ${minScore}.`);
      return 1;
    }
    if (failOnWafBlock && wafBlocked) {
      console.error("Gate failed: live WAF block or mismatch detected for AI search bots.");
      return 1;
    }
    return 0;
  }

  if (command === "llms") {
    const data = await runLlmsTxtCheck({ url, origin });
    const r = data.result ?? data;
    const llmsScore = Number(r.score ?? 0);
    console.log(formatLlmsText(data, { color: false }));
    writeStepSummary(formatLlmsMarkdown(data), env);
    writeGithubOutput(
      {
        "overall-score": llmsScore,
        "technical-seo": "",
        "ai-crawler-access": llmsScore,
        "structured-data": "",
        "content-citability": "",
        "failing-checks": r.specCompliant ? 0 : 1,
        "waf-mismatches": 0,
        "report-url": "",
        "badge-url": "",
      },
      env,
    );

    if (minScore > 0 && llmsScore < minScore) {
      console.error(`Gate failed: llms score ${llmsScore} is below min-score ${minScore}.`);
      return 1;
    }
    if (failOnError && !r.specCompliant) {
      console.error("Gate failed: /llms.txt is not spec-compliant.");
      return 1;
    }
    return 0;
  }

  throw new Error(`Unsupported command '${command}'. Use audit, bots, or llms.`);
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
