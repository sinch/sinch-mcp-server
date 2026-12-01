import { ChoiceMessage } from './choice-builder';

export const RCS_TEXT_MAX_LENGTH = 3072;
export const RCS_TITLE_MAX_LENGTH = 200;
export const RCS_DESCRIPTION_MAX_LENGTH = 2000;
export const RCS_CARD_MAX_CHOICES = 4;
export const RCS_BUTTON_LABEL_MAX_LENGTH = 25;

const labelErrors = (choices: ChoiceMessage[], where: string): string[] =>
  choices.some((choice) => (choice.text ?? choice.title ?? '').length > RCS_BUTTON_LABEL_MAX_LENGTH)
    ? [`RCS: every button label ${where} must be at most ${RCS_BUTTON_LABEL_MAX_LENGTH} characters.`]
    : [];

export const rcsChoiceErrors = (message: { text: string; choiceContent?: ChoiceMessage[] }): string[] => [
  ...(message.text.length > RCS_TEXT_MAX_LENGTH
    ? [`RCS: the text must be at most ${RCS_TEXT_MAX_LENGTH} characters.`]
    : []),
  ...labelErrors(message.choiceContent ?? [], 'of the message'),
];

const choiceCountErrors = (choices: ChoiceMessage[], subject: string): string[] =>
  choices.length > RCS_CARD_MAX_CHOICES ? [`RCS: ${subject} must have at most ${RCS_CARD_MAX_CHOICES} choices.`] : [];

export const rcsCardErrors = (card: { title: string; choiceContent?: ChoiceMessage[] }): string[] => [
  ...(card.title.length > RCS_TITLE_MAX_LENGTH
    ? [`RCS: the title must be at most ${RCS_TITLE_MAX_LENGTH} characters.`]
    : []),
  ...choiceCountErrors(card.choiceContent ?? [], 'the card'),
  ...labelErrors(card.choiceContent ?? [], 'of the card'),
];

export const rcsCarouselErrors = (carousel: {
  cards: { choiceContent?: ChoiceMessage[] }[];
  carouselChoices?: ChoiceMessage[];
}): string[] => [
  ...carousel.cards.flatMap((card, index) => [
    ...choiceCountErrors(card.choiceContent ?? [], `card ${index + 1}`),
    ...labelErrors(card.choiceContent ?? [], `of card ${index + 1}`),
  ]),
  ...labelErrors(carousel.carouselChoices ?? [], 'below the cards'),
];
