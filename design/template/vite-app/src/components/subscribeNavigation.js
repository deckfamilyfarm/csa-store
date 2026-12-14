export const DELIVERY_MAP_URL =
  "https://berkeleymapper.berkeley.edu/index.html?tabfile=https://raw.githubusercontent.com/jdeck88/ffcsa_scripts/refs/heads/main/localline/data/delivery_data.tsv&configfile=https://raw.githubusercontent.com/jdeck88/ffcsa_scripts/refs/heads/main/dropsite_maps/dropsites2.xml&pointDisplay=markers&hideLegendItems=true";

export function subscriptionStoreUrl() {
  return "https://fullfarmcsa.deckfamilyfarm.com/";
}

export function isLocalHost() {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname.toLowerCase();
  return host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]";
}

function localPath(path) {
  if (typeof window === "undefined") return path;
  return `${window.location.origin}${path}`;
}

export function getSubscribeHostUrl() {
  return isLocalHost() ? localPath("/subscribe") : "https://subscribe.deckfamilyfarm.com/";
}

export function getDropsitesHostUrl() {
  return isLocalHost() ? localPath("/dropsites") : "https://dropsites.deckfamilyfarm.com/";
}

export function getTurkeyHostUrl() {
  return isLocalHost() ? localPath("/turkeys") : "https://turkeys.deckfamilyfarm.com/";
}

export function getMerchandiseHostUrl() {
  return isLocalHost() ? localPath("/merchandise") : "https://merchandise.deckfamilyfarm.com/";
}

export function getNewsletterMenuUrl() {
  return isLocalHost() ? localPath("/newsletter/") : "https://www.deckfamilyfarm.com/blog";
}

export function getFarmHomeUrl() {
  return isLocalHost() ? localPath("/") : "https://www.deckfamilyfarm.com/";
}

export function buildSubscribeNavLinks({ newsletterCurrent = false } = {}) {
  return [
    {
      label: "Our Farm",
      children: [
        { label: "About", href: "https://www.deckfamilyfarm.com/the-farm" },
        { label: "Our Farmily", href: "https://www.deckfamilyfarm.com/the-farmily" },
        { label: "Education", href: "https://www.deckfamilyfarm.com/intern-program" },
        { label: "Farm Dogs", href: "https://www.deckfamilyfarm.com/dogs" }
      ]
    },
    {
      label: "Full Farm CSA",
      children: [
        { label: "Subscribe", href: getSubscribeHostUrl() },
        { label: "Become a Drop Site Host", href: getDropsitesHostUrl() }
      ]
    },
    { label: "Newsletter", href: getNewsletterMenuUrl(), current: newsletterCurrent },
    { label: "Events", href: "https://www.deckfamilyfarm.com/events" },
    {
      label: "Shop",
      children: [
        { label: "Turkeys", href: getTurkeyHostUrl() },
        { label: "CSA Shopping", href: subscriptionStoreUrl() },
        { label: "Merchandise", href: getMerchandiseHostUrl() }
      ]
    }
  ];
}
