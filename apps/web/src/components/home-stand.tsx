import { BrandLogo } from '@/components/brand-logo';
import { HomeStandPlace } from '@/components/home-stand-place';
import { BRAND_SLOGAN } from '@/lib/brand';

/**
 * The home page's stand (T-2400, D-630): a low band over the header, drawn as
 * rows of seats round the Stadio Mind logo, a few of them lit, with the slogan
 * in the same dots, as supporters hold it up. 84px on a phone, with the words
 * under the logo; 104px from 1024px, with the words at the row's start.
 *
 * The slogan is English on every page, as the logo is: it is part of the
 * brand, marked `lang="en"`, and its words are the text a screen reader hears.
 * It says nothing of the model, the founder or the community (rule 6). The
 * drawing is all in `app/brand/brand.css`.
 */
export function HomeStand() {
  return (
    <HomeStandPlace>
      <div className="page-frame home-stand-row">
        <BrandLogo detail="full" className="home-stand-logo" />
        <p className="home-stand-slogan" lang="en" data-testid="home-slogan">
          <span className="sr-only">{BRAND_SLOGAN}</span>
        </p>
      </div>
    </HomeStandPlace>
  );
}
