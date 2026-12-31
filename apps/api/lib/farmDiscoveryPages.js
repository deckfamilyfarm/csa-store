import { readFile } from 'node:fs/promises';
import {
  confirmAtCheckout, deliveryCities, deliveryPage, DELIVERY_PATH, FARM_URL, getDeliveryCity,
  GUEST_SHOP_URL, homeDeliveryFee, homePage, JOIN_URL, membershipPage, pickupFee
} from '../../../design/template/vite-app/src/farmBuying.js';

const farmHost = new URL(FARM_URL).hostname;
const joinHost = new URL(JOIN_URL).hostname;
const legacyMap = new URL('../../../deploy/farm-site/url-map.json', import.meta.url);
const indexRoot = '<div id="root"></div>';
const escapes = { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value).replace(/[<>&"']/g, char => escapes[char]);
const paragraph = value => `<p>${escape(value)}</p>`;
const link = (href, label) => `<a href="${escape(href)}">${escape(label)}</a>`;
const list = items => `<ul>${items.map(item => `<li>${item}</li>`).join('')}</ul>`;

const business = {
  '@type': 'LocalBusiness',
  '@id': `${FARM_URL}/#farm`,
  name: 'Deck Family Farm',
  url: `${FARM_URL}/`,
  address: {
    '@type': 'PostalAddress',
    streetAddress: '25362 High Pass Road',
    addressLocality: 'Junction City',
    addressRegion: 'OR',
    postalCode: '97448',
    addressCountry: 'US'
  }
};

function publicPage(host, path, preview, local) {
  if ((path === '/' && host === joinHost) || (path === '/subscribe' && (preview || local))) {
    return { ...membershipPage, canonical: JOIN_URL, kind: 'membership' };
  }
  if ((path === '/' && (host === farmHost || preview)) || (path === '/farm' && local)) {
    return { ...homePage, canonical: `${FARM_URL}/`, kind: 'home' };
  }
  if (path === DELIVERY_PATH) return { ...deliveryPage, canonical: FARM_URL + path, kind: 'delivery' };
  const city = getDeliveryCity(path);
  if (city) return { ...city, canonical: FARM_URL + path, heading: `Delivery & Pickup in ${city.name}`, kind: 'city' };
}

function structuredData(page) {
  const graph = [business];
  if (page.kind !== 'home') {
    const names = page.kind === 'city' ? [page.name] : deliveryCities.map(city => city.name);
    graph.push({
      '@type': 'Service',
      name: page.kind === 'membership' ? 'Full Farm membership' : page.heading,
      description: page.description,
      provider: { '@id': business['@id'] },
      url: page.canonical,
      areaServed: names.map(name => ({ '@type': 'City', name, containedInPlace: { '@type': 'State', name: 'Oregon' } }))
    });
  }
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replaceAll('<', '\\u003c');
}

function pageBody(page, { homeHref, joinHref, farmPageHref, guestHref, addressHref }) {
  const deliveryHref = farmPageHref(DELIVERY_PATH);
  const nav = `<nav aria-label="Farm website">${list([
    link(homeHref, 'Deck Family Farm'), link(deliveryHref, 'Delivery & Pickup'),
    link(farmPageHref('/events'), 'Farm events'),
    link('https://fullfarmcsa.deckfamilyfarm.com/', 'Full Farm Shopping'),
    link(farmPageHref('/merchandise'), 'Merchandise')
  ])}</nav>`;
  const actions = list([
    link(joinHref, 'Join Full Farm'), link(guestHref, 'Shop as a Guest'),
    link(page.kind === 'home' ? deliveryHref : addressHref, page.kind === 'home' ? 'See delivery and pickup in your city' : 'Check your address')
  ]);
  let body = page.kind === 'home'
    ? paragraph(homePage.mission) + `<h2>${escape(homePage.shoppingHeading)}</h2>` + paragraph(homePage.intro)
    : paragraph(page.intro || homePage.intro);
  if (page.kind === 'home' || page.kind === 'membership') {
    if (page.kind === 'membership') body += paragraph(membershipPage.definition);
    body += paragraph(homePage.membership);
    body += actions;
    body += `<h2>Delivery &amp; Pickup</h2>${paragraph(deliveryPage.intro)}`;
    body += `<p>${link(deliveryHref, 'See service in Portland, Corvallis, Junction City, Salem and Eugene')}</p>`;
  } else if (page.kind === 'delivery') {
    body += actions;
    body += '<h2>Find your city</h2>' + list(deliveryCities.map(city =>
      `${link(farmPageHref(`${DELIVERY_PATH}/${city.slug}`), city.name)} ${escape(city.service)}`));
    body += `<h2>Delivery fees and order cutoffs</h2>${paragraph(`${pickupFee} ${homeDeliveryFee}`)}`;
    body += paragraph('Tuesday orders are generally due Sunday at 11:59 p.m. Pacific. Friday and Saturday orders are generally due Wednesday at 11:59 p.m. Pacific.');
    body += paragraph(confirmAtCheckout);
  } else {
    body += actions;
    body += `<h2>Home delivery and pickup</h2>${paragraph(page.service)}${list(page.pickup.map(escape))}`;
    body += paragraph(page.homeDelivery ? `${pickupFee} ${homeDeliveryFee}` : pickupFee);
    body += `<h2>When to order</h2>${paragraph(page.cutoff)}${paragraph(confirmAtCheckout)}`;
    body += `<h2>What to shop for</h2>${paragraph(page.shop)}`;
  }
  return `<header>${nav}</header><main><h1>${escape(page.heading)}</h1>${body}</main>`;
}

function render(template, page, navigation, noindex) {
  if (!template.includes(indexRoot)) throw new Error('The built storefront is missing its root element.');
  const head = [
    `<title>${escape(page.title)}</title>`,
    `<meta name="description" content="${escape(page.description)}">`,
    `<link rel="canonical" href="${escape(page.canonical)}">`,
    `<meta property="og:title" content="${escape(page.title)}">`,
    `<meta property="og:description" content="${escape(page.description)}">`,
    `<meta property="og:url" content="${escape(page.canonical)}">`,
    `<meta name="twitter:title" content="${escape(page.title)}">`,
    `<meta name="twitter:description" content="${escape(page.description)}">`,
    noindex ? '<meta name="robots" content="noindex, nofollow">' : '',
    `<script id="farm-discovery-schema" type="application/ld+json">${structuredData(page)}</script>`
  ].join('\n    ');
  return template
    .replace(/<title>[^<]*<\/title>/, '')
    .replace(/<meta\s+(?:name|property)="(?:description|og:(?:title|description|url)|twitter:(?:title|description))"[^>]*>/g, '')
    .replace('</head>', () => `${head}\n  </head>`)
    .replace(indexRoot, () => `<div id="root">${pageBody(page, navigation)}</div>`);
}

async function sitemap(host) {
  const urls = host === joinHost ? [JOIN_URL] : [
    ...JSON.parse(await readFile(legacyMap, 'utf8')).filter(([, status]) => status === 200).map(([path]) => FARM_URL + path),
    FARM_URL + DELIVERY_PATH,
    ...deliveryCities.map(city => `${FARM_URL}${DELIVERY_PATH}/${city.slug}`)
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map(url => `  <url><loc>${escape(url)}</loc></url>`).join('\n') + '\n</urlset>\n';
}

export function farmDiscoveryPages(dist, { isolatedPreview = false } = {}) {
  return async (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method)) return next();
    const host = req.hostname.toLowerCase();
    const preview = isolatedPreview || (process.env.FARM_PREVIEW_HOST || '').split(',').some(value => value.trim() === host);
    const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) || host.endsWith('.localhost');
    const publicHost = host === farmHost || host === joinHost;
    if (!publicHost && !preview && !local) return next();
    const path = req.path.replace(/\/$/, '') || '/';
    const noindex = preview || local;
    if (noindex) res.set('X-Robots-Tag', 'noindex, nofollow');
    if (path === '/robots.txt') {
      const robots = noindex ? 'User-agent: *\nDisallow: /\n' :
        `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nDisallow: /_staff-preview\n\nSitemap: https://${host}/sitemap.xml\n`;
      return res.type('text/plain').send(robots);
    }

    try {
      if (path === '/sitemap.xml') {
        return noindex ? res.sendStatus(404) : res.type('application/xml').send(await sitemap(host));
      }
      if (host === joinHost && path !== '/') return next();
      const page = publicPage(host, path, preview, local);
      if (!page) {
        if (path.startsWith(DELIVERY_PATH + '/')) {
          return res.status(404).send(`<!doctype html><html lang="en"><title>Delivery area unavailable | Deck Family Farm</title><main><h1>Delivery area unavailable</h1><p>${link(DELIVERY_PATH, 'See Delivery & Pickup areas')}</p></main></html>`);
        }
        return next();
      }
      const template = await readFile(new URL('index.html', dist), 'utf8');
      const navigation = {
        homeHref: preview ? '/' : local ? '/farm' : `${FARM_URL}/`,
        joinHref: preview || local ? '/subscribe' : JOIN_URL,
        farmPageHref: path => preview || local ? path : FARM_URL + path,
        guestHref: GUEST_SHOP_URL,
        addressHref: page.kind === 'membership' ? '#delivery-address' : JOIN_URL
      };
      return res.type('html').send(render(template, page, navigation, noindex));
    } catch (error) {
      return next(error);
    }
  };
}
