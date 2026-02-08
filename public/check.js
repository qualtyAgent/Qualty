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

  function resolveImageUrl(image) {
    if (!image) return null;
    if (image.startsWith("http")) return image;
    if (image.startsWith("ipfs://")) {
      return "https://cf-ipfs.com/ipfs/" + image.slice(7);
    }
    return image;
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
    return addr.slice(0, 4) + "..." + addr.slice(-4);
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

    const imageUrl = resolveImageUrl(token.image);
    const imageHtml = imageUrl
      ? `<img class="result-image" src="${escapeHtml(imageUrl)}" alt="" onerror="this.outerHTML='<div class=\\'result-image placeholder\\'>?</div>'">`
      : `<div class="result-image placeholder">?</div>`;

    // Links
    let linksHtml = "";
    if (token.website) {
      const href = token.website.startsWith("http") ? token.website : "https://" + token.website;
      linksHtml += `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(cleanUrl(token.website))}</a>`;
    }
    linksHtml += `<a href="https://pump.fun/coin/${escapeHtml(token.mint)}" target="_blank" rel="noopener">pump.fun</a>`;
    if (token.twitter) {
      const handle = token.twitter.replace(/^https?:\/\/(x|twitter)\.com\//, "").replace(/^@/, "");
      linksHtml += `<a href="https://x.com/${escapeHtml(handle)}" target="_blank" rel="noopener">@${escapeHtml(handle)}</a>`;
    }
    if (token.telegram) {
      const tg = token.telegram.replace(/^https?:\/\/t\.me\//, "");
      linksHtml += `<a href="https://t.me/${escapeHtml(tg)}" target="_blank" rel="noopener">Telegram</a>`;
    }

    // Domain badge
    let domainBadge = "";
    if (tier1.passed) {
      const badgeClass = tier1.domainType === "custom" ? "domain-custom" : "domain-dev";
      const label = tier1.domainType === "custom" ? "Custom Domain" : "Dev Platform";
      domainBadge = `<span class="domain-badge ${badgeClass}">${label}</span>`;
    } else {
      domainBadge = `<span class="domain-badge domain-rejected">${escapeHtml(tier1.reason || "Rejected")}</span>`;
    }

    const html = `
      <div class="result-card">
        <div class="result-top">
          ${imageHtml}
          <div class="result-info">
            <div class="result-header">
              <span class="result-name">${escapeHtml(token.name)}</span>
              <span class="result-symbol">$${escapeHtml(token.symbol)}</span>
              ${domainBadge}
            </div>
            <div class="result-description">${escapeHtml(token.description || "")}</div>
            <div class="result-links">${linksHtml}</div>
          </div>
        </div>
        <div class="result-meta">
          <span>Mint: ${escapeHtml(shortenAddress(token.mint))}</span>
          <span>Creator: ${escapeHtml(shortenAddress(token.creator))}</span>
          <span>MCap: ${token.marketCapSol ? token.marketCapSol.toFixed(2) + " SOL" : "\u2014"}</span>
        </div>
      </div>
    `;

    resultEl.innerHTML = html;
    resultEl.classList.remove("hidden");
    errorEl.classList.add("hidden");
    loadingEl.classList.add("hidden");
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mint = mintInput.value.trim();
    if (!mint) return;

    showLoading();

    try {
      const res = await fetch(`/api/check/${encodeURIComponent(mint)}`);
      const data = await res.json();

      hideLoading();

      if (data.error) {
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
