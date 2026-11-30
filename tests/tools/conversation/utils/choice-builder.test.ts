import { buildChoices, choiceMessage } from '../../../../src/tools/conversation/utils/choice-builder';

describe('choiceMessage schema validation', () => {
  test('accepts location choice with lat: 0', () => {
    expect(choiceMessage.safeParse({ lat: 0, long: 32.5, title: 'On the equator' }).success).toBeTrue();
  });

  test('accepts location choice with long: 0', () => {
    expect(choiceMessage.safeParse({ lat: 51.4779, long: 0, title: 'Greenwich' }).success).toBeTrue();
  });

  test('accepts location choice with both lat and long at 0', () => {
    expect(choiceMessage.safeParse({ lat: 0, long: 0, title: 'Null Island' }).success).toBeTrue();
  });

  test('rejects when no choice type is provided', () => {
    expect(choiceMessage.safeParse({ title: 'No type' }).success).toBeFalse();
  });

  test('rejects a text choice carrying a title, which would be dropped', () => {
    const result = choiceMessage.safeParse({ text: 'Vanilla', title: 'Flavor' });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['title']);
  });

  test('rejects a location choice missing one coordinate', () => {
    expect(choiceMessage.safeParse({ lat: 43.2687, title: 'Guggenheim' }).success).toBeFalse();
  });
});

describe('buildChoices', () => {
  test('an empty phone number does not hide the text choice', () => {
    const choices = buildChoices([{ phone_number: '', text: 'Vanilla' }]);

    expect(choices).toEqual([{ text_message: { text: 'Vanilla' } }]);
  });

  test('an empty text does not hide the URL choice', () => {
    const choices = buildChoices([{ text: '', url: 'https://example.com/vanilla' }]);

    expect(choices).toEqual([{ url_message: { url: 'https://example.com/vanilla', title: undefined } }]);
  });
});
