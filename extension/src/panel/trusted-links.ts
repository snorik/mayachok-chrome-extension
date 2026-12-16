// Ссылка становится активной только после получения проверенного фонда из адаптера.
export function fundLinks(funds: { id: number; url: string }[]) {
  if (!Array.isArray(funds)) return [];
  return [
    ...new Set<string>(
      funds
        .filter((f) => Number.isSafeInteger(f?.id) && f.id > 0 && f.url === `https://finmayak.com/funds/${f.id}`)
        .map((f) => f.url),
    ),
  ];
}

export function fundSectionLinks(details: { id: number; url: string; sections?: string[] }) {
  const [base] = fundLinks([details]);
  if (!base || !Array.isArray(details.sections)) return [];
  return [
    ...new Set<string>(
      details.sections
        .filter((section) => ['chart', 'mrar', 'costs', 'holdings', 'analytics', 'flows'].includes(section))
        .map((section) => `${base}#${section}`),
    ),
  ];
}

export function splitFundLinks(content: string, allowed: string[] = []) {
  const methods = [
    'https://finmayak.com/leaders/flows',
    'https://finmayak.com/learn',
    'https://finmayak.com/learn/vyplaty',
    'https://finmayak.com/learn/pif-i-bpif',
    'https://finmayak.com/learn/dohodnost',
    'https://finmayak.com/learn/kak-sravnivat-fondy',
    'https://finmayak.com/learn/raskhody',
    'https://finmayak.com/learn/rejting',
    'https://finmayak.com/methodology',
    'https://finmayak.com/market',
    'https://finmayak.com/groups',
    'https://finmayak.com/funds',
  ];
  const links = new Set(
    Array.isArray(allowed)
      ? allowed.filter(
          (url) =>
            /^https:\/\/finmayak\.com\/funds\/[1-9]\d*(?:#(?:chart|mrar|costs|holdings|analytics|flows))?$/.test(url) ||
            /^https:\/\/finmayak\.com\/groups\/[a-z0-9-]+$/.test(url) ||
            /^https:\/\/finmayak\.com\/companies\/[1-9]\d*$/.test(url) ||
            methods.includes(url),
        )
      : [],
  );
  return String(content)
    .split(/(https?:\/\/[^\s<>"'()]+)/gi)
    .filter(Boolean)
    .map((text) => {
      if (!/^https?:\/\//i.test(text)) return { text, href: null };
      return links.has(text) ? { text, href: text } : { text: '[ссылка не подтверждена]', href: null };
    });
}
