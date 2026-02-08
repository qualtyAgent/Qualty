(function () {
  const form = document.getElementById("check-form");
  const mintInput = document.getElementById("mint-input");
  const checkBtn = document.getElementById("check-btn");
  const errorEl = document.getElementById("check-error");
  const loadingEl = document.getElementById("check-loading");
  const resultEl = document.getElementById("check-result");

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  function cleanUrl(url) {
    try {
      const u = new URL(url.startsWith("http") ? url : "https://" + url);
      return u.hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  }

  function shortenAddress(addr) {
    if (!addr) return "";
    return addr.slice(0, 6) + "..." + addr.slice(-4);
  }

  function formatUsd(value) {
    if (!value) return "\u2014";
    if (value >= 1_000_000) return "$" + (value / 1_000_000).toFixed(2) + "M";
    if (value >= 1_000) return "$" + (value / 1_000).toFixed(1) + "K";
    return "$" + value.toFixed(2);
  }

  function showError(message) {
    errorEl.textContent = message;
    errorEl.classList.remove("hidden");
    loadingEl.classList.add("hidden");
    resultEl.classList.add("hidden");
  }

  function showLoading() {
    errorEl.classList.add("hidden");
    loadingEl.classList.remove("hidden");
    resultEl.classList.add("hidden");
    checkBtn.disabled = true;
    checkBtn.textContent = "Checking...";
  }

  function hideLoading() {
    loadingEl.classList.add("hidden");
    checkBtn.disabled = false;
    checkBtn.textContent = "Check";
  }

  function renderResult(data) {
    const token = data.token;
    const tier1 = data.tier1;
    const noWebsite = !tier1;

    // Image
    const imageHtml = token.image
      ? `<img class="result-image" src="${escapeHtml(token.image)}" alt="" onerror="this.outerHTML='<div class=\\'result-image placeholder\\'>?</div>'">`
      : `<div class="result-image placeholder">?</div>`;

    // Chain badge
    const chainLabel = token.chain === "base" ? "Base" : "Solana";
    const chainBadgeHtml = `<span class="chain-badge chain-${escapeHtml(token.chain)}">${chainLabel}</span>`;

    // Links
    let linksHtml = "";
    if (token.websites && token.websites.length > 0) {
      for (const w of token.websites) {
        const href = w.url.startsWith("http") ? w.url : "https://" + w.url;
        const label = w.label || cleanUrl(w.url);
        linksHtml += `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;
      }
    }
    if (token.dexUrl) {
      linksHtml += `<a href="${escapeHtml(token.dexUrl)}" target="_blank" rel="noopener">DexScreener</a>`;
    }
    if (token.twitter) {
      const handle = token.twitter.replace(/^https?:\/\/(x|twitter)\.com\//, "").replace(/^@/, "");
      linksHtml += `<a href="${escapeHtml(token.twitter)}" target="_blank" rel="noopener">@${escapeHtml(handle)}</a>`;
    }
    if (token.telegram) {
      linksHtml += `<a href="${escapeHtml(token.telegram)}" target="_blank" rel="noopener">Telegram</a>`;
    }

    // Domain badge
    let domainBadge = "";
    if (noWebsite) {
      domainBadge = `<span class="domain-badge domain-rejected">No Website</span>`;
    } else if (tier1.passed) {
      const badgeClass = tier1.domainType === "custom" ? "domain-custom" : "domain-dev";
      const label = tier1.domainType === "custom" ? "Custom Domain" : "Dev Platform";
      domainBadge = `<span class="domain-badge ${badgeClass}">${label}</span>`;
    } else {
      domainBadge = `<span class="domain-badge domain-rejected">${escapeHtml(tier1.reason || "Rejected")}</span>`;
    }

    // Twitter analysis section
    let twitterHtml = "";
    const tw = data.twitter;
    if (tw) {
      const verdictClass = "verdict-" + tw.verdict;
      const verdictLabel = tw.verdict.charAt(0).toUpperCase() + tw.verdict.slice(1);

      let claimsHtml = "";
      if (tw.claims && tw.claims.length > 0) {
        claimsHtml = '<div class="tw-tags"><span class="tw-tags-label">Claims:</span>';
        for (const c of tw.claims) {
          claimsHtml += `<span class="tw-tag tw-claim">${escapeHtml(c)}</span>`;
        }
        claimsHtml += "</div>";
      }

      let flagsHtml = "";
      if (tw.redFlags && tw.redFlags.length > 0) {
        flagsHtml = '<div class="tw-tags"><span class="tw-tags-label">Red flags:</span>';
        for (const f of tw.redFlags) {
          flagsHtml += `<span class="tw-tag tw-flag">${escapeHtml(f)}</span>`;
        }
        flagsHtml += "</div>";
      }

      const followersStr = tw.followers >= 1000
        ? (tw.followers / 1000).toFixed(1) + "K"
        : String(tw.followers);

      twitterHtml = `
        <div class="tw-analysis">
          <div class="tw-header">
            <span class="tw-title">X Analysis</span>
            <span class="tw-handle">@${escapeHtml(tw.handle)}</span>
            <span class="tw-followers">${followersStr} followers</span>
            <span class="tw-verdict ${verdictClass}">${verdictLabel}</span>
            <span class="tw-confidence">${tw.confidence}%</span>
          </div>
          <div class="tw-bio">${escapeHtml(tw.bio)}</div>
          <div class="tw-summary">${escapeHtml(tw.summary)}</div>
          ${claimsHtml}
          ${flagsHtml}
        </div>
      `;
    }

    const html = `
      <div class="result-card">
        <div class="result-top">
          ${imageHtml}
          <div class="result-info">
            <div class="result-header">
              <span class="result-name">${escapeHtml(token.name)}</span>
              <span class="result-symbol">$${escapeHtml(token.symbol)}</span>
              ${chainBadgeHtml}
              ${domainBadge}
            </div>
            <div class="result-links">${linksHtml}</div>
          </div>
        </div>
        <div class="result-meta">
          <span>Address: ${escapeHtml(shortenAddress(token.address))}</span>
          <span>MCap: ${formatUsd(token.marketCap)}</span>
          <span>Liq: ${formatUsd(token.liquidity)}</span>
        </div>
      </div>
      ${twitterHtml}
    `;

    resultEl.innerHTML = html;
    resultEl.classList.remove("hidden");
    errorEl.classList.add("hidden");
    loadingEl.classList.add("hidden");
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const address = mintInput.value.trim();
    if (!address) return;

    showLoading();

    try {
      const res = await fetch(`/api/check/${encodeURIComponent(address)}`);
      const data = await res.json();

      hideLoading();

      if (data.error && !data.token) {
        showError(data.error);
        return;
      }

      renderResult(data);
    } catch (err) {
      hideLoading();
      showError("Failed to check token. Please try again.");
    }
  });
})();
