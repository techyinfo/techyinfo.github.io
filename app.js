import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./auth-config.js";

const demoGames = [
  { id: "starlight-runner", title: "Starlight Runner", genre: "Arcade shooter", version: "Demo", description: "Pilot the DJ-1 fighter through distant sector belts.", glyph: "SR", accent: "#214b5a", demo: true },
  { id: "drift-zero", title: "Drift Zero", genre: "Racing", version: "Demo", description: "Master tight switchbacks and chase your best lap.", glyph: "DZ", accent: "#59422a", demo: true },
  { id: "dungeon-forger", title: "Dungeon Forger", genre: "Action RPG", version: "Demo", description: "Build dungeon rooms, place traps, and play together.", glyph: "DF", accent: "#263f58", demo: true }
];

const byId = (id) => document.getElementById(id);
const stored = (key, fallback = "") => localStorage.getItem(key) ?? fallback;
const installedKey = (id) => `installed:${id}`;
let games = demoGames;
let activeId = "";
let toastTimer;
let refreshTimer;
let authBusy = false;
let currentAuthMode = "signin";
let pendingEmail = "";
let pendingAccountMode = "signin";

const authSessionKey = "djLabs.authSession.v2";
const authConfigured = () => {
  try {
    const url = new URL(SUPABASE_URL);
    return url.protocol === "https:" &&
      !SUPABASE_URL.includes("YOUR_PROJECT_ID") &&
      !SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY") &&
      !SUPABASE_ANON_KEY.toLowerCase().includes("service_role");
  } catch {
    return false;
  }
};

function readAuthSession() {
  try {
    return JSON.parse(localStorage.getItem(authSessionKey) || "null");
  } catch {
    localStorage.removeItem(authSessionKey);
    return null;
  }
}

function saveAuthSession(session) {
  if (!session?.access_token || !session?.refresh_token) {
    throw new Error("Authentication did not return a valid session.");
  }
  const expiresAt = session.expires_at || Math.floor(Date.now() / 1000) + Number(session.expires_in || 3600);
  const saved = { ...session, expires_at: Number(expiresAt) };
  localStorage.setItem(authSessionKey, JSON.stringify(saved));
  return saved;
}

function clearAuthSession() {
  localStorage.removeItem(authSessionKey);
  clearInterval(refreshTimer);
}

async function authRequest(path, { method = "GET", body, accessToken } = {}) {
  if (!authConfigured()) {
    throw new Error("Email sign-in isn't set up yet. You can browse and download as a guest.");
  }
  const response = await fetch(`${SUPABASE_URL.replace(/\/+$/, "")}/auth/v1${path}`, {
    method,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${accessToken || SUPABASE_ANON_KEY}`,
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const result = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(result?.msg || result?.message || result?.error_description || "Authentication request failed. Check your details and try again.");
  }
  return result;
}

async function refreshAuthSession(session) {
  const result = await authRequest("/token?grant_type=refresh_token", {
    method: "POST",
    body: { refresh_token: session.refresh_token }
  });
  return saveAuthSession(result);
}

function setAuthStatus(message, isError = false, isSuccess = false) {
  const status = byId("authStatus");
  status.textContent = message;
  status.classList.toggle("error", isError);
  status.classList.toggle("success", isSuccess);
}

function setAuthMode(mode) {
  currentAuthMode = mode;
  const configured = authConfigured();
  const signup = mode === "signup";
  const verifyCode = mode === "verify-code";
  byId("authEyebrow").textContent = signup ? "JOIN THE STUDIO" : verifyCode ? "CHECK YOUR INBOX" : "MEMBER ACCESS";
  byId("authHeading").textContent = signup ? "Create your account" : verifyCode ? "Enter your code" : "Welcome back";
  byId("authIntro").textContent = signup
    ? "We’ll email you a code to create your account."
    : verifyCode
      ? `Enter the 6-digit code sent to ${pendingEmail}.`
      : "Signing in is optional. Enter your email to get a secure sign-in code.";
  byId("authEmail").readOnly = verifyCode;
  byId("authEmail").disabled = !configured;
  byId("codeField").classList.toggle("hidden", !verifyCode);
  byId("authCode").required = verifyCode;
  byId("authCode").disabled = !configured;
  byId("authSwitch").classList.toggle("hidden", verifyCode || !configured);
  byId("changeEmail").classList.toggle("hidden", !verifyCode || !configured);
  byId("resendCode").classList.toggle("hidden", !verifyCode || !configured);
  byId("authSwitch").textContent = signup ? "Sign in instead" : "Create an account";
  byId("authSubmit").textContent = !configured ? "SIGN-IN NOT AVAILABLE" : signup ? "SEND ACCOUNT CODE" : verifyCode ? "VERIFY & SIGN IN" : "SEND SIGN-IN CODE";
  byId("authSubmit").disabled = !configured;
  setAuthStatus(configured ? "" : "Email sign-in isn't set up yet. Browsing and downloads work without an account.");
  if (configured) (verifyCode ? byId("authCode") : byId("authEmail")).focus();
}

function showAuthGate(message = "") {
  byId("authGate").classList.add("auth-modal");
  byId("authGate").classList.remove("hidden");
  if (message) setAuthStatus(message, true);
}

function closeAuthGate() {
  byId("authGate").classList.add("hidden");
  byId("authGate").classList.remove("auth-modal");
}

function setGuestAccount() {
  byId("accountEmail").textContent = "GUEST";
  byId("accountStatus").textContent = "GUEST · SIGN IN OPTIONAL";
  byId("accountAvatar").textContent = "G";
  byId("accountButton").title = "Sign in (optional)";
}

async function enterLauncher(session) {
  closeAuthGate();
  const email = session.user?.email || "PLAYER";
  byId("accountEmail").textContent = email;
  byId("accountStatus").textContent = "ONLINE · SIGN OUT";
  byId("accountAvatar").textContent = email.slice(0, 1).toUpperCase();
  byId("accountButton").title = "Sign out";
  startSessionRefresh();
}

function startSessionRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(async () => {
    const session = readAuthSession();
    if (!session || session.expires_at > Math.floor(Date.now() / 1000) + 60) return;
    try {
      await refreshAuthSession(session);
    } catch (error) {
      clearAuthSession();
      setGuestAccount();
      closeAuthGate();
      toast(`Session expired; continuing as a guest. ${error.message}`);
    }
  }, 30_000);
}

async function initializeAuth() {
  render();
  setGuestAccount();
  if (stored("catalogUrl")) {
    loadCatalog(stored("catalogUrl")).catch((error) => {
      byId("settingsMessage").textContent = `Catalog could not be loaded: ${error.message}`;
      byId("settingsMessage").className = "settings-message error";
    });
  }
  const existing = readAuthSession();
  if (!existing || !authConfigured()) return;
  try {
    const session = existing.expires_at <= Math.floor(Date.now() / 1000) + 60
      ? await refreshAuthSession(existing)
      : existing;
    const user = await authRequest("/user", { accessToken: session.access_token });
    await enterLauncher({ ...session, user });
  } catch (error) {
    clearAuthSession();
    setGuestAccount();
    toast(`Session expired; continuing as a guest. ${error.message}`);
  }
}

function nativeInvoke(command, args) {
  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke) throw new Error("Game installs are available in the DJ Labs desktop app.");
  return invoke(command, args);
}

function toast(message) {
  const node = byId("toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), 3200);
}

function installedVersion(game) {
  return localStorage.getItem(installedKey(game.id)) || "";
}

function hasUpdate(game) {
  const version = installedVersion(game);
  return Boolean(version && version !== game.version);
}

function render() {
  const query = byId("search").value.trim().toLowerCase();
  const visible = games.filter((game) => `${game.title} ${game.genre}`.toLowerCase().includes(query));
  byId("libraryCount").textContent = String(games.length);
  byId("heroGames").textContent = `${games.length} GAME${games.length === 1 ? "" : "S"}`;
  byId("sideGames").innerHTML = games.length ? games.map((game) => `
    <button class="side-game ${activeId === game.id ? "active" : ""}" data-game="${escapeAttribute(game.id)}">
      <span class="mini-art">${escapeHtml(game.glyph || game.title.slice(0, 2))}</span><span>${escapeHtml(game.title)}</span>
    </button>`).join("") : `<p class="side-empty">Connect a catalog feed to see your games here.</p>`;
  byId("gamesGrid").innerHTML = visible.length ? visible.map((game) => renderCard(game)).join("") :
    `<div class="empty-card">${games.length ? "No games match your search." : "Your collection is waiting. Connect a catalog feed in Settings to add your games."}</div>`;
  byId("updatesList").innerHTML = games.length ? games.map((game) => {
    const update = hasUpdate(game);
    return `<article class="update-row"><div><strong>${escapeHtml(game.title)}</strong><p>${update ? `Update available: ${escapeHtml(game.version)} (installed ${escapeHtml(installedVersion(game))})` : `Latest catalog version: ${escapeHtml(game.version)}`}</p></div><small>${update ? "UPDATE READY" : "UP TO DATE"}</small></article>`;
  }).join("") : `<div class="empty-card">Connect your catalog feed to check for game updates.</div>`;
  const ready = games.some((game) => installedVersion(game) && hasUpdate(game));
  byId("heroUpdates").textContent = ready ? "UPDATES AVAILABLE" : (games.length ? "UP TO DATE" : "READY WHEN YOU ARE");
  byId("catalogStatus").textContent = games.some((game) => !game.demo) ? "Connected" : "Not connected";
  byId("dockStatus").textContent = games.some((game) => !game.demo) ? "CATALOG CONNECTED" : "READY · ADD A CATALOG";
  const active = games.find((game) => game.id === activeId);
  if (!active && games.length) activeId = games[0].id;
  document.querySelectorAll("[data-game]").forEach((button) => button.addEventListener("click", () => {
    const game = games.find((item) => item.id === button.dataset.game);
    if (game) showGame(game);
  }));
  document.querySelectorAll("[data-details]").forEach((button) => button.addEventListener("click", () => {
    const game = games.find((item) => item.id === button.dataset.details);
    if (game) {
      showGame(game);
      document.querySelector(".content").scrollTo({ top: 0, behavior: "smooth" });
    }
  }));
  document.querySelectorAll("[data-install]").forEach((button) => button.addEventListener("click", () => installGame(button.dataset.install)));
  document.querySelectorAll("[data-launch]").forEach((button) => button.addEventListener("click", () => launchGame(button.dataset.launch)));
  document.querySelectorAll("[data-save-path]").forEach((button) => button.addEventListener("click", () => saveGamePath(button.dataset.savePath)));
}

function renderCard(game) {
  const version = installedVersion(game);
  const update = hasUpdate(game);
  const path = stored(`path:${game.id}`);
  const available = !game.demo && game.installerUrl && game.sha256;
  const action = version
    ? `<button class="small-btn play" data-launch="${escapeAttribute(game.id)}">PLAY</button>${update ? `<button class="small-btn" data-install="${escapeAttribute(game.id)}">UPDATE</button>` : ""}`
    : `<button class="small-btn" data-install="${escapeAttribute(game.id)}" ${available ? "" : "disabled"}>${game.demo ? "PREVIEW" : "INSTALL"}</button>`;
  return `<article class="game-card" style="--accent:${safeColor(game.accent)}">
    <div class="card-art"><span class="card-glyph">${escapeHtml(game.glyph || game.title.slice(0, 2))}</span><span class="card-status">${version ? (update ? "UPDATE AVAILABLE" : "INSTALLED") : (game.demo ? "SAMPLE TITLE" : "NOT INSTALLED")}</span></div>
    <div class="card-body"><div class="card-title-row"><h3>${escapeHtml(game.title)}</h3><span class="favorite">✦</span></div>
      <p class="card-meta">${escapeHtml(game.genre)} · ${escapeHtml(version || game.version)}</p>
      <p class="card-description">${escapeHtml(game.description || "Game details coming soon.")}</p>
      <button class="detail-link" data-details="${escapeAttribute(game.id)}">VIEW DETAILS <span aria-hidden="true">→</span></button>
      <div class="card-controls">${version ? `<input data-path="${escapeAttribute(game.id)}" value="${escapeAttribute(path)}" placeholder="Full path to installed game .exe" aria-label="Installed game executable path"><button class="small-btn" data-save-path="${escapeAttribute(game.id)}">SAVE</button>` : ""}${action}</div>
    </div></article>`;
}

function showGame(game) {
  activeId = game.id;
  byId("heroTitle").innerHTML = escapeHtml(game.title).replace(" ", "<br>");
  byId("heroDesc").textContent = game.description || "A DJ Labs game, ready for your next play session.";
  byId("heroStatus").textContent = installedVersion(game) ? (hasUpdate(game) ? "UPDATE AVAILABLE" : "READY TO PLAY") : "IN YOUR COLLECTION";
  byId("heroAction").textContent = installedVersion(game) ? "PLAY GAME" : (game.demo ? "CONNECT CATALOG" : "INSTALL GAME");
  byId("heroAction").onclick = () => installedVersion(game) ? launchGame(game.id) : (game.demo ? switchView("settings") : installGame(game.id));
  render();
}

async function installGame(id) {
  const game = games.find((item) => item.id === id);
  if (!game || game.demo || !game.installerUrl || !game.sha256) {
    toast("Add this game's HTTPS installer URL and SHA-256 to your catalog.");
    return;
  }
  if (!window.__TAURI__) {
    const link = document.createElement("a");
    link.href = game.installerUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.click();
    toast(`Downloading ${game.title}. Open the downloaded installer to install it.`);
    return;
  }
  try {
    byId("dockStatus").textContent = `DOWNLOADING ${game.title.toUpperCase()}`;
    toast(`Downloading ${game.title} installer…`);
    const result = await nativeInvoke("download_and_install", {
      gameId: game.id, url: game.installerUrl, sha256: game.sha256, installerType: game.installerType
    });
    if (result !== 0) throw new Error(`Installer exited with code ${result}.`);
    localStorage.setItem(installedKey(game.id), game.version);
    render();
    toast(`${game.title} setup finished. Add its .exe path to enable Play.`);
  } catch (error) {
    toast(error.message || "Install failed.");
  } finally {
    byId("dockStatus").textContent = games.some((item) => !item.demo) ? "CATALOG CONNECTED" : "READY · ADD A CATALOG";
  }
}

async function launchGame(id) {
  const path = stored(`path:${id}`);
  if (!path) {
    toast("Enter the installed game's full .exe path, then select Save.");
    return;
  }
  try {
    await nativeInvoke("launch_game", { executablePath: path });
    toast("Game launched.");
  } catch (error) {
    toast(error.message || "Could not launch game.");
  }
}

function saveGamePath(id) {
  const input = document.querySelector(`[data-path="${CSS.escape(id)}"]`);
  const path = input?.value.trim();
  if (!path || !path.toLowerCase().endsWith(".exe")) {
    toast("Enter the full path to the game's .exe file.");
    return;
  }
  localStorage.setItem(`path:${id}`, path);
  toast("Game path saved.");
}

async function loadCatalog(url) {
  const cleanUrl = url.trim();
  if (!cleanUrl.startsWith("https://")) throw new Error("Catalog URL must start with https://");
  let catalog;
  if (window.__TAURI__) {
    catalog = await nativeInvoke("fetch_catalog", { feedUrl: cleanUrl });
  } else {
    const response = await fetch(cleanUrl);
    if (!response.ok) throw new Error(`Catalog request failed (${response.status}).`);
    catalog = await response.json();
  }
  if (!catalog.games || !Array.isArray(catalog.games)) throw new Error("Catalog JSON must contain a games array.");
  games = catalog.games.map((game) => ({ ...game, demo: false }));
  if (games.some((game) => !game.id || !game.title || !game.version || !game.installerUrl || !game.sha256 || !["exe", "msi"].includes(game.installerType))) {
    throw new Error("Each game needs id, title, version, installerUrl, sha256, and installerType (exe or msi).");
  }
  localStorage.setItem("catalogUrl", cleanUrl);
  activeId = games[0]?.id || "";
  byId("settingsMessage").textContent = `Loaded ${games.length} game${games.length === 1 ? "" : "s"}.`;
  byId("settingsMessage").className = "settings-message";
  render();
  if (games[0]) showGame(games[0]);
}

function switchView(name) {
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("hidden", view.id !== `view-${name}`));
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.view === name));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}
function escapeAttribute(value) { return escapeHtml(value); }
function safeColor(value) { return /^#[0-9a-f]{6}$/i.test(value || "") ? value : "#284253"; }

async function submitAuth(event) {
  event.preventDefault();
  if (!authConfigured()) {
    setAuthStatus("Email sign-in isn't set up yet. Browsing and downloads work without an account.");
    return;
  }
  if (authBusy) return;
  authBusy = true;
  byId("authSubmit").disabled = true;
  setAuthStatus("");

  try {
    if (currentAuthMode === "signin" || currentAuthMode === "signup") {
      pendingEmail = byId("authEmail").value.trim();
      pendingAccountMode = currentAuthMode;
      await authRequest("/otp", {
        method: "POST",
        body: { email: pendingEmail, create_user: currentAuthMode === "signup" }
      });
      setAuthMode("verify-code");
      setAuthStatus(`We sent a 6-digit code to ${pendingEmail}. Check your inbox.`, false, true);
      return;
    }

    if (currentAuthMode === "verify-code") {
      const code = byId("authCode").value.trim();
      if (!/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit code from your email.");
      const session = saveAuthSession(await authRequest("/verify", {
        method: "POST",
        body: { email: pendingEmail, token: code, type: "email" }
      }));
      const user = session.user || await authRequest("/user", { accessToken: session.access_token });
      await enterLauncher({ ...session, user });
    }
  } catch (error) {
    setAuthStatus(error.message || "Could not complete the request. Please try again.", true);
  } finally {
    authBusy = false;
    byId("authSubmit").disabled = false;
  }
}

async function resendEmailCode() {
  if (authBusy) return;
  authBusy = true;
  byId("resendCode").disabled = true;
  setAuthStatus("");
  try {
    await authRequest("/otp", {
      method: "POST",
      body: { email: pendingEmail, create_user: pendingAccountMode === "signup" }
    });
    setAuthStatus(`A new 6-digit code was sent to ${pendingEmail}.`, false, true);
  } catch (error) {
    setAuthStatus(error.message || "Could not resend your code.", true);
  } finally {
    authBusy = false;
    byId("resendCode").disabled = false;
  }
}

async function signOut() {
  const session = readAuthSession();
  clearAuthSession();
  setGuestAccount();
  closeAuthGate();
  if (session?.access_token) {
    try {
      await authRequest("/logout", { method: "POST", accessToken: session.access_token });
    } catch (error) {
      toast(`Signed out on this device, but server sign-out failed: ${error.message}`);
      return;
    }
  }
}

document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.view)));
byId("search").addEventListener("input", render);
byId("feedUrl").value = stored("catalogUrl");
byId("saveFeed").addEventListener("click", async () => {
  const message = byId("settingsMessage");
  message.textContent = "Connecting to catalog…";
  message.className = "settings-message";
  try {
    await loadCatalog(byId("feedUrl").value);
    toast("Game catalog connected.");
  } catch (error) {
    message.textContent = error.message || "Could not load catalog.";
    message.className = "settings-message error";
  }
});
byId("heroAction").addEventListener("click", () => switchView("settings"));
byId("authForm").addEventListener("submit", submitAuth);
byId("authSwitch").addEventListener("click", () => {
  setAuthMode(currentAuthMode === "signup" ? "signin" : "signup");
});
byId("resendCode").addEventListener("click", resendEmailCode);
byId("changeEmail").addEventListener("click", () => {
  byId("authCode").value = "";
  setAuthMode(pendingAccountMode);
});
byId("accountButton").addEventListener("click", () => {
  if (readAuthSession()) {
    signOut();
    return;
  }
  showAuthGate();
  setAuthMode("signin");
});
byId("closeAuth").addEventListener("click", closeAuthGate);
byId("authGate").addEventListener("click", (event) => {
  if (event.target === byId("authGate")) closeAuthGate();
});
initializeAuth();
