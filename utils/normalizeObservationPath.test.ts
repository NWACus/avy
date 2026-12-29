import {normalizeObservationPath} from 'utils/normalizeObservationPath';

const id = 'fb5bb19a-2b89-4c9c-91d2-eb673c5ab877';

describe('normalizeObservationPath', () => {
  it('keeps the standard observation path', () => {
    expect(normalizeObservationPath(`observations/#/view/observations/${id}`)).toEqual(`observations/#/view/observations/${id}`);
  });

  it('rewrites the singular observation path', () => {
    expect(normalizeObservationPath(`observations/#/observation/${id}`)).toEqual(`observations/#/view/observations/${id}`);
  });

  it('rewrites the plural observations path', () => {
    expect(normalizeObservationPath(`observations/#/observations/${id}`)).toEqual(`observations/#/view/observations/${id}`);
  });

  it('rewrites the observations list path', () => {
    expect(normalizeObservationPath('observations/#/observations')).toEqual('observations/#/view/observations');
  });

  it('keeps query parameters', () => {
    expect(normalizeObservationPath(`observations/#/observations/${id}?share=true`)).toEqual(`observations/#/view/observations/${id}?share=true`);
  });
});
