import { Conversation } from '@sinch/conversation';
import { z } from 'zod';

export const MAX_CHOICES = 10;

const choiceFields = z.object({
  phone_number: z.string().optional().describe('E.164 format'),
  lat: z.number().optional(),
  long: z.number().optional(),
  text: z.string().optional(),
  url: z.string().url().optional(),
  title: z.string().optional(),
});

type ChoiceFields = z.infer<typeof choiceFields>;
type ChoiceType = 'call' | 'location' | 'text' | 'URL';

const fieldsByChoiceType: Record<ChoiceType, (keyof ChoiceFields)[]> = {
  call: ['phone_number', 'title'],
  location: ['lat', 'long', 'title'],
  text: ['text'],
  URL: ['url', 'title'],
};

const isProvided = (value: unknown) => value !== undefined && value !== '';

const choiceTypesOf = (data: ChoiceFields): ChoiceType[] =>
  [
    !!data.phone_number && ('call' as const),
    typeof data.lat === 'number' && typeof data.long === 'number' && ('location' as const),
    !!data.text && ('text' as const),
    !!data.url && ('URL' as const),
  ].filter((type): type is ChoiceType => !!type);

export const choiceMessage = choiceFields
  .superRefine((data, ctx) => {
    const types = choiceTypesOf(data);
    if (types.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Must provide exactly one type of choice: call (phone_number), location (lat and long), text (text) or URL (url). None was provided',
      });
      return;
    }
    if (types.length > 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Must provide exactly one type of choice, but ${types.length} were provided: ${types.join(', ')}. Keep the fields of one type and remove the others`,
      });
      return;
    }
    const [type] = types;

    for (const [field, value] of Object.entries(data) as [keyof ChoiceFields, unknown][]) {
      if (isProvided(value) && !fieldsByChoiceType[type].includes(field)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `A ${type} choice does not support "${field}": it would be dropped. Supported fields: ${fieldsByChoiceType[type].join(', ')}`,
          path: [field],
        });
      }
    }
  })
  .describe(
    'Choice message that can be a call (phone_number, title), a location (lat, long, title), a text (text only) or a URL (url, title). Exactly one type must be provided, and a field of another type is rejected.',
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
