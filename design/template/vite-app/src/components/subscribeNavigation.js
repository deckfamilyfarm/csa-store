import { connectedPreviewUrl, isFarmPreviewHost, isLocalStorefrontHost, previewExperience } from '../storefrontRouting.js';
import { farmStaging } from '../farmStagingMode.js';

export const DELIVERY_MAP_URL =
  "https://berkeleymapper.berkeley.edu/index.html?tabfile=https://raw.githubusercontent.com/jdeck88/ffcsa_scripts/refs/heads/main/localline/data/delivery_data.tsv&configfile=https://raw.githubusercontent.com/jdeck88/ffcsa_scripts/refs/heads/main/dropsite_maps/dropsites2.xml&pointDisplay=markers&hideLegendItems=true";
export const PUBLIC_NEWSLETTER_URL = "https://newsletter.deckfamilyfarm.com/";

export function subscriptionStoreUrl() {
  if (farmStaging) return "/staging/catalog";
  return isConnectedPreview() ? connectedPreviewUrl("/?experience=store") : "https://fullfarmcsa.deckfamilyfarm.com/";
}

function isConnectedPreview() {
  return typeof window !== "undefined" && Boolean(previewExperience(window.location.hostname));
}

function isLocalHost() {
  if (typeof window === "undefined") return false;
  return isLocalStorefrontHost(window.location.hostname);
}

function localPath(path) {
  if (typeof window === "undefined") return path;
  return `${window.location.origin}${path}`;
}

function reviewableUrl(path, liveUrl) {
  if (isConnectedPreview()) return connectedPreviewUrl(path);
  return isLocalHost() ? localPath(path) : liveUrl;
}

export function getSubscribeHostUrl() {
  if (farmStaging) return localPath("/staging/catalog");
  return reviewableUrl("/subscribe", "https://subscribe.deckfamilyfarm.com/");
}

export function getDropsitesHostUrl() {
  return reviewableUrl("/dropsites", "https://dropsites.deckfamilyfarm.com/");
}

export function getTurkeyHostUrl() {
  return reviewableUrl("/turkeys", "https://turkeys.deckfamilyfarm.com/");
}

export function getMerchandiseHostUrl() {
  return reviewableUrl("/merchandise", "https://merchandise.deckfamilyfarm.com/");
}

export function getNewsletterMenuUrl() {
  if (farmStaging) return localPath("/newsletter/");
  return reviewableUrl("/newsletter/", PUBLIC_NEWSLETTER_URL);
}

export function getFarmHomeUrl() {
  if (isLocalHost()) return localPath("/farm");
  if (isConnectedPreview()) return connectedPreviewUrl("/");
  return typeof window !== "undefined" && isFarmPreviewHost(window.location.hostname)
    ? localPath("/") : "https://www.deckfamilyfarm.com/";
}

export function getFarmPageUrl(path) {
  if (isConnectedPreview()) return connectedPreviewUrl(path);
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
