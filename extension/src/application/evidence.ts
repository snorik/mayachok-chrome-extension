import { fetchCatalog } from '../browser/catalog';
import { fetchFundDetails } from '../browser/fund-details';
import { readSite } from '../browser/site-operation';

// У текущей реплики один снимок каталога и одна карточка на id.
// Промисы позволяют объединить параллельные чтения. В историю они не попадают.
type Card = Awaited<ReturnType<typeof fetchFundDetails>>;
function observation(card: Card) {
  return {
    id: card.id,
    name: card.name,
    source: card.url,
    group: card.group,
    actualFeePercent: card.actualFeePercent,
    annual: card.returns.find((r) => r.period === '1y'),
    includesPayouts: card.returnsIncludePayouts,
    holdingsAsOf: card.holdings.asOf,
    coveragePercent: card.holdings.coveragePercent,
  };
}
export class Evidence {
  private records = new Map<number, ReturnType<typeof observation>>();
  observed(ids: number[]) {
    return ids.flatMap((id) => this.records.get(id) ?? []);
  }
  private snapshot?: ReturnType<typeof fetchCatalog>;
  private readonly cards = new Map<number, ReturnType<typeof fetchFundDetails>>();
  readonly catalog: typeof fetchCatalog = async (context) => {
    await context.ensureSite();
    return (this.snapshot ??= fetchCatalog(context));
  };
  readonly readCatalog = () => readSite(this.catalog);
  readonly details: typeof fetchFundDetails = async (context) => {
    await context.ensureSite();
    const prior = this.cards.get(context.id);
    if (prior) return prior;
    const card = Promise.resolve(fetchFundDetails(context)).then((data) => {
      if (data.id !== context.id || data.url !== 'https://finmayak.com/funds/' + context.id)
        throw Error('Источник карточки не совпадает с запросом.');
      this.records.set(context.id, observation(data));
      return data;
    });
    this.cards.set(context.id, card);
    return card;
  };
}
