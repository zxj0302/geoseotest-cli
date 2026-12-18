import { resolveOrigin } from "./client.mjs";

function sanitizeInline(val) {
  return String(val ?? "")
    .replace(/\r?\n+/g, " ")
    .trim();
}

function sanitizeCode(val) {
  return sanitizeInline(val).replace(/`/g, "");
}

function escapeMdCell(val) {
  return sanitizeInline(val).replace(/\|/g, "\\|");
}

function makeAnsi(colorEnabled) {
  if (!colorEnabled) {
    return {
      bold: (s) => s,
      dim: (s) => s,
      green: (s) => s,
      yellow: (s) => s,
      red: (s) => s,
      cyan: (s) => s,
    };
  }
  const wrap = (code) => (s) => `\x1b[${code}m${s}\x1b[0m`;
  return {
    bold: wrap("1"),
    dim: wrap("2"),
    green: wrap("32"),
    yellow: wrap("33"),
    red: wrap("31"),
    cyan: wrap("36"),
  };
}

export function extractReportLinks(data, origin) {
  const report = data && data.report;
  if (!report || !report.id) return null;
  const cleanOrigin = resolveOrigin(origin);
  const sharePath = report.shareUrlEn || `/en/reports/${report.id}`;
  const reportUrl = /^https?:\/\//i.test(sharePath)
    ? sharePath
    : `${cleanOrigin}${sharePath.startsWith("/") ? "" : "/"}${sharePath}`;
  const badgeUrl = `${cleanOrigin}/api/badge/${report.id}.svg`;
  return {
    id: report.id,
    reportUrl,
    badgeUrl,
    badgeMarkdown: `[![GeoSeoTest Score](${badgeUrl})](${reportUrl})`,
  };
}

function formatScoreColor(a, score) {
  const n = Number(score ?? 0);
  if (n >= 80) return a.green(`${n}/100`);
  if (n >= 55) return a.yellow(`${n}/100`);
  return a.red(`${n}/100`);
}

function formatStatusTag(a, status) {
  if (status === "pass") return a.green("[PASS]");
  if (status === "warn") return a.yellow("[WARN]");
  if (status === "fail") return a.red("[FAIL]");
  return a.cyan("[INFO]");
}

export function formatAuditText(data, opts = {}) {
  const a = makeAnsi(opts.color !== false);
  const r = data?.result ?? data ?? {};
  const sc = r.scores ?? {};
  const checks = Array.isArray(r.checks) ? r.checks : [];
  const counts = {
    pass: checks.filter((c) => c.status === "pass").length,
    warn: checks.filter((c) => c.status === "warn").length,
    fail: checks.filter((c) => c.status === "fail").length,
    info: checks.filter((c) => c.status === "info").length,
  };
  const nonPass = checks.filter((c) => c.status !== "pass");
  const target = r.finalUrl || r.url || "";
  const http = r.evidence?.http;
  const lines = [
    `${a.bold("GeoSeoTest Audit")} ${a.dim("·")} ${target}`,
    http ? a.dim(`HTTP ${http.status ?? "—"} · ${http.ttfbMs ?? 0} ms TTFB`) : null,
    "",
    `  ${a.bold("Overall:")}            ${formatScoreColor(a, sc.overall)}`,
    `  Technical SEO:      ${formatScoreColor(a, sc.technicalSeo)}`,
    `  AI Crawler Access:  ${formatScoreColor(a, sc.aiCrawlerAccess)}`,
    `  Structured Data:    ${formatScoreColor(a, sc.structuredData)}`,
    `  Content Citability: ${formatScoreColor(a, sc.contentCitability)}`,
    "",
    `Checks: ${a.green(`${counts.pass} pass`)} / ${a.yellow(`${counts.warn} warn`)} / ${a.red(`${counts.fail} fail`)}${counts.info ? ` / ${counts.info} info` : ""}`,
  ].filter((x) => x !== null);

  if (nonPass.length > 0) {
    lines.push("", a.bold("Actionable Checks:"));
    for (const chk of nonPass) {
      lines.push(
        `  ${formatStatusTag(a, chk.status)} ${chk.id} (${chk.score}/100): ${chk.detail}`,
      );
    }
  }

  const links = extractReportLinks(data, opts.origin);
  if (links) {
    lines.push(
      "",
      `${a.bold("Report:")} ${links.reportUrl}`,
      `${a.bold("Badge:")}  ${links.badgeMarkdown}`,
    );
  }
  return lines.join("\n");
}

export function formatAuditMarkdown(data, opts = {}) {
  const r = data?.result ?? data ?? {};
  const sc = r.scores ?? {};
  const checks = Array.isArray(r.checks) ? r.checks : [];
  const nonPass = checks.filter((c) => c.status !== "pass");
  const target = r.finalUrl || r.url || "";
  const http = r.evidence?.http;
  const links = extractReportLinks(data, opts.origin);

  const lines = [
    `### GeoSeoTest Audit: \`${sanitizeCode(target)}\``,
    "",
    http ? `- **HTTP:** \`${http.status ?? "—"}\` (${http.ttfbMs ?? 0} ms TTFB)` : null,
    `- **Overall Score:** **${sc.overall ?? 0}/100**`,
    "",
    "| Dimension | Score |",
    "| --- | ---: |",
    `| Technical SEO | ${sc.technicalSeo ?? 0}/100 |`,
    `| AI Crawler Access | ${sc.aiCrawlerAccess ?? 0}/100 |`,
    `| Structured Data | ${sc.structuredData ?? 0}/100 |`,
    `| Content Citability | ${sc.contentCitability ?? 0}/100 |`,
  ].filter((x) => x !== null);

  if (nonPass.length > 0) {
    lines.push("", "#### Actionable Findings", "");
    for (const chk of nonPass) {
      lines.push(
        `- **\`${sanitizeInline(chk.status).toUpperCase()}\`** \`${sanitizeInline(chk.id)}\` (${chk.score}/100): ${sanitizeInline(chk.detail)}`,
      );
    }
  } else {
    lines.push("", "All diagnostic checks passed.");
  }

  if (links) {
    lines.push("", `- **Report:** ${links.reportUrl}`, `- **Badge:** \`${links.badgeMarkdown}\``);
  }
  return lines.join("\n");
}

export function formatBotsText(data, opts = {}) {
  const a = makeAnsi(opts.color !== false);
  const r = data?.result ?? data ?? {};
  const s = r.summary ?? {};
  const lhp = r.liveHttpProbes ?? {};
  const probes = Array.isArray(lhp.probes) ? lhp.probes : [];

  const lines = [
    `${a.bold("GeoSeoTest AI Bot & WAF Check")} ${a.dim("·")} ${r.url || ""}`,
    `  robots.txt:    ${r.found ? a.green("found") : a.yellow("not found")} (HTTP ${r.status ?? "—"}, score ${formatScoreColor(a, s.score)})`,
    `  AI Search:     ${s.aiSearchAllowed ?? 0}/${s.aiSearchTotal ?? 0} allowed in robots.txt`,
    `  AI Training:   ${s.aiTrainingAllowed ?? 0}/${s.aiTrainingTotal ?? 0} allowed in robots.txt`,
    `  Search Engine: ${s.searchAllowed ?? 0}/${s.searchTotal ?? 0} allowed in robots.txt`,
  ];

  if (probes.length > 0) {
    const mismatchCount = lhp.wafMismatchCount ?? 0;
    lines.push(
      "",
      `${a.bold("Live HTTP Probes")} (${lhp.aiSearchHttpAllowed ?? 0}/${lhp.aiSearchHttpTotal ?? 0} AI search allowed; WAF mismatches: ${mismatchCount > 0 ? a.red(String(mismatchCount)) : a.green("0")})`,
    );
    for (const p of probes) {
      const hasValidStatus = typeof p.status === "number" && p.status > 0;
      const statusLabel = !hasValidStatus
        ? a.red("ERR")
        : p.ok
          ? a.green(`HTTP ${p.status}`)
          : a.red(`HTTP ${p.status}`);
      const robotsLabel =
        p.robotsAllowed === null || p.robotsAllowed === undefined
          ? "unknown"
          : p.robotsAllowed
            ? "allow"
            : "block";
      const wafTag = p.wafBlocked
        ? a.red(` [WAF BLOCKED${p.wafProvider ? `: ${p.wafProvider}` : ""}]`)
        : "";
      const mismatchTag =
        p.discrepancy && p.discrepancy !== "none" ? a.yellow(` (${p.discrepancy})`) : "";
      lines.push(
        `  ${p.bot.padEnd(18)} robots=${robotsLabel.padEnd(7)}  live=${statusLabel}${wafTag}${mismatchTag}`,
      );
    }
  } else {
    lines.push("", `${a.bold("Live HTTP Probes")}: ${a.dim("N/A")}`);
  }
  return lines.join("\n");
}

export function formatBotsMarkdown(data) {
  const r = data?.result ?? data ?? {};
  const s = r.summary ?? {};
  const lhp = r.liveHttpProbes ?? {};
  const probes = Array.isArray(lhp.probes) ? lhp.probes : [];
  const mismatchDisplay = probes.length > 0 ? `**${lhp.wafMismatchCount ?? 0}**` : "N/A";

  const lines = [
    `### GeoSeoTest AI Bot & WAF Check: \`${sanitizeCode(r.url || "")}\``,
    "",
    `- **\`robots.txt\`:** ${r.found ? "found" : "not found"} (HTTP \`${r.status ?? "—"}\`, score **${s.score ?? 0}/100**)`,
    `- **Rules:** AI Search \`${s.aiSearchAllowed ?? 0}/${s.aiSearchTotal ?? 0}\`, AI Training \`${s.aiTrainingAllowed ?? 0}/${s.aiTrainingTotal ?? 0}\`, Search \`${s.searchAllowed ?? 0}/${s.searchTotal ?? 0}\``,
    `- **Silent WAF Mismatches:** ${mismatchDisplay}`,
  ];

  if (probes.length > 0) {
    lines.push(
      "",
      "| Bot | Category | `robots.txt` | Live HTTP | WAF Blocked | Discrepancy |",
      "| --- | --- | --- | ---: | --- | --- |",
    );
    for (const p of probes) {
      const wafCol = p.wafBlocked
        ? `Yes${p.wafProvider ? ` (${escapeMdCell(p.wafProvider)})` : ""}`
        : "No";
      const robotsCol =
        p.robotsAllowed === null || p.robotsAllowed === undefined
          ? "Unknown"
          : p.robotsAllowed
            ? "Allow"
            : "Block";
      const statusCol = typeof p.status === "number" && p.status > 0 ? String(p.status) : "ERR";
      lines.push(
        `| \`${escapeMdCell(sanitizeCode(p.bot))}\` | ${escapeMdCell(p.category)} | ${robotsCol} | \`${statusCol}\` | ${wafCol} | ${escapeMdCell(p.discrepancy || "none")} |`,
      );
    }
  }
  return lines.join("\n");
}

function formatFullLlmsSize(llmsFullTxt) {
  if (!llmsFullTxt?.found) return null;
  if (typeof llmsFullTxt.byteLength === "number" && llmsFullTxt.byteLength > 0) {
    return `${(llmsFullTxt.byteLength / 1024).toFixed(1)} KB`;
  }
  return null;
}

export function formatLlmsText(data, opts = {}) {
  const a = makeAnsi(opts.color !== false);
  const r = data?.result ?? data ?? {};
  const links = Array.isArray(r.links) ? r.links : [];
  const issues = Array.isArray(r.issues) ? r.issues : [];
  const fullSize = formatFullLlmsSize(r.llmsFullTxt);

  const output = [
    `${a.bold("GeoSeoTest /llms.txt Validation")} ${a.dim("·")} ${r.url || ""}`,
    `  Found:          ${r.found ? a.green("yes") : a.red("no")} (HTTP ${r.status ?? "—"})`,
    `  Spec Compliant: ${r.specCompliant ? a.green("yes") : a.red("no")}`,
    `  Score:          ${formatScoreColor(a, r.score)}`,
    `  Links / Tokens: ${links.length} links / ~${r.estimatedTokens ?? 0} tokens`,
    `  /llms-full.txt: ${r.llmsFullTxt?.found ? a.green(fullSize ? `found (${fullSize})` : "found") : a.dim("not found")}`,
  ];

  if (issues.length > 0) {
    output.push("", a.bold("Issues:"));
    for (const iss of issues) {
      const tag = iss.code ? `[${iss.code}] ` : "";
      const text = iss.en || iss.zh || iss.message || JSON.stringify(iss);
      output.push(`  - ${tag}${text}`);
    }
  }
  return output.join("\n");
}

export function formatLlmsMarkdown(data) {
  const r = data?.result ?? data ?? {};
  const links = Array.isArray(r.links) ? r.links : [];
  const issues = Array.isArray(r.issues) ? r.issues : [];
  const fullSize = formatFullLlmsSize(r.llmsFullTxt);

  const output = [
    `### GeoSeoTest \`/llms.txt\` Validation: \`${sanitizeCode(r.url || "")}\``,
    "",
    `- **Found:** ${r.found ? "Yes" : "No"} (HTTP \`${r.status ?? "—"}\`)`,
    `- **Spec Compliant:** ${r.specCompliant ? "Yes" : "No"}`,
    `- **Score:** **${r.score ?? 0}/100**`,
    `- **Links / Tokens:** ${links.length} links (~${r.estimatedTokens ?? 0} tokens)`,
    `- **\`/llms-full.txt\`:** ${r.llmsFullTxt?.found ? (fullSize ? `Found (${fullSize})` : "Found") : "Not found"}`,
  ];

  if (issues.length > 0) {
    output.push("", "#### Issues", "");
    for (const iss of issues) {
      const prefix = iss.code ? `\`${sanitizeInline(iss.code)}\`: ` : "";
      const text = sanitizeInline(iss.en || iss.zh || iss.message || JSON.stringify(iss));
      output.push(`- ${prefix}${text}`);
    }
  }
  return output.join("\n");
}

export function formatCompareText(data, opts = {}) {
  const a = makeAnsi(opts.color !== false);
  const r = data?.result ?? data ?? {};
  const sA = r.auditA?.scores ?? {};
  const sB = r.auditB?.scores ?? {};
  const deltas = r.deltas ?? {};
  const winners = r.dimensionWinners ?? {};

  const rows = [
    ["Overall", sA.overall, sB.overall, deltas.overall, winners.overall],
    ["Technical SEO", sA.technicalSeo, sB.technicalSeo, deltas.technicalSeo, winners.technicalSeo],
    ["AI Crawlers", sA.aiCrawlerAccess, sB.aiCrawlerAccess, deltas.aiCrawlerAccess, winners.aiCrawlerAccess],
    ["Structured Data", sA.structuredData, sB.structuredData, deltas.structuredData, winners.structuredData],
    ["Content Citability", sA.contentCitability, sB.contentCitability, deltas.contentCitability, winners.contentCitability],
  ];

  const lines = [
    `${a.bold("GeoSeoTest Page Comparison")}`,
    `  Page A: ${r.urlA || ""}`,
    `  Page B: ${r.urlB || ""}`,
    "",
  ];
  for (const [label, vA, vB, d, w] of rows) {
    const deltaStr = typeof d === "number" ? (d > 0 ? `+${d}` : String(d)) : "—";
    lines.push(
      `  ${label.padEnd(19)} A=${String(vA ?? 0).padStart(3)}  B=${String(vB ?? 0).padStart(3)}  delta=${deltaStr.padStart(4)}  winner=${w ?? "—"}`,
    );
  }
  const links = extractReportLinks(data, opts.origin);
  if (links) {
    lines.push("", `${a.bold("Report:")} ${links.reportUrl}`);
  }
  return lines.join("\n");
}

export function formatCompareMarkdown(data, opts = {}) {
  const r = data?.result ?? data ?? {};
  const sA = r.auditA?.scores ?? {};
  const sB = r.auditB?.scores ?? {};
  const deltas = r.deltas ?? {};
  const winners = r.dimensionWinners ?? {};
  const rows = [
    ["Overall", sA.overall, sB.overall, deltas.overall, winners.overall],
    ["Technical SEO", sA.technicalSeo, sB.technicalSeo, deltas.technicalSeo, winners.technicalSeo],
    ["AI Crawlers", sA.aiCrawlerAccess, sB.aiCrawlerAccess, deltas.aiCrawlerAccess, winners.aiCrawlerAccess],
    ["Structured Data", sA.structuredData, sB.structuredData, deltas.structuredData, winners.structuredData],
    ["Content Citability", sA.contentCitability, sB.contentCitability, deltas.contentCitability, winners.contentCitability],
  ];

  const lines = [
    `### GeoSeoTest Page Comparison`,
    "",
    `- **Page A:** \`${sanitizeCode(r.urlA || "")}\``,
    `- **Page B:** \`${sanitizeCode(r.urlB || "")}\``,
    "",
    "| Dimension | Page A | Page B | Delta (A−B) | Winner |",
    "| --- | ---: | ---: | ---: | --- |",
  ];
  for (const [label, vA, vB, d, w] of rows) {
    const deltaStr = typeof d === "number" ? (d > 0 ? `+${d}` : String(d)) : "—";
    lines.push(`| ${label} | ${vA ?? 0} | ${vB ?? 0} | ${deltaStr} | ${escapeMdCell(w ?? "—")} |`);
  }
  const links = extractReportLinks(data, opts.origin);
  if (links) {
    lines.push("", `- **Report:** ${links.reportUrl}`);
  }
  return lines.join("\n");
}
