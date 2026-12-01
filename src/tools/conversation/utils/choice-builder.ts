import { Conversation } from '@sinch/conversation';
import { z } from 'zod';

export const MAX_CHOICES = 10;

export const choiceMessage = z
  .object({
    phone_number: z.string().optional().describe('E.164 format'),
    lat: z.number().optional(),
    long: z.number().optional(),
    text: z.string().optional(),
    url: z.string().url().optional(),
    title: z.string().optional(),
  })
  .refine(
    (data) =>
      Number(!!data.text) +
        Number(!!data.url) +
        Number(!!data.phone_number) +
        Number(typeof data.lat === 'number' && typeof data.long === 'number') ===
      1,
    { message: 'Must provide exactly one type of choice: call, location, text, or URL' },
  )
  .refine((data) => !(data.text && data.title), {
    message: 'A text choice does not support a title: the text itself is displayed',
    path: ['title'],
  })
  .describe(
    'Choice message that can be a call, location, text, or URL. Exactly one must be provided. The "title" parameter must not be provided in case of text choice.',
  );

export type ChoiceMessage = z.infer<typeof choiceMessage>;

export const buildChoices = (choiceContent: ChoiceMessage[] = []): Conversation.Choice[] => {
  const choices: Conversation.Choice[] = [];
  for (const choice of choiceContent) {
    if (choice.phone_number) {
      choices.push({
        call_message: {
          phone_number: choice.phone_number,
          title: choice.title,
        },
      } as Conversation.CallMessageChoice);
    } else if ('lat' in choice && 'long' in choice) {
      choices.push({
        location_message: {
          coordinates: {
            latitude: choice.lat,
            longitude: choice.long,
          },
          title: choice.title,
        },
      } as Conversation.LocationMessageChoice);
    } else if (choice.text) {
      choices.push({
        text_message: {
          text: choice.text,
        },
      } as Conversation.TextMessageChoice);
    } else if (choice.url) {
      choices.push({
        url_message: {
          url: choice.url,
          title: choice.title,
        },
      } as Conversation.UrlMessageChoice);
    }
  }
  return choices;
};
