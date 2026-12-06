const { safeStorage } = require('electron');
const { spawn } = require('child_process');

// Electron 13 on Windows predates safeStorage. DPAPI receives the secret on stdin.
function dpapi(data, decrypt) {
  const command = 'Add-Type -AssemblyName System.Security; $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); ' +
    '[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::' +
    (decrypt ? 'Unprotect' : 'Protect') + '($bytes,$null,"CurrentUser")))';
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-Command',command], { windowsHide: true });
    let output = '';
    child.stdout.on('data', part => { output += part; });
    child.on('error', reject);
    child.on('close', code => code ? reject(new Error('Ошибка хранилища Windows')) : resolve(Buffer.from(output, 'base64')));
    child.stdin.end(data.toString('base64'));
  });
}
exports.encrypt = async token => {
  if (process.platform === 'win32') return dpapi(Buffer.from(token), false);
  if (safeStorage?.isEncryptionAvailable()) return safeStorage.encryptString(token);
  throw new Error('Системное хранилище недоступно');
};
exports.decrypt = async data => process.platform === 'win32'
  ? (await dpapi(data, true)).toString() : safeStorage.decryptString(data);
