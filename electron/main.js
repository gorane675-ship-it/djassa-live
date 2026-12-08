// Djassa Live — application de bureau (Windows / Mac)
const { app, BrowserWindow, shell, Menu } = require("electron");
const path = require("path");
const SITE = "https://djassa-live.vercel.app/index.html"; // mises à jour automatiques : l'appli charge le site en ligne

function createWindow() {
  const win = new BrowserWindow({
    width: 480,
    height: 900,
    minWidth: 360,
    minHeight: 600,
    title: "Djassa Live",
    backgroundColor: "#fff8f0",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  Menu.setApplicationMenu(null);
  const local = () => win.loadFile(path.join(__dirname, "..", "www", "index.html"));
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
