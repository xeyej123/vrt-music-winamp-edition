# VRT MUSIC WINAMP EDITION

Версия Yaamp для Яндекс Музыки с оригинальным Winamp Modern. На Windows приложение использует локально установленный Winamp 5.666 build 3516, открывает отдельный профиль и добавляет Яндекс Музыку в штатную медиатеку. Сеанс Windows защищён DPAPI.

В версии 0.3.4 VRT загружает треки во временный кэш перед воспроизведением. При обрыве загрузка повторяется, а плеер переходит дальше, если повтор не удался и в очереди есть следующий трек.

## Сборка для Windows x64

Нужны PowerShell 7, Git, Node.js 24, Yarn Classic 1.22.22 и Zig 0.13.0. Для запуска Modern нужен установленный Winamp 5.666 со штатным скином. Если он установлен вне Program Files, укажите его папку в переменной `YAAMP_WINAMP`.

```powershell
pwsh -File ./prepare.ps1
Set-Location local-build
yarn install --frozen-lockfile
Push-Location webamp
yarn install --frozen-lockfile --ignore-engines
Pop-Location
pwsh -File ./scripts/build-native.ps1
$env:NODE_OPTIONS = '--openssl-legacy-provider'
yarn build
./node_modules/.bin/electron-builder.cmd --win nsis portable --x64 --config.win.signAndEditExecutable=false --config.npmRebuild=false --config.electronDist=node_modules/electron/dist --publish never
```

Установщик и портативный EXE появятся в `local-build/artifacts`. Установщик создаёт ярлыки на рабочем столе и в меню «Пуск». Портативная версия хранит настройки в папке `VRT-MUSIC-data` рядом с EXE.

Репозиторий содержит исходники изменений VRT в папке `overlay`. Скрипт `prepare.ps1` получает фиксированный коммит Yaamp и накладывает изменения локально. Скины, демо-аудио Winamp и готовые EXE в этой публикации отсутствуют. Исходная база и её уведомления об авторстве доступны у авторов Yaamp и Webamp. [Yaamp](https://github.com/umnik1/yaamp) · [Webamp](https://github.com/captbaritone/webamp)

[История изменений](CHANGELOG.md) · [Совместимость с WAL](WAL.md) · [Лицензия Yaamp](LICENSE) · [Лицензия Webamp](LICENSE-Webamp.txt)
