document.getElementById("f").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = document.getElementById("q").value.trim();
  if (q) chrome.tabs.create({ url: `https://scout.zerobots.network/?q=${encodeURIComponent(q)}` });
});
