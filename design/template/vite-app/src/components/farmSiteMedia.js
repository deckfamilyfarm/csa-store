import homeMedia from "../generated/farmHomeMedia.json";

const mediaBase = import.meta.env.VITE_FARM_MEDIA_BASE_URL ||
  "https://dff-website-media.sfo3.cdn.digitaloceanspaces.com/";

export function farmSiteMediaUrl(key) {
  if (!/^farm-site\/v1\/[a-f0-9]{64}\.webp$/.test(key)) throw new Error("Invalid farm photo key.");
  const base = new URL(mediaBase);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) {
    throw new Error("Farm media requires an HTTPS base URL.");
  }
  return new URL(key, base.href.replace(/\/?$/, "/")).href;
}

export function farmHomePhotoUrl(name) {
  return import.meta.env.DEV ? `/images/farm-home/${name}.webp` : farmSiteMediaUrl(homeMedia[name]);
}
