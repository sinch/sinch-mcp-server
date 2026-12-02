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

  test('rejects when no choice type is provided, listing the types to choose from', () => {
    const result = choiceMessage.safeParse({ title: 'No type' });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].message).toContain('None was provided');
  });

  test.each([
    ['text and URL', { text: 'Yes', url: 'https://example.com' }, 'text, URL'],
    ['call and text', { phone_number: '+34600000000', text: 'Yes' }, 'call, text'],
    ['location and URL', { lat: 59.3293, long: 18.0686, url: 'https://example.com' }, 'location, URL'],
    [
      'call, location, text and URL',
      { phone_number: '+34600000000', lat: 59.3293, long: 18.0686, text: 'Yes', url: 'https://example.com' },
      'call, location, text, URL',
    ],
  ])('rejects %s, naming the types provided', (_label, choice, present) => {
    const result = choiceMessage.safeParse(choice);

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].message).toContain(`were provided: ${present}`);
  });

  test('rejects a text choice carrying a title, which would be dropped', () => {
    const result = choiceMessage.safeParse({ text: 'Vanilla', title: 'Flavor' });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['title']);
  });

  test('rejects a location choice missing one coordinate', () => {
    expect(choiceMessage.safeParse({ lat: 43.2687, title: 'Guggenheim' }).success).toBeFalse();
  });

  test.each([
    ['lat on a text choice', { text: 'Yes', lat: 1 }, 'lat'],
    ['long on a call choice', { phone_number: '+34600000000', title: 'Call us', long: 2 }, 'long'],
    ['lat on a URL choice', { url: 'https://example.com', title: 'Visit us', lat: 40.4 }, 'lat'],
  ])('rejects %s, naming the field', (_label, choice, field) => {
    const result = choiceMessage.safeParse(choice);

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual([field]);
    expect(result.error?.issues[0].message).toContain(`does not support "${field}"`);
  });

  test.each([
    ['text', { text: 'Yes' }],
    ['URL', { url: 'https://example.com', title: 'Visit us' }],
    ['call', { phone_number: '+34600000000', title: 'Call us' }],
    ['location', { lat: 59.3293, long: 18.0686, title: 'Office' }],
  ])('accepts a valid %s choice', (_label, choice) => {
    expect(choiceMessage.safeParse(choice).success).toBeTrue();
  });

  test('accepts an empty field of another type, which carries nothing to drop', () => {
    expect(choiceMessage.safeParse({ phone_number: '', text: 'Vanilla' }).success).toBeTrue();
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
