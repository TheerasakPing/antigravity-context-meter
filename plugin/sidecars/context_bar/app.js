(() => {
  const POLL_MS = 900;
  const HIDDEN_POLL_MS = 15000;
  const QUOTA_POLL_MS = 60000;
  const RING_R = 46;
  const RING_C = 2 * Math.PI * RING_R;
  const QUOTA_R = 26;
  const QUOTA_C = 2 * Math.PI * QUOTA_R;
  const TWEEN_MS = 520;

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  let etag = '';
  let ctxTimer = null;
  let quotaTimer = null;
  let ringInitialized = false;
  let quotaSignature = '';
  let displayedPct = 0;
  let displayedUsed = 0;
  let displayedCap = 0;
  let tweenRaf = 0;
  let spinHoldTimer = null;
  const prevStats = { input: '', cache: '', output: '' };

  const currentConv = () => window.sidecar?.conversationId || params.get('conversationId') || '';
  const prefersReducedMotion = () =>
    Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function fmtTokens(n) {
    const v = Number(n) || 0;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
    return String(Math.round(v));
  }

  function setLevelClasses(el, level) {
    if (!el) return;
    el.classList.remove('level-green', 'level-yellow', 'level-orange', 'level-red');
    el.classList.add(`level-${level}`);
  }

  function levelPalette(level) {
    const map = {
      green: ['var(--c-green)', 'var(--c-green-2)'],
      yellow: ['var(--c-yellow)', 'var(--c-yellow-2)'],
      orange: ['var(--c-orange)', 'var(--c-orange-2)'],
      red: ['var(--c-red)', 'var(--c-red-2)'],
    };
    return map[level] || map.green;
  }

  function levelColor(level) {
    return levelPalette(level)[0];
  }

  function escHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function tickCoords(cx, cy, rInner, rOuter, pct) {
    const rad = ((pct / 100) * 360 - 90) * (Math.PI / 180);
    return {
      x1: (cx + rInner * Math.cos(rad)).toFixed(2),
      y1: (cy + rInner * Math.sin(rad)).toFixed(2),
      x2: (cx + rOuter * Math.cos(rad)).toFixed(2),
      y2: (cy + rOuter * Math.sin(rad)).toFixed(2),
    };
  }

  function initContextRing() {
    if (ringInitialized) return;
    const svg = $('ctxRingSvg');
    if (!svg) return;
    const ticks = [
      { pct: 45, col: 'var(--c-yellow)' },
      { pct: 60, col: 'var(--c-orange)' },
      { pct: 80, col: 'var(--c-red)' },
    ].map((t) => {
      const p = tickCoords(60, 60, RING_R - 8, RING_R + 8, t.pct);
      return `<line x1="${p.x1}" y1="${p.y1}" x2="${p.x2}" y2="${p.y2}" stroke="${t.col}" stroke-width="2" stroke-linecap="round" opacity="0.88"/>`;
    }).join('');

    svg.innerHTML = `
      <defs>
        <linearGradient id="ctxArcGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop id="ctxStop1" offset="0%" stop-color="var(--c-green)"/>
          <stop id="ctxStop2" offset="100%" stop-color="var(--c-green-2)"/>
        </linearGradient>
        <filter id="ctxGlow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="3" result="blur"/>
          <feMerge>
            <feMergeNode in="blur"/>
            <feMergeNode in="SourceGraphic"/>
          </feMerge>
        </filter>
      </defs>
      <circle class="ring-orbit" cx="60" cy="60" r="54" fill="none" stroke="var(--cm-muted)" stroke-width="1" stroke-dasharray="3 7" opacity="0.32"/>
      <circle cx="60" cy="60" r="${RING_R}" fill="none" stroke="var(--cm-track)" stroke-width="10"/>
      <circle id="ctxGlowArc" class="ring-glow" cx="60" cy="60" r="${RING_R}" fill="none"
        stroke="url(#ctxArcGrad)" stroke-width="11" filter="url(#ctxGlow)"
        stroke-dasharray="${RING_C.toFixed(2)}" stroke-dashoffset="${RING_C.toFixed(2)}"
        stroke-linecap="round" transform="rotate(-90 60 60)" opacity="0"/>
      <circle id="ctxMainArc" class="ring-arc" cx="60" cy="60" r="${RING_R}" fill="none"
        stroke="url(#ctxArcGrad)" stroke-width="10"
        stroke-dasharray="${RING_C.toFixed(2)}" stroke-dashoffset="${RING_C.toFixed(2)}"
        stroke-linecap="round" transform="rotate(-90 60 60)" opacity="0"/>
      ${ticks}
      <g id="ctxTipGroup" class="ring-tip-group" style="transform: rotate(0deg); opacity: 0;">
        <circle id="ctxTipDot" cx="60" cy="${60 - RING_R}" r="3.6" fill="var(--c-green-2)" filter="url(#ctxGlow)"/>
      </g>
      <text id="ctxPctText" x="60" y="57" text-anchor="middle" fill="var(--cm-fg)" font-size="18" font-weight="700" font-family="var(--cm-font)">--%</text>
      <text id="ctxSubText" x="60" y="73" text-anchor="middle" fill="var(--cm-muted)" font-size="9.5" font-family="var(--cm-font)">used</text>
    `;
    ringInitialized = true;
  }

  function flashIfChanged(key, elId, nextText) {
    const el = $(elId);
    if (!el) return;
    el.textContent = nextText;
    const prev = prevStats[key];
    prevStats[key] = nextText;
    if (!prev || prev === nextText || prefersReducedMotion()) return;
    const chip = el.parentElement;
    if (!chip) return;
    chip.classList.remove('is-updated');
    void chip.offsetWidth;
    chip.classList.add('is-updated');
  }

  function animateNumbers(targetPct, targetUsed, targetCap, available) {
    if (tweenRaf) {
      cancelAnimationFrame(tweenRaf);
      tweenRaf = 0;
    }
    const pctEl = $('ctxPctText');
    const tokEl = $('tokText');
    if (!available) {
      displayedPct = 0;
      displayedUsed = 0;
      displayedCap = 0;
      if (pctEl) pctEl.textContent = '--%';
      if (tokEl) tokEl.textContent = 'Waiting...';
      return;
    }

    const capChanged = displayedCap !== targetCap;
    const startPct = displayedPct;
    const startUsed = capChanged ? 0 : displayedUsed;
    displayedCap = targetCap;

    if (prefersReducedMotion() || (Math.abs(targetPct - startPct) < 0.05 && Math.abs(targetUsed - startUsed) < 1)) {
      displayedPct = targetPct;
      displayedUsed = targetUsed;
      if (pctEl) pctEl.textContent = `${targetPct.toFixed(1)}%`;
      if (tokEl) tokEl.textContent = `${fmtTokens(targetUsed)} / ${fmtTokens(targetCap)} tokens`;
      return;
    }

    const startTime = performance.now();
    const tick = (now) => {
      const progress = Math.min(1, (now - startTime) / TWEEN_MS);
      const eased = 1 - Math.pow(1 - progress, 3);
      const curPct = startPct + (targetPct - startPct) * eased;
      const curUsed = startUsed + (targetUsed - startUsed) * eased;
      displayedPct = curPct;
      displayedUsed = curUsed;
      if (pctEl) pctEl.textContent = `${curPct.toFixed(1)}%`;
      if (tokEl) tokEl.textContent = `${fmtTokens(curUsed)} / ${fmtTokens(targetCap)} tokens`;
      if (progress < 1) {
        tweenRaf = requestAnimationFrame(tick);
      } else {
        displayedPct = targetPct;
        displayedUsed = targetUsed;
        tweenRaf = 0;
      }
    };
    tweenRaf = requestAnimationFrame(tick);
  }

  function updateContextRing(pct, level, available) {
    initContextRing();
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    const [c1, c2] = levelPalette(level);
    const stop1 = $('ctxStop1');
    const stop2 = $('ctxStop2');
    const mainArc = $('ctxMainArc');
    const glowArc = $('ctxGlowArc');
    const tipGroup = $('ctxTipGroup');
    const tipDot = $('ctxTipDot');
    const barFill = $('ctxBarFill');

    if (stop1) stop1.setAttribute('stop-color', c1);
    if (stop2) stop2.setAttribute('stop-color', c2);
    if (tipDot) tipDot.setAttribute('fill', c2);

    const hasArc = available && clamped > 0.1;
    const offset = available ? RING_C * (1 - clamped / 100) : RING_C;
    const cap = clamped >= 99.5 ? 'butt' : 'round';

    if (mainArc) {
      mainArc.setAttribute('stroke-dashoffset', offset.toFixed(2));
      mainArc.setAttribute('stroke-linecap', cap);
      mainArc.style.opacity = hasArc ? '1' : '0';
    }
    if (glowArc) {
      glowArc.setAttribute('stroke-dashoffset', offset.toFixed(2));
      glowArc.setAttribute('stroke-linecap', cap);
      glowArc.style.opacity = hasArc ? '' : '0';
    }
    if (tipGroup) {
      const deg = (clamped / 100) * 360;
      tipGroup.style.transform = `rotate(${deg.toFixed(2)}deg)`;
      tipGroup.style.opacity = available && clamped > 0.2 && clamped < 99.5 ? '1' : '0';
    }
    if (barFill) {
      barFill.style.width = `${available ? clamped.toFixed(2) : 0}%`;
    }
  }

  function renderAvatar(d) {
    const card = $('avatarCard');
    const roleEl = $('avatarRole');
    const pillEl = $('avatarStatePill');
    const actEl = $('avatarActivity');
    const working = Boolean(d && d.agentStatus === 'working');
    if (card) {
      card.classList.toggle('is-working', working);
      card.classList.toggle('is-idle', !working);
    }
    if (roleEl) roleEl.textContent = d?.activeRole || '@lead';
    if (pillEl) pillEl.textContent = working ? 'Working' : 'Ready';
    if (actEl) actEl.textContent = d?.activityLabel || (working ? 'Working...' : 'Standby');
  }

  function renderContext(d) {
    renderAvatar(d);
    $('convInfo').textContent = d.conversationId ? `Conv: ${d.conversationId.slice(0, 8)}` : 'Conv: --';
    if (!d.available) {
      $('tokText').title = '';
      $('badge').textContent = 'Idle';
      $('badge').title = '';
      setLevelClasses($('dot'), 'green');
      setLevelClasses($('badge'), 'green');
      setLevelClasses($('ctxCard'), 'green');
      $('statInput').textContent = '--';
      $('statCache').textContent = '--';
      $('statOutput').textContent = '--';
      prevStats.input = '--';
      prevStats.cache = '--';
      prevStats.output = '--';
      $('statModel').textContent = '--';
      updateContextRing(0, 'green', false);
      animateNumbers(0, 0, 0, false);
      return;
    }

    const lvl = d.level || 'green';
    const pct = Math.max(0, Math.min(100, Number(d.percent || 0)));
    const used = Math.max(0, Number(d.usedTokens || 0));
    const cap = Math.max(1, Number(d.capacity || 1));

    $('tokText').title = `${used.toLocaleString()} / ${cap.toLocaleString()} tokens`;
    $('badge').textContent = d.labelTh || lvl;
    $('badge').title = d.adviceTh || d.label || '';
    setLevelClasses($('dot'), lvl);
    setLevelClasses($('badge'), lvl);
    setLevelClasses($('ctxCard'), lvl);

    $('barRole').setAttribute('aria-valuenow', String(pct));
    flashIfChanged('input', 'statInput', fmtTokens(d.inputTokens));
    flashIfChanged('cache', 'statCache', fmtTokens(d.cacheReadTokens));
    flashIfChanged('output', 'statOutput', fmtTokens(d.outputTokens));
    $('statModel').textContent = d.model || 'auto';
    $('statModel').title = d.model || 'auto';

    updateContextRing(pct, lvl, true);
    animateNumbers(pct, used, cap, true);
  }

  function bucketKey(gIdx, bIdx) {
    return `${gIdx}-${bIdx}`;
  }

  function renderQuota(q) {
    const list = $('quotaList');
    const btn = $('refreshQuota');
    if (btn && !spinHoldTimer) {
      btn.classList.toggle('is-spinning', Boolean(q.loading || q.refreshing));
    }

    if (q.loading && !q.available) {
      $('quotaStatus').textContent = 'Loading...';
      return;
    }
    if (!q.available || !Array.isArray(q.groups) || q.groups.length === 0) {
      $('quotaStatus').textContent = 'Unavailable';
      quotaSignature = '';
      list.innerHTML = `<div class="muted">${escHtml(q.reason || 'Quota data unavailable')}</div>`;
      return;
    }
    $('quotaStatus').textContent = q.refreshing ? 'Refreshing...' : 'Remaining';

    const nextSig = q.groups.map((g) => `${g.name}:${(g.buckets || []).map((b) => b.id).join(',')}`).join('|');
    if (nextSig !== quotaSignature) {
      quotaSignature = nextSig;
      list.innerHTML = q.groups.map((g, gIdx) => {
        const items = (g.buckets || []).map((b, bIdx) => {
          const pct = Math.max(0, Math.min(100, Number(b.remainingPct) || 0));
          const lvl = b.level || 'green';
          const color = levelColor(lvl);
          const rst = b.resetIn ? escHtml(b.resetIn) : 'Full';
          const key = bucketKey(gIdx, bIdx);
          return `
            <div class="q-pie-item" data-q-key="${key}" title="${escHtml(g.name)} ${escHtml(b.windowLabel)}: ${pct}% left${b.resetIn ? ` (resets in ${b.resetIn})` : ''}">
              <svg class="q-pie-svg" viewBox="0 0 68 68" aria-label="${pct}% left">
                <circle cx="34" cy="34" r="${QUOTA_R}" fill="none" stroke="var(--cm-track)" stroke-width="7"/>
                <circle class="q-pie-arc" data-q-arc="${key}" cx="34" cy="34" r="${QUOTA_R}" fill="none"
                  stroke="${color}" style="color: ${color}; opacity: ${pct > 0.2 ? '1' : '0'};" stroke-width="7"
                  stroke-dasharray="${QUOTA_C.toFixed(2)}" stroke-dashoffset="${QUOTA_C.toFixed(2)}"
                  stroke-linecap="${pct >= 99.5 ? 'butt' : 'round'}"
                  transform="rotate(-90 34 34)"/>
                <text class="q-pie-pct" data-q-pct="${key}" x="34" y="38" text-anchor="middle" fill="var(--cm-fg)" font-size="13" font-weight="700" font-family="var(--cm-font)">${pct}%</text>
              </svg>
              <div class="q-pie-meta">
                <span class="q-pie-win">${escHtml(b.windowLabel)}</span>
                <span class="q-pie-reset" data-q-rst="${key}">${rst}</span>
              </div>
            </div>
          `;
        }).join('');
        return `
          <div class="q-group">
            <div class="q-group-name">${escHtml(g.shortName || g.name)}</div>
            <div class="q-pies">${items}</div>
          </div>
        `;
      }).join('');

      requestAnimationFrame(() => {
        requestAnimationFrame(() => applyQuotaValues(q.groups));
      });
      return;
    }

    applyQuotaValues(q.groups);
  }

  function applyQuotaValues(groups) {
    groups.forEach((g, gIdx) => {
      (g.buckets || []).forEach((b, bIdx) => {
        const key = bucketKey(gIdx, bIdx);
        const pct = Math.max(0, Math.min(100, Number(b.remainingPct) || 0));
        const lvl = b.level || 'green';
        const color = levelColor(lvl);
        const offset = QUOTA_C * (1 - pct / 100);
        const item = document.querySelector(`[data-q-key="${key}"]`);
        const arc = document.querySelector(`[data-q-arc="${key}"]`);
        const pctEl = document.querySelector(`[data-q-pct="${key}"]`);
        const rstEl = document.querySelector(`[data-q-rst="${key}"]`);

        if (item) {
          item.title = `${g.name} ${b.windowLabel}: ${pct}% left${b.resetIn ? ` (resets in ${b.resetIn})` : ''}`;
        }
        if (arc) {
          arc.setAttribute('stroke', color);
          arc.style.color = color;
          arc.setAttribute('stroke-dashoffset', offset.toFixed(2));
          arc.setAttribute('stroke-linecap', pct >= 99.5 ? 'butt' : 'round');
          arc.style.opacity = pct > 0.2 ? '1' : '0';
        }
        if (pctEl) pctEl.textContent = `${pct}%`;
        if (rstEl) rstEl.textContent = b.resetIn ? b.resetIn : 'Full';
      });
    });
  }

  async function pollContext() {
    const beacon = $('liveBeacon');
    try {
      const q = new URLSearchParams();
      const conv = currentConv();
      if (conv) q.set('conversationId', conv);
      const cap = $('capSelect').value;
      if (cap) q.set('capacity', cap);
      if (etag) q.set('etag', etag);
      const res = await fetch(`/api/context?${q.toString()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.etag) etag = data.etag;
      if (!data.unchanged) renderContext(data);
      if (beacon) beacon.classList.remove('is-retry');
      $('pollInfo').textContent = `Live • ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    } catch {
      if (beacon) beacon.classList.add('is-retry');
      $('pollInfo').textContent = 'Retry';
    } finally {
      clearTimeout(ctxTimer);
      ctxTimer = setTimeout(pollContext, document.hidden ? HIDDEN_POLL_MS : POLL_MS);
    }
  }

  async function pollQuota(force = false) {
    try {
      const url = force ? '/api/quota?force=1' : '/api/quota';
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      renderQuota(data);
      clearTimeout(quotaTimer);
      quotaTimer = setTimeout(() => pollQuota(false), data.loading || data.refreshing ? 1200 : QUOTA_POLL_MS);
    } catch {
      renderQuota({ available: false, reason: 'Restart Antigravity once to enable /api/quota' });
      clearTimeout(quotaTimer);
      quotaTimer = setTimeout(() => pollQuota(false), 15000);
    }
  }

  $('capSelect').addEventListener('change', () => { etag = ''; pollContext(); });
  $('refreshQuota').addEventListener('click', () => {
    const btn = $('refreshQuota');
    btn.classList.add('is-spinning');
    clearTimeout(spinHoldTimer);
    spinHoldTimer = setTimeout(() => {
      spinHoldTimer = null;
      btn.classList.remove('is-spinning');
    }, 650);
    pollQuota(true);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { pollContext(); pollQuota(false); } });

  renderAvatar(null);
  initContextRing();
  updateContextRing(0, 'green', false);
  pollContext();
  pollQuota(false);
})();
