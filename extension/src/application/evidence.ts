import { fetchCatalog } from '../browser/catalog';
import { fetchFundDetails } from '../browser/fund-details';
import { readSite } from '../browser/site-operation';

// У текущей реплики один снимок каталога и одна карточка на id.
// Промисы позволяют объединить параллельные чтения. В историю они не попадают.
export class Evidence {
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
      return data;
    });
    this.cards.set(context.id, card);
    return card;
  };
}
