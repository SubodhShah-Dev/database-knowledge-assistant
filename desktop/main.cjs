const { app, BrowserWindow, dialog } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const HOST = '127.0.0.1';
const PORT = 4173;
const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2'
};

function startFrontendServer() {
  const root = app.isPackaged
    ? path.join(process.resourcesPath, 'frontend')
    : path.join(__dirname, '../apps/frontend/dist');

  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, `http://${HOST}:${PORT}`).pathname);
    let file = pathname === '/' ? path.join(root, 'index.html') : path.resolve(root, `.${pathname}`);
    if (!file.startsWith(`${root}${path.sep}`) && file !== path.join(root, 'index.html')) {
      response.writeHead(403).end('Forbidden');
      return;
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
    response.writeHead(200, { 'Content-Type': MIME_TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, HOST, () => resolve(server));
  });
}

async function createWindow() {
  try {
    await startFrontendServer();
  } catch (error) {
    await dialog.showMessageBox({
      type: 'error',
      title: 'Database Knowledge Assistant',
      message: `Could not start the desktop app on ${HOST}:${PORT}.`,
      detail: error.code === 'EADDRINUSE' ? 'Port 4173 is already in use. Close the other app using it and try again.' : error.message
    });
    app.quit();
    return;
  }

  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 920,
    minHeight: 640,
    title: 'Database Knowledge Assistant',
    backgroundColor: '#101114',
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  window.loadURL(`http://${HOST}:${PORT}`);
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
