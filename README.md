# Yaamp Modern

Проект основан на Yaamp, который создал **Максим Чингин (Maksim Chingin, umnik1)**. [Авторы и вклад](CONTRIBUTORS.md) · [Оригинальный репозиторий Yaamp](https://github.com/umnik1/yaamp)

Яндекс Музыка в оригинальном Winamp Modern. Плагин добавляет в медиатеку «Мою волну», плейлисты, любимые треки и поиск. В плеере отображаются название и исполнитель. Следующий трек загружается заранее.

## Скачать для Windows x64

[Установщик](https://github.com/xeyej123/yaamp-modern/releases/latest/download/Yaamp-Modern-Setup-x64.exe) · [Портативное приложение](https://github.com/xeyej123/yaamp-modern/releases/latest/download/Yaamp-Modern-Portable-x64.exe) · [Все загрузки и SHA-256](https://github.com/xeyej123/yaamp-modern/releases/latest)

1. Установите **Winamp 5.666 Full (build 3516)** со скином **Winamp Modern** и включённой медиатекой. На странице загрузки выберите Full (Multi-national installer). [Скачать Winamp 5.666](https://meggamusic.co.uk/winamp/Winamp_Download.htm)
2. Запустите Yaamp Modern. Установщик создаёт ярлык. Портативное приложение запускается напрямую. Если Yaamp Modern не найдёт Winamp, укажите папку с `winamp.exe`.
3. В Winamp нажмите **ML**, выберите **Яндекс Музыка** и нажмите **Войти**.

В загрузки GitHub входят приложение Yaamp Modern и его плагин. Оригинальный Winamp и скины берутся из вашей установки. Yaamp Modern использует собственный профиль Winamp. Windows DPAPI защищает сохранённый сеанс для текущего пользователя.

## Сборка

Нужны Windows x64, PowerShell 7, Git, Node.js 24, Yarn Classic 1.22.22 и Zig 0.13.0.

```powershell
pwsh -File ./prepare.ps1
Set-Location local-build
yarn install --frozen-lockfile
pwsh -File ./scripts/build-public.ps1
```

Сборки появятся в `local-build/artifacts-public`. `prepare.ps1` получает фиксированный коммит Yaamp и накладывает изменения из `overlay`. Публичная сборка использует штатный Winamp Modern. Рендерер Webamp для Classic в неё не входит.

Код проекта распространяется под MIT. Winamp и его скин используются на условиях правообладателей. Yaamp Modern — независимая интеграция. [MIT](LICENSE) · [Уведомления о правах](THIRD_PARTY_NOTICES.md) · [История изменений](CHANGELOG.md)
