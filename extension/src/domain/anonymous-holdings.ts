// Два неназванных вложения можно сравнить численно, но не идентифицировать.
function parseAmount(text: string) {
  const match =
    /^\s*(\d(?:[\d\s\u00a0]*\d)?(?:[.,]\d+)?)\s*(к|тыс\.?|тысяч[а-яё]*|млн\.?|миллион[а-яё]*)?\s*(руб[а-яё]*\.?|₽|rub|юан[а-яё]*|cny|доллар[а-яё]*|usd|евро|eur)?\s*$/iu.exec(
      text,
    );
  if (!match) return null;
  const scale = /^(?:к|тыс|тысяч)/iu.test(match[2] || '')
    ? 1000
    : /^(?:млн|миллион)/iu.test(match[2] || '')
      ? 1000000
      : 1;
  const amount = Number(match[1].replace(/[\s\u00a0]/gu, '').replace(',', '.')) * scale;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e15) return null;
  const unit = (match[3] || '').toLocaleLowerCase('ru');
  const currency = /^(?:руб|₽|rub)/u.test(unit)
    ? 'RUB'
    : /^(?:юан|cny)/u.test(unit)
      ? 'CNY'
      : /^(?:доллар|usd)/u.test(unit)
        ? 'USD'
        : /^(?:евро|eur)/u.test(unit)
          ? 'EUR'
          : null;
  return { amount, currency };
}

export function parseAnonymousHoldings(question: string) {
  if (typeof question !== 'string' || question.length > 2000) return null;
  const match =
    /^\s*(?:у\s+меня\s+)?в\s+одном\s+фонде\s+(.+?)\s*[,;]\s*(?:а\s+)?в\s+другом\s+(.+?)\s*[.!?]*\s*$/iu.exec(question);
  if (!match) return null;
  const first = parseAmount(match[1]),
    second = parseAmount(match[2]);
  if (!first || !second || first.amount + second.amount > 1e15) return null;
  return { first, second };
}

export function describeAnonymousHoldings({ first, second }: NonNullable<ReturnType<typeof parseAnonymousHoldings>>) {
  const fmt = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const introduction = 'Сообщены суммы двух вложений без названий фондов.';
  if (first.currency && second.currency && first.currency !== second.currency)
    return `${introduction} Валюты различаются, поэтому без подтверждённого курса суммы не складываются. Уточните названия или тикеры фондов и валюту каждого вложения. Это не данные брокерского счёта. Не является инвестиционной рекомендацией`;
  const total = first.amount + second.amount;
  const firstShare = Math.round((first.amount / total) * 10000) / 100;
  const secondShare = Math.round((second.amount / total) * 10000) / 100;
  const same = first.currency && first.currency === second.currency;
  const basis = same
    ? `Валюта обоих вложений — ${first.currency}.`
    : 'Если обе суммы указаны в одной валюте, получится следующее условное распределение; валюту нужно уточнить.';
  return `${introduction} ${basis} Всего: ${fmt(total)}${same ? ` ${first.currency}` : ''}; первое вложение — ${fmt(firstShare)}%, второе — ${fmt(secondShare)}%. Доли округлены до двух знаков. Это расчёт по вашим словам, не данные брокерского счёта; два фонда сами по себе не гарантируют диверсификацию. Чтобы обсудить дополнение портфеля, уточните названия или тикеры фондов и валюту каждого вложения. Не является инвестиционной рекомендацией`;
}
