import type { FundReference } from '../domain/fund';
import { describeFund } from '../domain/fund-query.ts';

// Only replace complete, deterministic descriptions produced from this response's data.
export function splitFundCards(content: string, funds: FundReference[] = [], extraDescriptions: string[] = []) {
  const descriptions = [...funds.map((fund) => describeFund(fund)), ...extraDescriptions].filter(
    (text) => typeof text === 'string' && text.length > 0,
  );
  const parts = [];
  let rest = content;
  while (rest) {
    const matches = descriptions
      .map((text) => ({ text, index: rest.indexOf(text) }))
      .filter((match) => match.index >= 0)
      .sort((a, b) => a.index - b.index);
    if (!matches.length) {
      parts.push({ text: rest });
      break;
    }
    const match = matches[0];
    if (match.index) parts.push({ text: rest.slice(0, match.index) });
    parts.push({ card: match.text.split('\n') });
    rest = rest.slice(match.index + match.text.length);
  }
  return parts;
}
