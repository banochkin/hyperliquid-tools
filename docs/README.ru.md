# Инструменты для Hyperliquid

[English](../README.md) | Русский

Семь веб-страниц, каждая в одном файле. Через них кошелёк работает с Hyperliquid напрямую: переводит токены между HyperCore и HyperEVM, выводит USDC, отправляет токены на другой адрес, забирает HYPE из стейкинга. Они нужны, когда app.hyperliquid.xyz не пускает адрес или регион. Баланс при этом остаётся за адресом, и сеть принимает то же действие с подписью кошелька.

- Приватный ключ и сид-фраза не покидают кошелёк. Страница видит публичный адрес и то, что вернул кошелёк: подпись или хеш транзакции.
- Каждая страница – один HTML-файл, без внешних скриптов, стилей и счётчиков.
- В политике безопасности страницы (CSP) записаны SHA-256 её скрипта и стиля, а также хосты, к которым ей можно обращаться: `api.hyperliquid.xyz`, `rpc.hyperliquid.xyz` или оба.

## Инструменты

| Инструмент | Что делает |
|---|---|
| [HYPE: из Core в EVM](https://banochkin.com/ru/tools/hype-core-to-evm/) | Переводит HYPE со спотового баланса HyperCore на тот же адрес в HyperEVM |
| [Hyperliquid: из Core в EVM](https://banochkin.com/ru/tools/hyperliquid-core-to-evm/) | Переводит USDC, USDT0, HYPE, UBTC и любой другой связанный токен из HyperCore в HyperEVM |
| [Из HyperEVM в HyperCore](https://banochkin.com/ru/tools/hyperevm-to-hypercore/) | Переводит HYPE, USDC или любой связанный токен из HyperEVM на спотовый баланс HyperCore |
| [Hyperliquid: вывод USDC](https://banochkin.com/ru/tools/hyperliquid-withdraw-usdc/) | Выводит USDC с Hyperliquid на адрес в Arbitrum |
| [Hyperliquid: перевод токенов](https://banochkin.com/ru/tools/hyperliquid-send/) | Отправляет спотовый токен на другой адрес Hyperliquid |
| [Hyperliquid: анстейк HYPE](https://banochkin.com/ru/tools/hyperliquid-unstake/) | Забирает HYPE у валидатора, выводит на спот и показывает очередь на вывод |
| [WHYPE в HYPE](https://banochkin.com/ru/tools/whype-unwrap/) | Разворачивает WHYPE в HYPE и оборачивает HYPE в WHYPE в сети HyperEVM |

## Как проверить, что на странице именно этот код

Скрипт страницы – это `src/hyperliquid.js`, пустая строка и `src/<инструмент>.js`. В `script-src` её CSP указан только хеш этого скрипта, поэтому любой другой скрипт браузер не запустит. Тот же хеш лежит в [`hashes.json`](../hashes.json).

Посчитайте его по исходникам, из корня репозитория:

```
{ cat src/hyperliquid.js; echo; cat src/hype-core-to-evm.js; } | openssl dgst -sha256 -binary | openssl base64
```

```
7+nG1Sip7UDg4/E7LaeW9VjokKl9kAxCBeVMA9Bm0GY=
```

И сравните с тем, что на сайте:

```
curl -s https://banochkin.com/ru/tools/hype-core-to-evm/ | grep -o "script-src '[^']*'"
```

```
script-src 'sha256-7+nG1Sip7UDg4/E7LaeW9VjokKl9kAxCBeVMA9Bm0GY='
```

В браузере откройте исходный код страницы: CSP стоит в первом теге `<meta>`. Чтобы проверить другой инструмент, поменяйте имя в обеих командах. Скрипт у английской и русской страниц один и тот же, поэтому и хеш у инструмента один.

## Как запустить у себя

Файлы из `pages/` самостоятельные, русские лежат в `pages/ru/`. Выложите нужный на любой хостинг с https и откройте в браузере, где живёт кошелёк; на телефоне это встроенный браузер кошелька. С диска страница не заработает: к адресам `file://` кошельки не подключаются.

## Как это устроено

**Действия в HyperCore.** Переводы из HyperCore, вывод USDC и анстейк в Hyperliquid называются user-signed actions – это действия, которые подписывает сам пользователь. Страница собирает действие, просит у кошелька подпись EIP-712 (`eth_signTypedData_v4`) и отправляет всё вместе на `https://api.hyperliquid.xyz/exchange`. Структуры те же, что подписывает официальный [Python SDK](https://github.com/hyperliquid-dex/hyperliquid-python-sdk). Действия `cWithdraw`, второго шага анстейка, в SDK нет: его поля взяты из документации API.

| Инструмент | Действие |
|---|---|
| `hype-core-to-evm`, `hyperliquid-core-to-evm` | `sendAsset` на системный адрес токена |
| `hyperliquid-send` | `sendAsset` на адрес получателя |
| `hyperliquid-withdraw-usdc` | `withdraw3`; в аккаунте standard ещё `sendAsset`, чтобы перевести USDC со спота на перпы |
| `hyperliquid-unstake` | `tokenDelegate` с `isUndelegate: true`, затем `cWithdraw` |

Для переводов взят `sendAsset`, а не `spotSend`: аккаунты в режиме unified `spotSend` не принимают.

**Транзакции в HyperEVM.** `hyperevm-to-hypercore` и `whype-unwrap` отправляют через кошелёк обычные транзакции HyperEVM (`eth_sendTransaction`): перевод на системный адрес токена, `approve` и `deposit` для USDC, `withdraw` и `deposit` в контракте WHYPE. Газ оплачивается в HYPE.

Общий код лежит в `src/hyperliquid.js`: запросы к API, суммы, подпись, транзакции. Суммы считаются в целых минимальных единицах, без чисел с плавающей точкой.

## Тесты

Тест из `test/` открывает страницу в Chromium с имитацией кошелька, которая подписывает одноразовым ключом, и отправляет подписанное действие в настоящий API. В ответе API называет адрес, который восстановил из подписи. Если это адрес одноразового ключа, страница собрала действие так, как его читает сеть. Установка и команды описаны в [`test/README.md`](../test/README.md) (на английском).

## Лицензия

[MIT](../LICENSE)

Сделано в banochkin.com DAO. Все инструменты: [banochkin.com/ru/tools](https://banochkin.com/ru/tools/).
