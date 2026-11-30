export type SuggestionKind =
  'title' | 'correspondent' | 'tag' | 'documentType' | 'keyword';

export class SuggestionItem {
  constructor(
    public readonly text: string,
    public readonly kind: SuggestionKind = 'title',
  ) {}
}
