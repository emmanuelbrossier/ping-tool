import { app, BrowserWindow } from "electron";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { assertHosts } from "../src/lib/hosts";
import { discoverMany, probeMany } from "../src/lib/probe.server";

const rendererRoot = normalize(join(__dirname, "renderer"));

function contentType(file: string): string {
  switch (extname(file)) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
    case ".mjs":
      return "text/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".json":
      return "application/json; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

function resolveFile(urlPath: string): string | null {
  const pathname = decodeURIComponent((urlPath.split("?")[0] ?? "/")).replace(/^\/+/, "");
  const relative = pathname === "" ? "index.html" : pathname;
  const full = normalize(join(rendererRoot, relative));
  const rootPrefix = rendererRoot.endsWith(sep) ? rendererRoot : rendererRoot + sep;
  if (full !== rendererRoot && !full.startsWith(rootPrefix)) return null;
  return full;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 64_000) {
        reject(new Error("Requête trop volumineuse."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function handleApi(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  if (path !== "/api/probe" && path !== "/api/paths") return false;
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Méthode refusée." });
    return true;
  }
  try {
    const raw = JSON.parse(await readBody(req)) as { hosts?: string[] };
    const hosts = assertHosts(raw.hosts ?? []);
    const result = path === "/api/probe" ? await probeMany(hosts) : await discoverMany(hosts);
    sendJson(res, 200, result);
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "Mesure impossible." });
  }
  return true;
}

function listen(): Promise<number> {
  const server = createServer(async (req, res) => {
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    if (await handleApi(req, res, path)) return;
    const file = resolveFile(path);
    if (!file) {
      res.writeHead(400);
      res.end();
      return;
    }
    try {
      const info = await stat(file);
      const target = info.isDirectory() ? join(file, "index.html") : file;
      const body = await readFile(target);
      res.writeHead(200, { "content-type": contentType(target) });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address && typeof address === "object") resolve(address.port);
      else reject(new Error("Port local introuvable."));
    });
  });
}

async function openWindow() {
  const port = await listen();
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: "#0e1412",
    title: "Pingouille",
    icon: join(__dirname, "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  await window.loadURL(`http://127.0.0.1:${port}/`);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(openWindow);
  app.on("window-all-closed", () => app.quit());
}
