// TCGTempo marketing site settings: the ONE place to change when the app moves to a new domain
// (DEPLOY.md, "Marketing site"). Every link marked data-app in the pages is pointed at APP_URL
// plus its path. The pages' plain href holds the same default for visitors without JavaScript.
const APP_URL = "https://tcgtempo.skwirls.com";

for (const a of document.querySelectorAll("a[data-app]")) {
  a.href = APP_URL + (a.getAttribute("data-app") || "/");
}
