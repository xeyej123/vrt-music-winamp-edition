const path = require('path');
const url = require('url');
const fs = require('fs');
const electron = require('electron');
const PRODUCT_NAME = 'Yaamp Modern';
const NATIVE_ONLY = require('./package.json').yaampNativeOnly === true;
const WINAMP_DOWNLOAD = 'https://meggamusic.co.uk/winamp/Winamp_Download.htm';
electron.app.setName(PRODUCT_NAME);

if (process.env.PORTABLE_EXECUTABLE_DIR) electron.app.setPath('userData', path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'Yaamp-Modern-data'));
const interceptStreamProtocol = require('./src/node/protocol.js');
const { createApiServer, stopApiServer } = require('./src/node/api-server.js');
const userData = require('./src/node/user-data');
const mainWindowRef = require('./src/node/main-window');
const { touchBar } = require('./src/node/touch-bar');
const { registerIpcHandlers } = require('./src/node/ipc');

const { app, BrowserWindow } = electron;


// раскомментировать для отображения дебаг панели
// require('electron-debug')({ showDevTools: true, devToolsMode: 'undocked' })

function registerProtocol() {
  electron.protocol.interceptStreamProtocol(
    'file',
    interceptStreamProtocol(),
    (error) => {
      if (error) {
        console.error('Failed to register protocol');
      }
    },
  );
  app.commandLine.appendSwitch('disable-features', 'OutOfBlinkCors');
}

function createWindow() {
  registerProtocol();

  userData.getSettingsFromFile().then(() => {
    const win = new BrowserWindow({
      width: 800,
      height: 600,
      transparent: true,
      useContentSize: false,
      frame: false,
      hasShadow: false,
      show: false,
      resizable: true,
      fullscreenable: false,
      // macOS: клик по неактивному окну сразу срабатывает, а не только активирует его.
      acceptFirstMouse: true,
      icon: path.join(__dirname, 'res/icon.png'),
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false,
        enableRemoteModule: true,
        webSecurity: false,
        preload: path.join(__dirname, 'src/node/preload.js'),
      },
    });

    mainWindowRef.set(win);

    win.loadURL(url.format({
      pathname: './dist/index.html',
      protocol: 'file:',
      slashes: true,
    }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    win.setTouchBar(touchBar);

    win.once('ready-to-show', () => {
      win.webContents.setZoomFactor(userData.settingsData.zoom ? userData.settingsData.zoom : 1);
      win.show();


      if (userData.settingsData.api && userData.settingsData.api.enabled) {
        createApiServer(userData.settingsData.api.port || 8080, win);
      }
    });

    win.on('closed', () => {
      stopApiServer();
      mainWindowRef.set(null);
    });
  });
}

let nativeActive = false;
let login;
let sessionPromise;
function createLogin() {
  if (login) {login.focus();return sessionPromise;}
  let finish;
  let signedIn = false;
  sessionPromise = new Promise(resolve => {finish = resolve;});
  login = new BrowserWindow({ parent: mainWindowRef.get() || undefined, width: 540, height: 720,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, partition: 'yaamp-oauth' } });
  login.removeMenu();
  login.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  let saving = false;
  async function redirect(event, address) {
    const target = new URL(address);
    if (target.origin !== 'https://music.yandex.ru' || !target.hash) return;
    const token = new URLSearchParams(target.hash.slice(1)).get('access_token');
    if (!token) return;
    event.preventDefault();
    if (saving) return;
    saving = true;
    try {
      await fs.promises.writeFile(userData.tokenPath, await require('./src/node/credentials').encrypt(token));
      await userData.getTokenFromFile();
      signedIn = Boolean(userData.yaAuthToken);
      login?.close();
      mainWindowRef.get()?.webContents.send("signedInChanged",signedIn);
    } catch {
      saving = false;
      electron.dialog.showErrorBox('Яндекс Музыка', 'Не удалось сохранить сеанс в защищённом хранилище.');
    }
  }
  login.webContents.on('will-redirect', redirect);
  login.webContents.on('will-navigate', redirect);
  login.webContents.on('did-navigate-in-page', redirect);
  login.on('closed', () => { login = null; finish(signedIn); });
  login.loadURL('https://oauth.yandex.ru/authorize?response_type=token&client_id=23cabbbdc6cd418abb4b39c32c41195d').catch(() => {
    if (!saving && login) electron.dialog.showErrorBox('Яндекс Музыка', 'Страница входа недоступна.');
  });
  return sessionPromise;
}

async function findWinamp(native) {
  while (!native.available()) {
    const choice = await electron.dialog.showMessageBox({
      type: 'info',
      title: PRODUCT_NAME,
      message: 'Установите Winamp 5.666 Full',
      detail: 'Нужны сборка 3516, скин Winamp Modern и компоненты медиатеки. После установки укажите папку с winamp.exe.',
      buttons: ['Выбрать папку…', 'Открыть страницу загрузки', 'Закрыть'],
      cancelId: 2,
    });
    if (choice.response === 2) return false;
    if (choice.response === 1) {
      await electron.shell.openExternal(WINAMP_DOWNLOAD);
      continue;
    }
    const { canceled, filePaths } = await electron.dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (!canceled && native.isWinampDirectory(filePaths[0])) {
      userData.settingsData.winampDirectory = filePaths[0];
      userData.saveSettings();
    } else if (!canceled) {
      await electron.dialog.showMessageBox({
        type: 'warning',
        title: PRODUCT_NAME,
        message: 'В этой папке не найдена полная установка Winamp с Winamp Modern.',
      });
    }
  }
  return true;
}

async function startApp() {
  await userData.getSettingsFromFile();
  const native = require('./src/node/native-player');
  if (NATIVE_ONLY && !(await findWinamp(native))) {
    app.quit();
    return;
  }
  await userData.getTokenFromFile();
  electron.ipcMain.handle('signedIn', () => Boolean(userData.yaAuthToken));
  electron.ipcMain.handle('signIn', createLogin);
  electron.ipcMain.handle('openOriginalModern', () => {
    if (!require('./src/node/native-player').available()) {
      electron.dialog.showMessageBox({message:'Для Winamp Modern установите Winamp 5.666 со стандартным скином.'});
      return;
    }
    app.relaunch({args:process.argv.slice(1).filter(a=>a!=='--classic')});app.quit();
  });
  await registerIpcHandlers();
  if (native.available() && (NATIVE_ONLY || !process.argv.includes('--classic'))) {
    nativeActive = true;
    try {
      await native.launch({
        login: createLogin,
        classic: NATIVE_ONLY ? null : () => {nativeActive = false; createWindow();},
      });
      return;
    } catch (error) {
      electron.dialog.showErrorBox('Winamp Modern', error.message);
      app.quit();
      return;
    }
  }
  createWindow();
}
if (process.platform === 'linux') {
  app.disableHardwareAcceleration();
}

if (app.requestSingleInstanceLock()) app.on('ready', startApp);
else app.quit();

app.on('window-all-closed', () => {
  stopApiServer();
  if (!nativeActive && process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (nativeActive || NATIVE_ONLY) return;
  if (mainWindowRef.get() === null) {
    createWindow();
  } else if (
    userData.settingsData.api &&
    userData.settingsData.api.enabled &&
    mainWindowRef.get() &&
    !mainWindowRef.get().isDestroyed()
  ) {
    createApiServer(userData.settingsData.api.port || 8080, mainWindowRef.get());
  }
});
