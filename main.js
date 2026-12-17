const { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, shell } = require('electron');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');

const recordingsDirectory = () => path.join(app.getPath('videos'), 'ROCK STUDIO V1');
let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 980,
    minHeight: 700,
    backgroundColor: '#0b0d12',
    title: 'ROCK STUDIO V1',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  const loopbackSupported = process.platform === 'win32' || process.platform === 'darwin';
  sessionHandler(loopbackSupported);
  createWindow();

  globalShortcut.register('F9', () => mainWindow?.webContents.send('shortcut', 'toggle-recording'));
  globalShortcut.register('F8', () => mainWindow?.webContents.send('shortcut', 'stop-recording'));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

function sessionHandler(loopbackSupported) {
  const { session } = require('electron');
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const sources = await desktopCapturer.getSources({ types: ['screen'] });
    const primary = screen.getPrimaryDisplay();
    const source = sources.find(item => item.display_id === String(primary.id)) || sources[0];
    if (!source) {
      callback({});
      return;
    }
    callback(loopbackSupported && request.audio
      ? { video: source, audio: 'loopback' }
      : { video: source });
  });
}

ipcMain.handle('get-device-info', async () => {
  let gpuName = 'غير متاح';
  try {
    const gpu = await app.getGPUInfo('complete');
    gpuName = gpu.gpuDevice?.find(device => device.active)?.deviceString
      || gpu.gpuDevice?.[0]?.deviceString
      || gpuName;
  } catch {
    // GPU details may be unavailable on systems using a software renderer.
  }

  return {
    os: `${os.type()} ${os.release()}`,
    cpu: os.cpus()[0]?.model || 'غير معروف',
    cores: os.cpus().length,
    memory: Math.round(os.totalmem() / 1024 ** 3),
    gpu: gpuName,
    displays: screen.getAllDisplays().map((display, index) => ({
      name: index === 0 ? 'الشاشة الرئيسية' : `الشاشة ${index + 1}`,
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor)
    })),
    systemAudioSupported: process.platform === 'win32' || process.platform === 'darwin'
  };
});

ipcMain.handle('save-recording', async (_event, { bytes, extension = 'webm' }) => {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new Error('ملف التسجيل فارغ أو غير صالح.');
  }

  const directory = recordingsDirectory();
  await fs.mkdir(directory, { recursive: true });
  const timestamp = new Date().toISOString().replaceAll(':', '-').replace(/\.\d{3}Z$/, '');
  const filePath = path.join(directory, `ROCK-STUDIO-${timestamp}.${extension}`);
  await fs.writeFile(filePath, bytes);
  return filePath;
});

ipcMain.handle('list-recordings', async () => {
  const directory = recordingsDirectory();
  await fs.mkdir(directory, { recursive: true });
  const files = await fs.readdir(directory, { withFileTypes: true });
  const recordings = await Promise.all(files
    .filter(entry => entry.isFile() && /\.webm$/i.test(entry.name))
    .map(async entry => {
      const filePath = path.join(directory, entry.name);
      const info = await fs.stat(filePath);
      return {
        name: entry.name,
        path: filePath,
        size: info.size,
        createdAt: info.mtime.toISOString()
      };
    }));
  return recordings.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
});

ipcMain.handle('open-recording', async (_event, filePath) => {
  const directory = recordingsDirectory();
  if (path.dirname(filePath) !== directory || !/\.webm$/i.test(filePath)) {
    throw new Error('مسار التسجيل غير صالح.');
  }
  const error = await shell.openPath(filePath);
  if (error) throw new Error(error);
});

ipcMain.handle('delete-recording', async (_event, filePath) => {
  const directory = recordingsDirectory();
  if (path.dirname(filePath) !== directory || !/\.webm$/i.test(filePath)) {
    throw new Error('مسار التسجيل غير صالح.');
  }
  await fs.unlink(filePath);
});

ipcMain.on('recording-state', (_event, state) => {
  if (mainWindow && ['recording', 'idle'].includes(state)) {
    mainWindow.setTitle(state === 'recording' ? '● تسجيل جارٍ — ROCK STUDIO V1' : 'ROCK STUDIO V1');
  }
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});