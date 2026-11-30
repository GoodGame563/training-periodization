# Публикация на GitHub Pages

Workflow `.github/workflows/pages.yml` проверяет дневник через `npm test`, собирает `dist` и публикует только этот каталог из ветки `main`. Pull request запускает проверки без публикации. Для ручного запуска доступно `workflow_dispatch`.

Настройка репозитория Pages должна использовать GitHub Actions. Ожидаемый адрес проекта после успешной публикации: `https://goodgame563.github.io/training-periodization/`. До успешного workflow этот адрес не означает готовый сайт.

GitHub Free поддерживает Pages только для публичных репозиториев. Приватный `GoodGame563/training-periodization` нельзя автоматически делать публичным ради деплоя. Сначала владелец выбирает публичный исходный код либо тариф, поддерживающий Pages из приватного репозитория.

Обычный GitHub Pages — публичный статический сайт. Записи дневника хранятся в браузере и не передаются GitHub. Фактические тренировки, резервные копии, скриншоты и `artifacts/` не входят в сборку. Новый домен имеет собственное browser storage: перенос существующего дневника выполняется через экспорт и импорт.

Официальная документация: https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages .
