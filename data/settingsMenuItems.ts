import {AvalancheCenterID} from 'types/nationalAvalancheCenter';

export const settingsMenuItems: Record<AvalancheCenterID, {title: string; url: string}[]> = {
  NWAC: [
    {
      title: 'About NWAC',
      url: 'https://nwac.us/about/about-us',
    },
    {
      title: 'Avalanche Education',
      url: 'https://nwac.us/education/the-avalanche-education-roadmap',
    },
    {
      title: 'Become A Member',
      url: 'https://give.nwac.us/give/497748//#!/donation/checkout?c_src=avy',
    },
    {
      title: 'Volunteer With NWAC',
      url: 'https://nwac.us/support/volunteer',
    },
    {
      title: 'Latest News',
      url: 'https://nwac.us/blog',
    },
  ],
  SNFAC: [
    {
      title: 'About SAC',
      url: 'https://www.sawtoothavalanche.com/about/about-us',
    },
    {
      title: 'Avalanche Education',
      url: 'https://www.sawtoothavalanche.com/education/classes',
    },
    {
      title: 'Become a Member',
      url: 'https://friends.sawtoothavalanche.com/memberships/',
    },
    {
      title: 'News and Events',
      url: 'https://friends.sawtoothavalanche.com/news-events/',
    },
  ],
  BTAC: [
    {
      title: 'About BTAC',
      url: 'https://bridgertetonavalanchecenter.org/staff/',
    },
    {
      title: 'Avalanche Education',
      url: 'https://bridgertetonavalanchecenter.org/events/category/education/',
    },
    {
      title: 'Weather Resources',
      url: 'https://bridgertetonavalanchecenter.org/weather-resources/',
    },
    {
      title: 'Donate',
      url: 'https://secure.everyaction.com/ECWEcLTS_E2Y7Cxg1Y_68w2',
    },
    {
      title: 'News & Events',
      url: 'https://bridgertetonavalanchecenter.org/news/',
    },
  ],
  CBAC: [
    {
      title: 'About CBAC',
      url: 'https://cbavalanchecenter.org/about-us/',
    },
    {
      title: 'Avalanche Terrain Map',
      url: 'https://www.onxmaps.com/built-with-onx/embed/1j_ML2YN5V8',
    },
    {
      title: 'Donate/Join',
      url: 'https://cbavalanchecenter.org/membership/',
    },
    {
      title: 'News and Events',
      url: 'https://cbavalanchecenter.org/category/backcountry-notes/',
    },
  ],
  SAC: [
    {
      title: 'About SAC',
      url: 'https://www.sierraavalanchecenter.org/about/about-us',
    },
    {
      title: 'Education',
      url: 'https://www.sierraavalanchecenter.org/education',
    },
    {
      title: 'Donate',
      url: 'https://www.sierraavalanchecenter.org/support/donate',
    },
    {
      title: 'Events',
      url: 'https://www.sierraavalanchecenter.org/events',
    },
  ],
  COAA: [
    {
      title: 'About COAC',
      url: 'https://www.coavalanche.org/about/?utm_source=avy-app&utm_medium=app&utm_campaign=about',
    },
    {
      title: 'Become a Member',
      url: 'https://shop.coavalanche.org/products/coac-membership?utm_source=avy-app&utm_medium=app&utm_campaign=membership',
    },
    {
      title: 'Events',
      url: 'https://www.coavalanche.org/events/?utm_source=avy-app&utm_medium=app&utm_campaign=events',
    },
  ],
  PAC: [
    {
      title: 'About PAC',
      url: 'https://payetteavalanche.org/about/about-us',
    },
    {
      title: 'Weather Resources',
      url: 'https://payetteavalanche.org/weather/weather-tools',
    },
    {
      title: 'Avalanche Education Calendar',
      url: 'https://payetteavalanche.org/education/classes',
    },
    {
      title: 'Donate',
      url: 'https://www.paypal.com/donate?hosted_button_id=MS3VKF6EKNRSA',
    },
    {
      title: 'News',
      url: 'https://payetteavalanche.org/blog?tags=news',
    },
  ],
  FAC: [
    {
      title: 'Avalanche Education',
      url: 'https://www.flatheadavalanche.org/education',
    },
    {
      title: 'FlatheadAvalanche.org',
      url: 'https://www.flatheadavalanche.org',
    },
    {
      title: 'Support Flathead Avalanche',
      url: 'https://www.flatheadavalanche.org/support',
    },
  ],
  BAC: [],
  CNFAIC: [
    {
      title: 'Donate',
      url: 'https://www.cnfaic.org/friends/donate/',
    },
    {
      title: 'About CNFAIC',
      url: 'https://www.cnfaic.org/resources/about/',
    },
    {
      title: 'News',
      url: 'https://www.cnfaic.org/resources/news/',
    },
    {
      title: 'Maps',
      url: 'https://www.cnfaic.org/resources/maps/',
    },
    {
      title: 'Friends of Chugach Avalanche Center',
      url: 'https://www.cnfaic.org/friends/',
    },
  ],
  ESAC: [
    {
      title: 'Donate',
      url: 'https://www.esavalanche.org/donate/',
    },
    {
      title: 'About Us',
      url: 'https://www.esavalanche.org/about/',
    },
    {
      title: 'How To Use The Forecast',
      url: 'https://www.esavalanche.org/avalanche-forecast-tutorial/',
    },
    {
      title: 'Upcoming Events',
      url: 'https://www.esavalanche.org/classes-events/list/',
    },
    {
      title: 'Motorized / OSV Resources',
      url: 'https://www.esavalanche.org/osv/#/osv',
    },
    {
      title: 'Local Avalanche Course Providers',
      url: 'https://www.esavalanche.org/local-avalanche-course-providers/',
    },
  ],
  EWYAIX: [],
  GNFAC: [
    {
      title: 'About GNFAC',
      url: 'https://www.mtavalanche.com/gnfac/staff',
    },
    {
      title: 'Weather Resources',
      url: 'https://www.mtavalanche.com/weather',
    },
    {
      title: 'Avalanche Education',
      url: 'https://www.mtavalanche.com/workshops/calendar',
    },
    {
      title: 'Donate',
      url: 'https://www.mtavalanche.com/gnfac/donate',
    },
    {
      title: 'Contact',
      url: 'https://www.mtavalanche.com/contact',
    },
  ],
  HAC: [],
  HPAC: [
    {
      title: 'About HPAC',
      url: 'https://hpavalanche.org/about/',
    },
    {
      title: 'Donate',
      url: 'https://hpavalanche.org/donate/',
    },
    {
      title: 'Upcoming Events',
      url: 'https://hpavalanche.org/about/events/',
    },
    {
      title: 'Scholarships',
      url: 'https://hpavalanche.org/about/scholarship-fund/',
    },
    {
      title: 'Maps and Resources',
      url: 'https://hpavalanche.org/about/resources/',
    },
    {
      title: 'Monthly Newsletter',
      url: 'https://mailchi.mp/hpavalanche/news',
    },
  ],
  IPAC: [],
  KPAC: [
    {
      title: 'Courses',
      url: 'https://kachinapeaks.org/classes-and-registration',
    },
    {
      title: 'Donate/Sponsor',
      url: 'https://kachinapeaks.org/Support',
    },
    {
      title: 'Newsletter',
      url: 'https://kachinapeaks.org/Newsletter',
    },
    {
      title: 'About',
      url: 'https://kachinapeaks.org/About',
    },
    {
      title: 'Contact',
      url: 'https://kachinapeaks.org/Contact',
    },
  ],
  MSAC: [],
  MWAC: [],
  TAC: [],
  VAC: [],
  WAC: [
    {
      title: 'About WAC',
      url: 'https://wallowaavalanchecenter.org/about/',
    },
    {
      title: 'Avalanche Education',
      url: 'https://store.wallowaavalanchecenter.org/product-category/avalanche-courses/',
    },
    {
      title: 'Donate',
      url: 'https://store.wallowaavalanchecenter.org/make-a-donation/',
    },
    {
      title: 'Classes and Events',
      url: 'https://wallowaavalanchecenter.org/classes-events/',
    },
    {
      title: 'Become a Member',
      url: 'https://store.wallowaavalanchecenter.org/product-category/wac-membership/',
    },
  ],
  WCMAC: [],
  CAAC: [],
  // The following are unsupported
  CAIC: [],
  SOAIX: [],
  EARAC: [],
  CAC: [],
  UAC: [],
  NYSAC: [],
};
