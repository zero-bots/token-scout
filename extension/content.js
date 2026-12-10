// Adds a small "Scout" button when the page URL names a Solana mint. It only opens Token Scout in a new tab.
(() => {
  const RE = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;
  let btn;
  const find = () => (location.pathname.match(RE) || []).find((x) => x.length >= 32);
  const place = () => {
    const mint = find();
    if (!mint) { btn?.remove(); btn = null; return; }
    if (!btn) {
      btn = document.createElement("a");
      btn.target = "_blank"; btn.rel = "noopener";
      btn.textContent = "Scout this token";
      Object.assign(btn.style, { position: "fixed", right: "18px", bottom: "18px", zIndex: 2147483647, background: "#C6FF3D", color: "#0A0C0F", font: "700 14px system-ui, sans-serif", padding: "10px 16px", borderRadius: "999px", textDecoration: "none", boxShadow: "0 10px 30px rgba(0,0,0,.35)" });
      document.body.appendChild(btn);
    }
    btn.href = `https://scout.zerobots.network/?q=${mint}`;
  };
  place();
  let last = location.href;
  setInterval(() => { if (location.href !== last) { last = location.href; place(); } }, 800);
})();
