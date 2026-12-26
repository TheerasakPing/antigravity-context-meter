import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  TRANSCRIPT_MAX_SCAN_BYTES,
  TRANSCRIPT_TAIL_BYTES,
  parseTranscriptText,
  readTailTextBounded,
} from '../sidecars/context_bar/meter_core.mjs';

const LEVEL_RANK = { none: 0, green: 0, yellow: 1, orange: 2, red: 3 };
const LEVEL_EMOJI = { green: '🟢', yellow: '🟡', orange: '🟠', red: '🔴' };
const LEVEL_BADGE = { green: 'Normal', yellow: 'Warning', orange: 'High', red: 'Critical' };
const LEVEL_SONAR_DUR = { green: '2.2s', yellow: '1.4s', orange: '1.4s', red: '0.95s' };
const STATE_FILENAME = '.context_meter_state.json';
const SVG_MAX_FILES = 30;
const SVG_PALETTE = {
  green: ['#22c55e', '#06b6d4', 'rgba(34,197,94,0.18)'],
  yellow: ['#eab308', '#f59e0b', 'rgba(234,179,8,0.20)'],
  orange: ['#f97316', '#fb923c', 'rgba(249,115,22,0.22)'],
  red: ['#ef4444', '#fb7185', 'rgba(239,68,68,0.24)'],
};

function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

export function formatTokenCount(tokens) {
  const v = Math.max(0, Number(tokens) || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.floor(v));
}

function buildBarText(pct) {
  const width = 20;
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const filled = Math.min(width, Math.max(0, Math.round((clamped / 100) * width)));
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)}`;
}

function levelAdvice(level) {
  if (level === 'red') return 'Critical context usage — start `/handoff` immediately';
  if (level === 'orange') return 'High context usage — run `/handoff` or type `/compact`';
  if (level === 'yellow') return 'Approaching 60% High threshold — prepare `/handoff`';
  return '';
}

export function renderContextUsageSvg(usage) {
  const level = String(usage?.level || 'green');
  const [c1, c2, badgeBg] = SVG_PALETTE[level] || SVG_PALETTE.green;
  const pct = Math.max(0, Math.min(100, Number(usage?.percent) || 0));
  const usedStr = escapeXml(formatTokenCount(usage?.usedTokens));
  const capStr = escapeXml(formatTokenCount(usage?.capacity || 1));
  const inStr = escapeXml(formatTokenCount(usage?.inputTokens));
  const cacheStr = escapeXml(formatTokenCount(usage?.cacheReadTokens));
  const outStr = escapeXml(formatTokenCount(usage?.outputTokens));
  const badgeText = escapeXml(LEVEL_BADGE[level] || 'Normal');
  const sonarDur = LEVEL_SONAR_DUR[level] || '2.2s';

  const trackX = 14.0;
  const trackW = 432.0;
  const fillW = Number(((pct / 100.0) * trackW).toFixed(2));
  const tipX = Number(Math.max(trackX + 2.0, trackX + fillW - 2.0).toFixed(2));
  const tick45 = Number((trackX + trackW * 0.45).toFixed(2));
  const tick60 = Number((trackX + trackW * 0.60).toFixed(2));
  const tick80 = Number((trackX + trackW * 0.80).toFixed(2));
  const pctLabel = escapeXml(`${pct.toFixed(1)}%`);

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="58" viewBox="0 0 460 58" role="img" `
    + `aria-label="Memory Context Usage ${pctLabel} (${usedStr} / ${capStr} tokens)">`
    + `<defs>`
    + `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">`
    + `<stop offset="0%" stop-color="#0f172a"/><stop offset="100%" stop-color="#111827"/>`
    + `</linearGradient>`
    + `<linearGradient id="fill" x1="0" y1="0" x2="1" y2="0">`
    + `<stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>`
    + `</linearGradient>`
    + `<linearGradient id="shimmer" x1="0" y1="0" x2="1" y2="0">`
    + `<stop offset="0%" stop-color="#ffffff" stop-opacity="0"/>`
    + `<stop offset="50%" stop-color="#ffffff" stop-opacity="0.45"/>`
    + `<stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>`
    + `</linearGradient>`
    + `<clipPath id="barClip"><rect x="14" y="30" width="432" height="9" rx="4.5"/></clipPath>`
    + `</defs>`
    + `<rect x="0.5" y="0.5" width="459" height="57" rx="10" fill="url(#bg)" stroke="${c1}" stroke-opacity="0.42"/>`
    + `<circle cx="20" cy="18" r="3.6" fill="${c1}"/>`
    + `<circle cx="20" cy="18" r="3.6" fill="none" stroke="${c1}" stroke-width="1.4" opacity="0.8">`
    + `<animate attributeName="r" values="3.6;9.5" dur="${sonarDur}" repeatCount="indefinite"/>`
    + `<animate attributeName="opacity" values="0.85;0" dur="${sonarDur}" repeatCount="indefinite"/>`
    + `</circle>`
    + `<text x="32" y="21.5" fill="#e2e8f0" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="10.5" font-weight="700" letter-spacing="0.06em">MEMORY CONTEXT</text>`
    + `<rect x="148" y="10.5" width="54" height="15" rx="7.5" fill="${badgeBg}" stroke="${c1}" stroke-opacity="0.45" stroke-width="0.8"/>`
    + `<text x="175" y="21" text-anchor="middle" fill="${c2}" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="9.5" font-weight="600">${badgeText}</text>`
    + `<text x="366" y="21.5" text-anchor="end" fill="#94a3b8" font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="10">${usedStr} / ${capStr}</text>`
    + `<text x="446" y="21.5" text-anchor="end" fill="${c2}" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="12" font-weight="700">${pctLabel}</text>`
    + `<rect x="14" y="30" width="432" height="9" rx="4.5" fill="#1e293b"/>`
    + `<g clip-path="url(#barClip)">`
    + `<rect x="14" y="30" width="${fillW}" height="9" rx="4.5" fill="url(#fill)">`
    + `<animate attributeName="width" from="0" to="${fillW}" dur="0.65s" fill="freeze"/>`
    + `</rect>`
    + `<rect x="14" y="30" width="90" height="9" fill="url(#shimmer)">`
    + `<animateTransform attributeName="transform" type="translate" from="-90 0" to="450 0" dur="2.4s" repeatCount="indefinite"/>`
    + `</rect>`
    + `<circle cx="${tipX}" cy="34.5" r="3.5" fill="#ffffff" opacity="0.65">`
    + `<animate attributeName="opacity" values="0.3;0.85;0.3" dur="1.6s" repeatCount="indefinite"/>`
    + `</circle>`
    + `</g>`
    + `<line x1="${tick45}" y1="28.5" x2="${tick45}" y2="40.5" stroke="#eab308" stroke-width="1.3" stroke-linecap="round" opacity="0.88"/>`
    + `<line x1="${tick60}" y1="28.5" x2="${tick60}" y2="40.5" stroke="#f97316" stroke-width="1.3" stroke-linecap="round" opacity="0.88"/>`
    + `<line x1="${tick80}" y1="28.5" x2="${tick80}" y2="40.5" stroke="#ef4444" stroke-width="1.3" stroke-linecap="round" opacity="0.88"/>`
    + `<text x="14" y="51" fill="#94a3b8" font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="9">In ${inStr} &#8226; Cache ${cacheStr} &#8226; Out ${outStr}</text>`
    + `<text x="446" y="51" text-anchor="end" fill="#64748b" font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="8.5">45% &#183; 60% &#183; 80%</text>`
    + `</svg>`
  );
}

function writeContextMeterSvg(artifactDir, convId, usage) {
  const scratch = join(artifactDir, 'scratch');
  const safeConv = String(convId || 'conv').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 12) || 'conv';
  const stepIdx = Number.isInteger(usage?.stepIndex) ? usage.stepIndex : 0;
  const pctKey = Math.round((Number(usage?.percent) || 0) * 10);
  const svgPath = join(scratch, `ctx_${safeConv}_${stepIdx}_${pctKey}.svg`);
  try {
    mkdirSync(scratch, { recursive: true });
    writeFileSync(svgPath, renderContextUsageSvg(usage), 'utf-8');
    const files = readdirSync(scratch)
      .filter((name) => name.startsWith('ctx_') && name.endsWith('.svg'))
      .map((name) => {
        const full = join(scratch, name);
        try { return { full, mtime: statSync(full).mtimeMs }; } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => a.mtime - b.mtime);
    while (files.length > SVG_MAX_FILES) {
      const oldest = files.shift();
      try { unlinkSync(oldest.full); } catch { /* ignore */ }
    }
    return svgPath;
  } catch {
    return null;
  }
}

export function renderContextUsageMarkdown(usage, svgPath = null) {
  const level = String(usage?.level || 'green');
  const emoji = LEVEL_EMOJI[level] || '🟢';
  const usedStr = formatTokenCount(usage?.usedTokens);
  const capStr = formatTokenCount(usage?.capacity || 1);
  const pct = Number(usage?.percent) || 0;
  const label = String(usage?.label || 'Normal');
  const advice = levelAdvice(level);

  if (svgPath) {
    const uri = pathToFileURL(resolvePath(svgPath)).href;
    const alt = `${emoji} Memory Context Usage ${pct.toFixed(1)}% (${usedStr} / ${capStr} tokens • ${label})`;
    let line = `![${alt}](${uri})`;
    if (advice) line += `\n${emoji} **${label}** — ${advice}`;
    return line;
  }

  let line = `${emoji} **Memory Context Usage:** \`${buildBarText(pct)}\` **${pct.toFixed(1)}%** (\`${usedStr} / ${capStr}\` tokens • ${label})`;
  if (advice) line += ` — ${advice}`;
  return line;
}

function loadState(statePath) {
  if (!statePath || !existsSync(statePath)) return {};
  try {
    const data = JSON.parse(readFileSync(statePath, 'utf-8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function saveState(statePath, state) {
  if (!statePath) return;
  try {
    const keys = Object.keys(state);
    const trimmed = keys.length > 64
      ? Object.fromEntries(keys.slice(-64).map((k) => [k, state[k]]))
      : state;
    mkdirSync(resolvePath(statePath, '..'), { recursive: true });
    writeFileSync(statePath, `${JSON.stringify(trimmed, null, 2)}\n`, 'utf-8');
  } catch {
    /* fail open */
  }
}

function readUsageFromTranscript(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return null;
  let st;
  try { st = statSync(transcriptPath); } catch { return null; }
  if (!st.isFile() || st.size <= 0) return null;
  const nowMs = Date.now();
  try {
    let parsed = parseTranscriptText(
      readTailTextBounded(transcriptPath, st.size, TRANSCRIPT_TAIL_BYTES).text,
      null,
      30,
      nowMs,
      st.mtimeMs,
    );
    if (!parsed.available && st.size > TRANSCRIPT_TAIL_BYTES) {
      parsed = parseTranscriptText(
        readTailTextBounded(transcriptPath, st.size, TRANSCRIPT_MAX_SCAN_BYTES).text,
        null,
        30,
        nowMs,
        st.mtimeMs,
      );
    }
    return parsed.available ? parsed : null;
  } catch {
    return null;
  }
}

export function handleContextMeter(payload, phase = 'pre-invocation') {
  if (!payload || typeof payload !== 'object') return {};
  const transcriptPath = String(payload.transcriptPath || '').trim();
  if (!transcriptPath) return {};

  const usage = readUsageFromTranscript(transcriptPath);
  if (!usage) return {};

  const convId = String(payload.conversationId || 'default').trim() || 'default';
  const invNum = Number.isInteger(payload.invocationNum) ? payload.invocationNum : 0;
  const artifactDir = String(payload.artifactDirectoryPath || '').trim();
  const statePath = artifactDir ? join(artifactDir, 'scratch', STATE_FILENAME) : '';

  const allState = loadState(statePath);
  const convState = allState[convId] && typeof allState[convId] === 'object' ? allState[convId] : {};

  let prevLevel = String(convState.last_alert_level || 'none');
  const prevStep = Number.isInteger(convState.last_rendered_step) ? convState.last_rendered_step : -999;
  const currLevel = String(usage.level || 'green');
  const currStep = Number.isInteger(usage.stepIndex) ? usage.stepIndex : -1;

  let prevRank = LEVEL_RANK[prevLevel] ?? 0;
  const currRank = LEVEL_RANK[currLevel] ?? 0;

  if (currRank === 0 && prevRank > 0) {
    prevLevel = 'none';
    prevRank = 0;
  }

  const crossedUp = currRank > prevRank;
  const isTurnStart = phase === 'pre-invocation' && invNum === 0;
  const shouldRender = crossedUp || (isTurnStart && currStep !== prevStep);

  if (!shouldRender) {
    if (statePath && convState.last_alert_level !== prevLevel) {
      allState[convId] = { ...convState, last_alert_level: prevLevel };
      saveState(statePath, allState);
    }
    return {};
  }

  const newAlertLevel = crossedUp ? currLevel : prevLevel;
  if (statePath) {
    allState[convId] = {
      last_alert_level: newAlertLevel,
      last_rendered_step: currStep,
      last_percent: usage.percent,
      last_used_tokens: usage.usedTokens,
      updated_at: new Date().toISOString(),
    };
    saveState(statePath, allState);
  }

  const svgPath = artifactDir ? writeContextMeterSvg(artifactDir, convId, usage) : null;
  const userMd = renderContextUsageMarkdown(usage, svgPath);
  let modelNotice = '';
  if (crossedUp) {
    const usedStr = formatTokenCount(usage.usedTokens);
    const capStr = formatTokenCount(usage.capacity || 1);
    modelNotice = (
      `[Context Meter Alert] Memory Context Usage crossed into ${currLevel.toUpperCase()} `
      + `(${Number(usage.percent).toFixed(1)}%, ${usedStr}/${capStr} tokens). `
      + 'Proactively present the clickable /handoff vs /compact ask_question menu at the end of this turn.'
    );
  }

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: modelNotice,
          metadata: {
            user_markdown: userMd,
          },
        },
      },
    ],
  };
}

function runCli() {
  const phase = process.argv[2] || 'pre-invocation';
  let raw = '';
  try {
    raw = readFileSync(0, 'utf-8');
  } catch {
    process.stdout.write('{}\n');
    return;
  }
  let payload = {};
  if (raw && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      payload = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      process.stdout.write('{}\n');
      return;
    }
  }
  const result = handleContextMeter(payload, phase);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (process.argv[1] && resolvePath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli();
}
