const { YandexMusicClient } = require('yandex-music-client/YandexMusicClient');
const userData = require('../user-data');
const playbackState = require('../playback-state');
const { registerMusicHandlers } = require('./music-handlers');
const { registerAppHandlers } = require('./app-handlers');
const history = require('../history');

async function registerIpcHandlers() {
  const client = new YandexMusicClient({
    BASE: 'https://api.music.yandex.net:443',
    HEADERS: {
      Authorization: `OAuth ${userData.yaAuthToken}`,
      'Accept-Language': 'ru',
    },
  });

  let pending;
  async function accountReady() {
    if (playbackState.accountData.uid) return;
    if (!pending) {
      client.request.config.HEADERS.Authorization = 'OAuth ' + userData.yaAuthToken;
      pending = client.account.getAccountStatus().then(({result}) => {
        Object.assign(playbackState.accountData, result.account);
      }).finally(() => { pending = null; });
    }
    return pending;
  }
  history.loadHistory();

  registerMusicHandlers(client, accountReady);
  registerAppHandlers();
}

module.exports = { registerIpcHandlers };
