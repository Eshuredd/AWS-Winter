(() => {
  const root = document.documentElement;
  const themeKey = "kohra-theme";
  let preference;
  try {
    const saved = localStorage.getItem(themeKey) ?? localStorage.getItem("kohra-driver-theme");
    if (saved === "light" || saved === "dark") preference = saved;
  } catch {}
  const activeTheme = () => preference ?? "light";  // light unless the visitor picked dark
  root.dataset.theme = activeTheme();

  document.addEventListener("DOMContentLoaded", () => {
    const toggle = document.querySelector("#theme-toggle");
    const themeColor = document.querySelector('meta[name="theme-color"]');
    const render = () => {
      const theme = activeTheme();
      const changed = root.dataset.theme !== theme;
      root.dataset.theme = theme;
      themeColor.content = getComputedStyle(root).getPropertyValue("--page").trim();
      toggle.textContent = theme === "light" ? "Use dark mode" : "Use light mode";
      if (changed) document.dispatchEvent(new Event("kohra-theme-change"));
    };
    render();
    toggle.addEventListener("click", () => {
      preference = activeTheme() === "light" ? "dark" : "light";
      try { localStorage.setItem(themeKey, preference); } catch {}
      // swap colours in one frame: without this, every button, tab and row fades through its own transition
      root.classList.add("theme-switching");
      render();
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switching")));
    });
    window.addEventListener("storage", (event) => {
      if (event.key !== themeKey && event.key !== null) return;
      preference = event.newValue === "light" || event.newValue === "dark" ? event.newValue : undefined;
      render();
    });
  });
})();
