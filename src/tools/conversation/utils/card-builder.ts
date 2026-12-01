import { Conversation } from '@sinch/conversation';
import { z } from 'zod';
import { buildChoices, ChoiceMessage } from './choice-builder';

export const cardMediaUrl = z.string().url().describe('The media URL to be displayed on the card');

export interface CardContent {
  title: string;
  description?: string;
  mediaUrl: string;
  thumbnailUrl?: string;
  height?: Conversation.CardHeight;
  choiceContent?: ChoiceMessage[];
}

export const buildCard = (card: CardContent): Conversation.CardMessageItem => ({
  title: card.title,
  description: card.description,
  height: card.height,
  media_message: {
    url: card.mediaUrl,
    thumbnail_url: card.thumbnailUrl,
  },
  choices: buildChoices(card.choiceContent),
});
