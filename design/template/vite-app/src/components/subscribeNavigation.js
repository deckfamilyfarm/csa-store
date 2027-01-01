import { connectedPreviewUrl, isFarmPreviewHost, isLocalStorefrontHost, previewExperience } from '../storefrontRouting.js';
import { farmStaging } from '../farmStagingMode.js';
import { DELIVERY_PATH, GUEST_SHOP_URL, JOIN_URL } from '../farmBuying.js';

export const DELIVERY_MAP_URL =
  "https://berkeleymapper.berkeley.edu/index.html?tabfile=https://raw.githubusercontent.com/jdeck88/ffcsa_scripts/refs/heads/main/localline/data/delivery_data.tsv&configfile=https://raw.githubusercontent.com/jdeck88/ffcsa_scripts/refs/heads/main/dropsite_maps/dropsites2.xml&pointDisplay=markers&hideLegendItems=true";
export const PUBLIC_NEWSLETTER_URL = "https://newsletter.deckfamilyfarm.com/";

export function subscriptionStoreUrl() {
  if (farmStaging) return "/staging/catalog";
  return "https://fullfarmcsa.deckfamilyfarm.com/";
}

export function guestShopUrl() {
  return farmStaging ? "/staging/catalog" : GUEST_SHOP_URL;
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
  return reviewableUrl("/subscribe", JOIN_URL);
}

export function getDropsitesHostUrl() {
  return reviewableUrl("/dropsites", "https://dropsites.deckfamilyfarm.com/");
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

export function buildSubscribeNavLinks({ happeningsCurrent } = {}) {
  if (farmStaging) return [
    { label: "Our Farm", children: [
      { label: "About", href: getFarmPageUrl("/the-farm") },
      { label: "Our Farmily", href: getFarmPageUrl("/the-farmily") },
      { label: "Education", href: getFarmPageUrl("/intern-program") },
      { label: "Farm Dogs", href: getFarmPageUrl("/dogs") }
    ] },
    { label: "Delivery & Pickup", href: getFarmPageUrl(DELIVERY_PATH) },
    { label: "Events", href: getFarmPageUrl("/events"), current: happeningsCurrent === "events" },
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
      label: "Full Farm",
      children: [
        { label: "Subscribe", href: getSubscribeHostUrl() },
        { label: "Delivery & Pickup", href: getFarmPageUrl(DELIVERY_PATH) },
        { label: "Become a Drop Site Host", href: getDropsitesHostUrl() }
      ]
    },
    {
      label: "Happenings",
      children: [
        { label: "Newsletter", href: getNewsletterMenuUrl(), current: happeningsCurrent === "newsletter" },
        { label: "Blog", href: reviewableUrl("/newsletter/blog", `${PUBLIC_NEWSLETTER_URL}blog`), current: happeningsCurrent === "blog" },
        { label: "Events", href: getFarmPageUrl("/events"), current: happeningsCurrent === "events" }
      ]
    },
    {
      label: "Shop",
      children: [
        { label: "Full Farm Shopping", href: subscriptionStoreUrl(), analyticsEvent: "shop_click" },
        { label: "Merchandise", href: getMerchandiseHostUrl() }
      ]
    }
  ];
}
