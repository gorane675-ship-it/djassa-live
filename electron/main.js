// Djassa Live — application de bureau (Windows / Mac)
const { app, BrowserWindow, shell, Menu } = require("electron");
const path = require("path");
// mises à jour automatiques : l'appli charge le site en ligne.
// electron/target.json (créé pour l'application Djassa Admin) choisit la page et le titre.
let TARGET = { url: "https://djassa-live.vercel.app/index.html", local: "index.html", title: "Djassa Live", width: 480 };
try { TARGET = { ...TARGET, ...require("./target.json") }; } catch (e) {}
const SITE = TARGET.url;

function createWindow() {
  const win = new BrowserWindow({
    width: TARGET.width,
    height: 900,
    minWidth: 360,
    minHeight: 600,
    title: TARGET.title,
    backgroundColor: "#fff8f0",
    icon: path.join(__dirname, "..", "build", TARGET.icon || "icon.png"),
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  Menu.setApplicationMenu(null);
  const local = () => win.loadFile(path.join(__dirname, "..", "www", TARGET.local));
  // En ligne : dernière version publiée. Hors ligne ou site indisponible : version incluse dans l'installateur.
  win.webContents.on("did-fail-load", (_e, code, _d, url, isMain) => { if (isMain && url.startsWith("http")) local(); });
  win.loadURL(SITE).catch(local);
  // Les liens externes s'ouvrent dans le navigateur
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
