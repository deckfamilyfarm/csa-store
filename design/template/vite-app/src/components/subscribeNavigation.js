import { isFarmPreviewHost, isLocalStorefrontHost } from '../storefrontRouting.js';
import { farmStaging } from '../farmStagingMode.js';

export const DELIVERY_MAP_URL =
  "https://berkeleymapper.berkeley.edu/index.html?tabfile=https://raw.githubusercontent.com/jdeck88/ffcsa_scripts/refs/heads/main/localline/data/delivery_data.tsv&configfile=https://raw.githubusercontent.com/jdeck88/ffcsa_scripts/refs/heads/main/dropsite_maps/dropsites2.xml&pointDisplay=markers&hideLegendItems=true";
export const PUBLIC_NEWSLETTER_URL = "https://newsletter.deckfamilyfarm.com/";

export function subscriptionStoreUrl() {
  return farmStaging ? "/staging/catalog" : "https://fullfarmcsa.deckfamilyfarm.com/";
}

function isLocalHost() {
  if (typeof window === "undefined") return false;
  return isLocalStorefrontHost(window.location.hostname);
}

function localPath(path) {
  if (typeof window === "undefined") return path;
  return `${window.location.origin}${path}`;
}

export function getSubscribeHostUrl() {
  if (farmStaging) return localPath("/staging/catalog");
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
  if (farmStaging) return localPath("/newsletter/");
  return isLocalHost() ? localPath("/newsletter/") : PUBLIC_NEWSLETTER_URL;
}

export function getFarmHomeUrl() {
  if (isLocalHost()) return localPath("/farm");
  return typeof window !== "undefined" && isFarmPreviewHost(window.location.hostname)
    ? localPath("/") : "https://www.deckfamilyfarm.com/";
}

export function getFarmPageUrl(path) {
  return isLocalHost() || (typeof window !== "undefined" && isFarmPreviewHost(window.location.hostname))
    ? localPath(path) : `https://www.deckfamilyfarm.com${path}`;
}

export function buildSubscribeNavLinks({ newsletterCurrent = false } = {}) {
  if (farmStaging) return [
    { label: "Our Farm", children: [
      { label: "About", href: getFarmPageUrl("/the-farm") },
      { label: "Our Farmily", href: getFarmPageUrl("/the-farmily") },
      { label: "Education", href: getFarmPageUrl("/intern-program") },
      { label: "Farm Dogs", href: getFarmPageUrl("/dogs") }
    ] },
    { label: "Events", href: getFarmPageUrl("/events") },
    { label: "Sample catalog", href: "/staging/catalog" }
  ];
  return [
    {
      label: "Our Farm",
      children: [
        { label: "About", href: getFarmPageUrl("/the-farm") },
        { label: "Our Farmily", href: getFarmPageUrl("/the-farmily") },
        { label: "Education", href: getFarmPageUrl("/intern-program") },
        { label: "Farm Dogs", href: getFarmPageUrl("/dogs") }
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
    { label: "Events", href: getFarmPageUrl("/events") },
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
