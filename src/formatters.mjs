import { DEFAULT_ORIGIN, resolveOrigin } from "./client.mjs";

function sanitizeInline(val) {
  return String(val ?? "")
    .replace(/\r?\n+/g, " ")
    .replace(/[\u0000-\u001f\u007f]+/g, "")
    .trim();
}

function sanitizeCode(val) {
  return sanitizeInline(val).replace(/`/g, "");
}

function escapeMdCell(val) {
  return sanitizeInline(val).replace(/\|/g, "\\|");
}

function escapeMdUntrustedCell(val) {
  return escapeMdCell(val)
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

function sanitizeUrlForMarkdown(val) {
  return String(val ?? "")
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, "")
    .trim()
    .replace(/\s+/g, "%20")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/\[/g, "%5B")
    .replace(/\]/g, "%5D")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/`/g, "%60");
}

function safeScore(val) {
  if (val === undefined || val === null || val === "" || typeof val === "boolean") {
    return 0;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function groupBlockedRobotsBots(bots) {
  if (!Array.isArray(bots) || bots.length === 0) return [];
  const categoryOrder = [
    ["ai-search", "AI Search"],
    ["ai-training", "AI Training"],
    ["search", "Search Engine"],
  ];
  const byCat = new Map();
  for (const entry of bots) {
    if (!entry || typeof entry !== "object" || entry.allowed !== false) continue;
    const cat = sanitizeInline(entry.category ?? "other") || "other";
    const name = sanitizeInline(entry.bot ?? "unknown") || "unknown";
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat).push(name);
  }
  const grouped = [];
  for (const [key, label] of categoryOrder) {
    const list = byCat.get(key);
    if (list && list.length > 0) {
      grouped.push({ key, label, bots: list });
      byCat.delete(key);
    }
  }
  for (const [key, list] of byCat.entries()) {
    if (list.length > 0) {
      grouped.push({ key, label: key, bots: list });
    }
  }
  return grouped;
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
  let cleanOrigin;
  try {
    cleanOrigin = resolveOrigin(origin);
  } catch {
    cleanOrigin = DEFAULT_ORIGIN;
  }
  const safeId = sanitizeUrlForMarkdown(report.id);
  if (!safeId) return null;
  const rawSharePath = sanitizeUrlForMarkdown(report.shareUrlEn);
  const sharePath =
    rawSharePath && !/^[\\/]{2}/.test(rawSharePath)
      ? rawSharePath
      : `/en/reports/${safeId}`;
  const reportUrl = /^https?:\/\//i.test(sharePath)
    ? sharePath
    : `${cleanOrigin}${sharePath.startsWith("/") ? "" : "/"}${sharePath}`;
  const badgeUrl = `${cleanOrigin}/api/badge/${safeId}.svg`;
  return {
    id: safeId,
    reportUrl,
    badgeUrl,
    badgeMarkdown: `[![GeoSeoTest Score](${badgeUrl})](${reportUrl})`,
  };
}

function formatScoreColor(a, score) {
  const n = safeScore(score);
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
  const checks = Array.isArray(r.checks)
    ? r.checks.filter((c) => c && typeof c === "object")
    : [];
  const counts = {
    pass: checks.filter((c) => c.status === "pass").length,
    warn: checks.filter((c) => c.status === "warn").length,
    fail: checks.filter((c) => c.status === "fail").length,
    info: checks.filter((c) => c.status === "info").length,
  };
  const nonPass = checks.filter((c) => c.status !== "pass");
  const target = sanitizeInline(r.finalUrl || r.url || "");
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
        `  ${formatStatusTag(a, chk.status)} ${sanitizeInline(chk.id)} (${safeScore(chk.score)}/100): ${sanitizeInline(chk.detail)}`,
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
  const checks = Array.isArray(r.checks)
    ? r.checks.filter((c) => c && typeof c === "object")
    : [];
  const nonPass = checks.filter((c) => c.status !== "pass");
  const target = r.finalUrl || r.url || "";
  const http = r.evidence?.http;
  const links = extractReportLinks(data, opts.origin);

  const lines = [
    `### GeoSeoTest Audit: \`${sanitizeCode(target)}\``,
    "",
    http ? `- **HTTP:** \`${http.status ?? "—"}\` (${http.ttfbMs ?? 0} ms TTFB)` : null,
    `- **Overall Score:** **${safeScore(sc.overall)}/100**`,
    "",
    "| Dimension | Score |",
    "| --- | ---: |",
    `| Technical SEO | ${safeScore(sc.technicalSeo)}/100 |`,
    `| AI Crawler Access | ${safeScore(sc.aiCrawlerAccess)}/100 |`,
    `| Structured Data | ${safeScore(sc.structuredData)}/100 |`,
    `| Content Citability | ${safeScore(sc.contentCitability)}/100 |`,
  ].filter((x) => x !== null);

  if (nonPass.length > 0) {
    lines.push("", "#### Actionable Findings", "");
    for (const chk of nonPass) {
      lines.push(
        `- **\`${sanitizeCode(chk.status).toUpperCase()}\`** \`${sanitizeCode(chk.id)}\` (${safeScore(chk.score)}/100): ${sanitizeInline(chk.detail)}`,
      );
    }
  } else {
    lines.push("", "All diagnostic checks passed.");
  }

  if (links) {
    lines.push(
      "",
      `- **Report:** ${links.reportUrl}`,
      `- **Badge:** \`${sanitizeCode(links.badgeMarkdown)}\``,
    );
  }
  return lines.join("\n");
}

export function formatBotsText(data, opts = {}) {
  const a = makeAnsi(opts.color !== false);
  const r = data?.result ?? data ?? {};
  const s = r.summary ?? {};
  const lhp = r.liveHttpProbes ?? data?.liveHttpProbes ?? {};
  const probes = Array.isArray(lhp.probes)
    ? lhp.probes.filter((p) => p && typeof p === "object")
    : [];
  const blockedGroups = groupBlockedRobotsBots(r.bots);

  const lines = [
    `${a.bold("GeoSeoTest AI Bot & WAF Check")} ${a.dim("·")} ${sanitizeInline(r.url || "")}`,
    `  robots.txt:    ${r.found ? a.green("found") : a.yellow("not found")} (HTTP ${r.status ?? "—"}, score ${formatScoreColor(a, s.score)})`,
    `  AI Search:     ${s.aiSearchAllowed ?? 0}/${s.aiSearchTotal ?? 0} allowed in robots.txt`,
    `  AI Training:   ${s.aiTrainingAllowed ?? 0}/${s.aiTrainingTotal ?? 0} allowed in robots.txt`,
    `  Search Engine: ${s.searchAllowed ?? 0}/${s.searchTotal ?? 0} allowed in robots.txt`,
  ];

  if (blockedGroups.length > 0) {
    lines.push("", a.bold("Blocked in robots.txt:"));
    for (const group of blockedGroups) {
      lines.push(`  ${`${group.label}:`.padEnd(15)} ${group.bots.join(", ")}`);
    }
  }

  if (probes.length > 0) {
    const mismatchCount = lhp.wafMismatchCount ?? 0;
    lines.push(
      "",
      `${a.bold("Live HTTP Probes")} (${lhp.aiSearchHttpAllowed ?? 0}/${lhp.aiSearchHttpTotal ?? 0} AI search allowed; WAF mismatches: ${mismatchCount > 0 ? a.red(String(mismatchCount)) : a.green("0")})`,
    );
    for (const p of probes) {
      const botName = sanitizeInline(p.bot ?? "unknown") || "unknown";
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
        ? a.red(` [WAF BLOCKED${p.wafProvider ? `: ${sanitizeInline(p.wafProvider)}` : ""}]`)
        : "";
      const mismatchTag =
        p.discrepancy && p.discrepancy !== "none"
          ? a.yellow(` (${sanitizeInline(p.discrepancy)})`)
          : "";
      lines.push(
        `  ${botName.padEnd(18)} robots=${robotsLabel.padEnd(7)}  live=${statusLabel}${wafTag}${mismatchTag}`,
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
  const lhp = r.liveHttpProbes ?? data?.liveHttpProbes ?? {};
  const probes = Array.isArray(lhp.probes)
    ? lhp.probes.filter((p) => p && typeof p === "object")
    : [];
  const blockedGroups = groupBlockedRobotsBots(r.bots);
  const mismatchDisplay = probes.length > 0 ? `**${lhp.wafMismatchCount ?? 0}**` : "N/A";

  const lines = [
    `### GeoSeoTest AI Bot & WAF Check: \`${sanitizeCode(r.url || "")}\``,
    "",
    `- **\`robots.txt\`:** ${r.found ? "found" : "not found"} (HTTP \`${r.status ?? "—"}\`, score **${safeScore(s.score)}/100**)`,
    `- **Rules:** AI Search \`${s.aiSearchAllowed ?? 0}/${s.aiSearchTotal ?? 0}\`, AI Training \`${s.aiTrainingAllowed ?? 0}/${s.aiTrainingTotal ?? 0}\`, Search \`${s.searchAllowed ?? 0}/${s.searchTotal ?? 0}\``,
    `- **Silent WAF Mismatches:** ${mismatchDisplay}`,
  ];

  if (blockedGroups.length > 0) {
    lines.push("- **Blocked in `robots.txt`:**");
    for (const group of blockedGroups) {
      const formattedBots = group.bots.map((b) => `\`${sanitizeCode(b) || "unknown"}\``).join(", ");
      lines.push(`  - ${sanitizeInline(group.label)}: ${formattedBots}`);
    }
  }

  if (probes.length > 0) {
    lines.push(
      "",
      "| Bot | Category | `robots.txt` | Live HTTP | WAF Blocked | Discrepancy |",
      "| --- | --- | --- | ---: | --- | --- |",
    );
    for (const p of probes) {
      const botName = sanitizeCode(p.bot ?? "unknown") || "unknown";
      const wafCol = p.wafBlocked
        ? `Yes${p.wafProvider ? ` (${escapeMdUntrustedCell(p.wafProvider)})` : ""}`
        : "No";
      const robotsCol =
        p.robotsAllowed === null || p.robotsAllowed === undefined
          ? "Unknown"
          : p.robotsAllowed
            ? "Allow"
            : "Block";
      const statusCol = typeof p.status === "number" && p.status > 0 ? String(p.status) : "ERR";
      lines.push(
        `| \`${escapeMdCell(botName)}\` | ${escapeMdCell(p.category ?? "unknown")} | ${robotsCol} | \`${statusCol}\` | ${wafCol} | ${escapeMdCell(p.discrepancy || "none")} |`,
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
  const issues = Array.isArray(r.issues)
    ? r.issues.filter((iss) => iss !== null && iss !== undefined)
    : [];
  const fullSize = formatFullLlmsSize(r.llmsFullTxt);

  const output = [
    `${a.bold("GeoSeoTest /llms.txt Validation")} ${a.dim("·")} ${sanitizeInline(r.url || "")}`,
    `  Found:          ${r.found ? a.green("yes") : a.red("no")} (HTTP ${r.status ?? "—"})`,
    `  Spec Compliant: ${r.specCompliant ? a.green("yes") : a.red("no")}`,
    `  Score:          ${formatScoreColor(a, r.score)}`,
    `  Links / Tokens: ${links.length} links / ~${r.estimatedTokens ?? 0} tokens`,
    `  /llms-full.txt: ${r.llmsFullTxt?.found ? a.green(fullSize ? `found (${fullSize})` : "found") : a.dim("not found")}`,
  ];

  if (issues.length > 0) {
    output.push("", a.bold("Issues:"));
    for (const iss of issues) {
      const isObj = typeof iss === "object";
      const code = isObj && iss.code ? sanitizeInline(iss.code) : "";
      const tag = code ? `[${code}] ` : "";
      const rawText = isObj ? iss.en || iss.zh || iss.message || JSON.stringify(iss) : iss;
      output.push(`  - ${tag}${sanitizeInline(rawText)}`);
    }
  }
  return output.join("\n");
}

export function formatLlmsMarkdown(data) {
  const r = data?.result ?? data ?? {};
  const links = Array.isArray(r.links) ? r.links : [];
  const issues = Array.isArray(r.issues)
    ? r.issues.filter((iss) => iss !== null && iss !== undefined)
    : [];
  const fullSize = formatFullLlmsSize(r.llmsFullTxt);

  const output = [
    `### GeoSeoTest \`/llms.txt\` Validation: \`${sanitizeCode(r.url || "")}\``,
    "",
    `- **Found:** ${r.found ? "Yes" : "No"} (HTTP \`${r.status ?? "—"}\`)`,
    `- **Spec Compliant:** ${r.specCompliant ? "Yes" : "No"}`,
    `- **Score:** **${safeScore(r.score)}/100**`,
    `- **Links / Tokens:** ${links.length} links (~${r.estimatedTokens ?? 0} tokens)`,
    `- **\`/llms-full.txt\`:** ${r.llmsFullTxt?.found ? (fullSize ? `Found (${fullSize})` : "Found") : "Not found"}`,
  ];

  if (issues.length > 0) {
    output.push("", "#### Issues", "");
    for (const iss of issues) {
      const isObj = typeof iss === "object";
      const code = isObj && iss.code ? sanitizeCode(iss.code) : "";
      const prefix = code ? `\`${code}\`: ` : "";
      const rawText = isObj ? iss.en || iss.zh || iss.message || JSON.stringify(iss) : iss;
      output.push(`- ${prefix}${sanitizeInline(rawText)}`);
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
    `  Page A: ${sanitizeInline(r.urlA || "")}`,
    `  Page B: ${sanitizeInline(r.urlB || "")}`,
    "",
  ];
  for (const [label, vA, vB, d, w] of rows) {
    const scoreA = safeScore(vA);
    const scoreB = safeScore(vB);
    const deltaStr =
      typeof d === "number" && Number.isFinite(d) ? (d > 0 ? `+${d}` : String(d)) : "—";
    lines.push(
      `  ${label.padEnd(19)} A=${String(scoreA).padStart(3)}  B=${String(scoreB).padStart(3)}  delta=${deltaStr.padStart(4)}  winner=${sanitizeInline(w ?? "—")}`,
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
    const scoreA = safeScore(vA);
    const scoreB = safeScore(vB);
    const deltaStr =
      typeof d === "number" && Number.isFinite(d) ? (d > 0 ? `+${d}` : String(d)) : "—";
    lines.push(`| ${label} | ${scoreA} | ${scoreB} | ${deltaStr} | ${escapeMdCell(w ?? "—")} |`);
  }
  const links = extractReportLinks(data, opts.origin);
  if (links) {
    lines.push("", `- **Report:** ${links.reportUrl}`);
  }
  return lines.join("\n");
}
