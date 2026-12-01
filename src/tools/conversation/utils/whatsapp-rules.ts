import { ChoiceMessage } from './choice-builder';

export const WHATSAPP_TEXT_MAX_LENGTH = 1024;
export const WHATSAPP_BUTTON_LABEL_MAX_LENGTH = 20;
export const WHATSAPP_CHOICE_MAX_TEXT_CHOICES = 10;
export const WHATSAPP_CARD_DESCRIPTION_MAX_LENGTH = 60;
export const WHATSAPP_CARD_MAX_TEXT_CHOICES = 3;
export const WHATSAPP_CAROUSEL_MIN_CARDS = 2;
export const WHATSAPP_CAROUSEL_TITLE_MAX_LENGTH = 160;
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png']);
const VIDEO_EXTENSIONS = new Set(['mp4', '3gp', '3gpp']);
const UNSUPPORTED_MEDIA_EXTENSIONS = new Set([
  'gif',
  'webp',
  'bmp',
  'tiff',
  'tif',
  'svg',
  'heic',
  'heif',
  'mov',
  'avi',
  'mkv',
  'webm',
  'wmv',
  'flv',
  'pdf',
  'txt',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'mp3',
  'm4a',
  'aac',
  'amr',
  'ogg',
  'wav',
]);

type ButtonStyle = 'none' | 'text' | 'url' | 'unsupported';

type MediaType = 'image' | 'video' | 'unsupported' | 'unknown';

const urlPath = (mediaUrl: string): string => {
  try {
    return new URL(mediaUrl).pathname;
  } catch {
    return mediaUrl;
  }
};

const mediaType = (mediaUrl: string): MediaType => {
  const path = urlPath(mediaUrl);
  const extension = path.split('/').pop()?.split('.').slice(1).pop()?.toLowerCase() ?? '';
  if (IMAGE_EXTENSIONS.has(extension)) {
    return 'image';
  }
  if (VIDEO_EXTENSIONS.has(extension)) {
    return 'video';
  }
  if (UNSUPPORTED_MEDIA_EXTENSIONS.has(extension)) {
    return 'unsupported';
  }
  return 'unknown';
};

const mediaErrors = (cards: { mediaUrl: string }[]): string[] => {
  const types = cards.map((card) => mediaType(card.mediaUrl));
  if (types.includes('unsupported')) {
    return ['WhatsApp: the cards carry an image or a video. The other media types are not supported.'];
  }
  const knownTypes = new Set(types.filter((type) => type !== 'unknown'));
  if (knownTypes.size > 1) {
    return [
      'WhatsApp: every card must carry the same kind of media: an image on every card, or a video on every card.',
    ];
  }
  return [];
};

const buttonStyle = (choices: ChoiceMessage[]): ButtonStyle => {
  if (choices.length === 0) {
    return 'none';
  }
  if (choices.every((choice) => choice.text)) {
    return 'text';
  }
  if (choices.length === 1 && choices[0].url) {
    return 'url';
  }
  return 'unsupported';
};

const labelErrors = (choices: ChoiceMessage[], where: string): string[] => {
  const labels = choices.map((choice) => choice.text || choice.title);
  return [
    ...(labels.some((label) => !label?.trim())
      ? [`WhatsApp: every button ${where} must have a label: a URL choice needs a "title".`]
      : []),
    ...(labels.some((label) => label && label.length > WHATSAPP_BUTTON_LABEL_MAX_LENGTH)
      ? [`WhatsApp: every button label ${where} must be at most ${WHATSAPP_BUTTON_LABEL_MAX_LENGTH} characters.`]
      : []),
    ...(new Set(labels).size === labels.length ? [] : [`WhatsApp: the button labels ${where} must be unique.`]),
  ];
};

const buttonErrors = (choices: ChoiceMessage[], maxTextChoices: number, where: string): string[] => {
  const style = buttonStyle(choices);
  if (style === 'unsupported' || (style === 'text' && choices.length > maxTextChoices)) {
    return [
      `WhatsApp: the choices ${where} must be either up to ${maxTextChoices} text choices, or a single URL choice. Call and location choices are not supported.`,
    ];
  }
  return labelErrors(choices, where);
};

export const whatsAppChoiceErrors = (message: { text: string; choiceContent?: ChoiceMessage[] }): string[] => [
  ...(message.text.length > WHATSAPP_TEXT_MAX_LENGTH
    ? [`WhatsApp: the text must be at most ${WHATSAPP_TEXT_MAX_LENGTH} characters.`]
    : []),
  ...buttonErrors(message.choiceContent ?? [], WHATSAPP_CHOICE_MAX_TEXT_CHOICES, 'of the message'),
];

export const whatsAppCardErrors = (card: { description?: string; choiceContent?: ChoiceMessage[] }): string[] => [
  ...(card.description && card.description.length > WHATSAPP_CARD_DESCRIPTION_MAX_LENGTH
    ? [`WhatsApp: the description must be at most ${WHATSAPP_CARD_DESCRIPTION_MAX_LENGTH} characters.`]
    : []),
  ...buttonErrors(card.choiceContent ?? [], WHATSAPP_CARD_MAX_TEXT_CHOICES, 'of the card'),
];

const cardButtonErrors = (cards: { choiceContent?: ChoiceMessage[] }[]): string[] => {
  const styles = new Set(cards.map((card) => buttonStyle(card.choiceContent ?? [])));
  const choiceCounts = new Set(cards.map((card) => card.choiceContent?.length ?? 0));
  const [style] = styles;
  if (styles.size === 1 && style === 'none') {
    return ['WhatsApp: every card must have at least one button: a card without a button is not supported.'];
  }
  if (styles.size > 1 || styles.has('none') || style === 'unsupported') {
    return [
      'WhatsApp: every card must use the same button style: either only text choices on every card, or a single URL choice on every card. Every card needs at least one button, and call and location choices are not supported.',
    ];
  }
  if (choiceCounts.size > 1) {
    return ['WhatsApp: every card must have the same number of text choices.'];
  }
  return cards.flatMap((card, index) => labelErrors(card.choiceContent ?? [], `of card ${index + 1}`));
};

const titleErrors = (cards: { title: string }[]): string[] => {
  const titledCards = cards.filter((card) => card.title.trim().length > 0).length;
  return [
    ...(titledCards > 0 && titledCards < cards.length
      ? ['WhatsApp: every card must have a title, or none of them.']
      : []),
    ...(cards.some((card) => card.title.length > WHATSAPP_CAROUSEL_TITLE_MAX_LENGTH)
      ? [`WhatsApp: every card title must be at most ${WHATSAPP_CAROUSEL_TITLE_MAX_LENGTH} characters.`]
      : []),
  ];
};

export const whatsAppCarouselErrors = (carousel: {
  bodyText?: string;
  cards: { title: string; description?: string; mediaUrl: string; choiceContent?: ChoiceMessage[] }[];
  carouselChoices?: ChoiceMessage[];
}): string[] => {
  const { bodyText, cards, carouselChoices = [] } = carousel;
  return [
    ...(bodyText?.trim() ? [] : ['WhatsApp: bodyText is required: it is the text displayed above the cards.']),
    ...(cards.length < WHATSAPP_CAROUSEL_MIN_CARDS
      ? [`WhatsApp: the carousel must contain at least ${WHATSAPP_CAROUSEL_MIN_CARDS} cards.`]
      : []),
    ...(carouselChoices.length > 0
      ? ['WhatsApp: carouselChoices are not supported: put the choices on the cards instead.']
      : []),
    ...(cards.some((card) => card.description !== undefined)
      ? ['WhatsApp: the cards do not support a description: put the text of each card in its title.']
      : []),
    ...titleErrors(cards),
    ...mediaErrors(cards),
    ...cardButtonErrors(cards),
  ];
};
