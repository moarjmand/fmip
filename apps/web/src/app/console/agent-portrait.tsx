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

/**
 * Each agent's drawn portrait (T-2278). The tile's colour is the agent's
 * group and the thing in its hand its work; neither says anything the name
 * beside it does not. Not drawn under 48 px, where the hands cannot be read.
 */
const PORTRAITS: Record<string, { image: StaticImageData; alt: string }> = {
  'chief-of-staff': {
    image: chiefOfStaff,
    alt: 'زنی با موی نقره‌ای که تخته‌شاسی فهرست کارها را در دست دارد.',
  },
  'data-auditor': {
    image: dataAuditor,
    alt: 'مردی کم‌مو و سبیل‌دار که از پشت ذره‌بین نگاه می‌کند.',
  },
  'ops-release': { image: opsRelease, alt: 'فردی با هدست و میکروفن و پیراهن آبی.' },
  'qa-engineer': { image: qaEngineer, alt: 'زنی با موی دم‌اسبی که نشان تأیید را بالا گرفته است.' },
  'code-reviewer': {
    image: codeReviewer,
    alt: 'مردی با موی کوتاه حنایی و عینک چهارگوش که برگه‌ی تغییرات کد را در دست دارد.',
  },
  'model-scientist': {
    image: modelScientist,
    alt: 'فردی با موی فر پرپشت و عینک گرد که نمودار یک منحنی را نشان می‌دهد.',
  },
  architect: {
    image: architect,
    alt: 'مردی با ریش سفید و کلاه ایمنی زرد که نقشه‌ی لوله‌شده در دست دارد.',
  },
  designer: { image: designer, alt: 'زنی با کلاه بره‌ی قرمز که مدادی بزرگ در دست دارد.' },
  security: { image: security, alt: 'زنی با روسری سبزآبی که سپری با نشان قفل جلو خود گرفته است.' },
  'product-strategist': {
    image: productStrategist,
    alt: 'مردی ریش‌دار که مهره‌ی اسب شطرنج را در دست دارد.',
  },
  'content-community': {
    image: contentCommunity,
    alt: 'زنی عینکی با موی گوجه‌ای که روزنامه‌ی باز را می‌خواند.',
  },
  'business-adviser': {
    image: businessAdviser,
    alt: 'مردی با دستار سرمه‌ای و ریش خاکستری که ترازویی در دست دارد.',
  },
  'marketing-manager': { image: marketingManager, alt: 'زنی خندان با موی موج‌دار و بلندگوی دستی.' },
  'seo-search': { image: seoSearch, alt: 'جوانی با کلاه بافتنی سبز و دوربین دوچشمی.' },
  'social-media': {
    image: socialMedia,
    alt: 'فردی با موی صورتی که گوشی در دست دارد و حباب قلب کنار سرش است.',
  },
  'growth-analyst': {
    image: growthAnalyst,
    alt: 'مردی با موی بلندِ تخت و گوشواره که گلدان نهال در دست دارد.',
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
  const portrait = Object.hasOwn(PORTRAITS, name) ? PORTRAITS[name] : undefined;
  // An agent newer than the drawings has none, rather than another's face.
  if (portrait === undefined) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a small drawing of our own; nothing to optimise.
    <img
      src={portrait.image.src}
      alt={described ? portrait.alt : ''}
      width={size}
      height={size}
      className={`shrink-0 ${className}`}
    />
  );
}
