import type { StaticImageData } from 'next/image';
import chiefOfStaff from './portraits/chief-of-staff.svg';
import dataAuditor from './portraits/data-auditor.svg';
import opsRelease from './portraits/ops-release.svg';
import qaEngineer from './portraits/qa-engineer.svg';
import codeReviewer from './portraits/code-reviewer.svg';
import modelScientist from './portraits/model-scientist.svg';
import architect from './portraits/architect.svg';
import designer from './portraits/designer.svg';
import security from './portraits/security.svg';
import productStrategist from './portraits/product-strategist.svg';
import contentCommunity from './portraits/content-community.svg';
import businessAdviser from './portraits/business-adviser.svg';
import marketingManager from './portraits/marketing-manager.svg';
import seoSearch from './portraits/seo-search.svg';
import socialMedia from './portraits/social-media.svg';
import growthAnalyst from './portraits/growth-analyst.svg';
import crewWatch from './portraits/crew-watch.svg';
import { useT } from '#console-t';
import type { Words } from '@/lib/console-lang';

/**
 * Each agent's drawn portrait (T-2278). The tile's colour is the agent's
 * group and the thing in its hand its work; neither says anything the name
 * beside it does not. Not drawn under 48 px, where the hands cannot be read.
 */
const PORTRAITS: Record<string, { image: StaticImageData; alt: Words }> = {
  'chief-of-staff': {
    image: chiefOfStaff,
    alt: {
      fa: 'زنی با موی نقره‌ای که تخته‌شاسی فهرست کارها را در دست دارد.',
      en: 'A woman with silver hair holding a clipboard with a task list.',
    },
  },
  'data-auditor': {
    image: dataAuditor,
    alt: {
      fa: 'مردی کم‌مو و سبیل‌دار که از پشت ذره‌بین نگاه می‌کند.',
      en: 'A balding man with a moustache looking through a magnifying glass.',
    },
  },
  'ops-release': {
    image: opsRelease,
    alt: {
      fa: 'فردی با هدست و میکروفن و پیراهن آبی.',
      en: 'A person with a headset and microphone and a blue shirt.',
    },
  },
  'qa-engineer': {
    image: qaEngineer,
    alt: {
      fa: 'زنی با موی دم‌اسبی که نشان تأیید را بالا گرفته است.',
      en: 'A woman with a ponytail holding up a check mark.',
    },
  },
  'code-reviewer': {
    image: codeReviewer,
    alt: {
      fa: 'مردی با موی کوتاه حنایی و عینک چهارگوش که برگه‌ی تغییرات کد را در دست دارد.',
      en: 'A man with short ginger hair and square glasses holding a sheet of code changes.',
    },
  },
  'model-scientist': {
    image: modelScientist,
    alt: {
      fa: 'فردی با موی فر پرپشت و عینک گرد که نمودار یک منحنی را نشان می‌دهد.',
      en: 'A person with thick curly hair and round glasses showing a chart of a curve.',
    },
  },
  architect: {
    image: architect,
    alt: {
      fa: 'مردی با ریش سفید و کلاه ایمنی زرد که نقشه‌ی لوله‌شده در دست دارد.',
      en: 'A man with a white beard and a yellow hard hat holding a rolled-up plan.',
    },
  },
  designer: {
    image: designer,
    alt: {
      fa: 'زنی با کلاه بره‌ی قرمز که مدادی بزرگ در دست دارد.',
      en: 'A woman with a red beret holding a large pencil.',
    },
  },
  security: {
    image: security,
    alt: {
      fa: 'زنی با روسری سبزآبی که سپری با نشان قفل جلو خود گرفته است.',
      en: 'A woman with a teal headscarf holding a shield with a lock on it in front of her.',
    },
  },
  'product-strategist': {
    image: productStrategist,
    alt: {
      fa: 'مردی ریش‌دار که مهره‌ی اسب شطرنج را در دست دارد.',
      en: 'A bearded man holding a chess knight.',
    },
  },
  'content-community': {
    image: contentCommunity,
    alt: {
      fa: 'زنی عینکی با موی گوجه‌ای که روزنامه‌ی باز را می‌خواند.',
      en: 'A woman with glasses and her hair in a bun reading an open newspaper.',
    },
  },
  'business-adviser': {
    image: businessAdviser,
    alt: {
      fa: 'مردی با دستار سرمه‌ای و ریش خاکستری که ترازویی در دست دارد.',
      en: 'A man with a navy turban and a grey beard holding a pair of scales.',
    },
  },
  'marketing-manager': {
    image: marketingManager,
    alt: {
      fa: 'زنی خندان با موی موج‌دار و بلندگوی دستی.',
      en: 'A smiling woman with wavy hair and a megaphone.',
    },
  },
  'seo-search': {
    image: seoSearch,
    alt: {
      fa: 'جوانی با کلاه بافتنی سبز و دوربین دوچشمی.',
      en: 'A young person with a green knitted hat and binoculars.',
    },
  },
  'social-media': {
    image: socialMedia,
    alt: {
      fa: 'فردی با موی صورتی که گوشی در دست دارد و حباب قلب کنار سرش است.',
      en: 'A person with pink hair holding a phone, with a heart bubble beside their head.',
    },
  },
  'growth-analyst': {
    image: growthAnalyst,
    alt: {
      fa: 'مردی با موی بلندِ تخت و گوشواره که گلدان نهال در دست دارد.',
      en: 'A man with a flat-top haircut and an earring holding a potted seedling.',
    },
  },
  'crew-watch': {
    image: crewWatch,
    alt: {
      fa: 'زنی با دو گیس بافته و تل نارنجی که ربات کوچکی را کنارش گرفته است.',
      en: 'A woman with two braids and an orange headband holding a small robot beside her.',
    },
  },
};

export const hasPortrait = (name: string): boolean => Object.hasOwn(PORTRAITS, name);

/** `described` where the portrait stands by itself; beside the agent's name it is silent. */
export function AgentPortrait({
  name,
  size,
  described = false,
  className = '',
}: {
  name: string;
  size: 48 | 56 | 96;
  described?: boolean;
  className?: string;
}) {
  const t = useT();
  const portrait = Object.hasOwn(PORTRAITS, name) ? PORTRAITS[name] : undefined;
  // An agent newer than the drawings has none, rather than another's face.
  if (portrait === undefined) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a small drawing of our own; nothing to optimise.
    <img
      src={portrait.image.src}
      alt={described ? t(portrait.alt) : ''}
      width={size}
      height={size}
      className={`shrink-0 ${className}`}
    />
  );
}
