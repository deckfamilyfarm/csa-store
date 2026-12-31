import React, { useEffect, useState } from "react";
import { isLocalStorefrontHost } from "../storefrontRouting.js";
import { DeckPageHeader } from "./DeckPageHeader.jsx";
import { FarmContactForm } from "./FarmContactForm.jsx";
import { farmSiteMediaUrl } from "./farmSiteMedia.js";
import homeMedia from "../generated/farmHomeMedia.json";
import { farmStaging } from "../farmStagingMode.js";
import { DELIVERY_PATH, homePage } from "../farmBuying.js";
import { isPublicFarmAnalyticsHost, trackFarmJourneyClick, trackGoogleAnalyticsPageView } from "../analytics.js";
import {
  getFarmPageUrl,
  getNewsletterMenuUrl,
  getSubscribeHostUrl,
  guestShopUrl
} from "./subscribeNavigation.js";
import "./farmHomepage.css";

const markets = [
  {
    name: "Lane County Farmers Market", address: "Farmers Market Pavilion, 8th Avenue & Oak Street, Eugene",
    hours: ["Jan. 17–Dec. 19 · Sat. 9 am–2 pm"], href: "https://www.lanecountyfarmersmarket.org/"
  },
  {
    name: "Hillsdale", address: "1405 SW Vermont Street",
    hours: ["April–Nov. · Sun. 9 am–1 pm", "Dec.–March · 1st & 3rd Sun. 9 am–1 pm"], href: "https://www.hillsdalefarmersmarket.com/"
  },
  {
    name: "Hollywood", address: "4420 NE Hancock Street",
    hours: ["April–Nov. · Sat. 8 am–1 pm", "Dec.–March · 1st & 3rd Sat. 8 am–1 pm"], href: "https://hollywoodfarmersmarket.org/"
  },
  {
    name: "King", address: "NE 7th Avenue & Wygant Street",
    hours: ["May–Nov. · Sun. 10 am–2 pm"], href: "https://www.portlandfarmersmarket.org/our-markets/king/"
  },
  {
    name: "Montavilla", address: "7700 SE Stark Street",
    hours: ["Year-round · Sun. 10 am–2 pm"], href: "https://montavillamarket.org/"
  },
  {
    name: "Portland State University", address: "1803 SW Park Avenue",
    hours: ["Year-round · Sat. 8:30 am–2 pm"], href: "https://www.portlandfarmersmarket.org/our-markets/psu/"
  },
  {
    name: "St. Johns", address: "8300 N Central Street",
    hours: ["May–Nov. · Sat. 9 am–2 pm"], href: "https://www.stjohnsopportunity.org/stjohnsfarmersmarket"
  },
  {
    name: "Springfield", address: "225 5th Street (City Hall)",
    hours: ["June–Oct. · Sun. 10 am–2 pm"]
  }
];

function homePhoto(name) {
  return import.meta.env.DEV ? "/images/farm-home/" + name + ".webp" : farmSiteMediaUrl(homeMedia[name]);
}

const heroPhotos = [
  { name: "hero-eggs-tomatoes", label: "Eggs and tomatoes" },
  { name: "hero-farm-tour", label: "Farm tour" },
  { name: "cattle-on-pasture", label: "Beef cattle on pasture" }
];
const rotationDelayMs = 4200;
const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

function FarmHero() {
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(() => !window.matchMedia(reducedMotionQuery).matches);

  useEffect(() => {
    const preference = window.matchMedia(reducedMotionQuery);
    const onChange = event => { if (event.matches) setPlaying(false); };
    preference.addEventListener("change", onChange);
    return () => preference.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setCurrent(index => (index + 1) % heroPhotos.length), rotationDelayMs);
    return () => window.clearInterval(timer);
  }, [playing]);

  return (
    <section className="farm-hero" aria-labelledby="farm-hero-title">
      {heroPhotos.map(({ name }, index) => (
        <img
          key={name}
          className={index === current ? "farm-hero-photo active" : "farm-hero-photo"}
          src={homePhoto(name)}
          alt=""
          decoding="async"
          fetchPriority={index === 0 ? "high" : "low"}
        />
      ))}
      <div className="container farm-hero-content">
        <div className="farm-hero-copy">
          <h1 id="farm-hero-title">{homePage.heading}</h1>
          <p>{homePage.mission}</p>
        </div>
      </div>
      <div className="farm-hero-controls" role="group" aria-label="Banner photos">
        {heroPhotos.map(({ name, label }, index) => (
          <button
            key={name}
            type="button"
            className="farm-hero-dot"
            aria-label={label}
            aria-current={index === current ? "true" : undefined}
            onClick={() => {
              setPlaying(false);
              setCurrent(index);
            }}
          />
        ))}
        <button
          type="button"
          className="farm-hero-play"
          aria-label={playing ? "Pause slideshow" : "Play slideshow"}
          onClick={() => setPlaying(value => !value)}
        >
          <span aria-hidden="true">{playing ? "Ⅱ" : "▶"}</span>
        </button>
      </div>
    </section>
  );
}

export default function FarmHomepage() {
  useEffect(() => {
    const originalTitle = document.title;
    const description = document.querySelector('meta[name="description"]');
    const originalDescription = description?.content;
    document.title = homePage.title;
    if (description) description.content = homePage.description;
    if (isPublicFarmAnalyticsHost()) trackGoogleAnalyticsPageView({ title: homePage.title });
    return () => {
      document.title = originalTitle;
      if (description) description.content = originalDescription;
    };
  }, []);

  const subscribe = getSubscribeHostUrl();
  const shop = guestShopUrl();
  const delivery = getFarmPageUrl(DELIVERY_PATH);
  const liabilityBase = isLocalStorefrontHost(window.location.hostname) ? "" : "https://store.deckfamilyfarm.com";

  return (
    <div className="subscribe-page farm-home">
      <a className="farm-skip-link" href="#farm-content">Skip to content</a>
      <DeckPageHeader />

      <main id="farm-content" tabIndex={-1}>
        <FarmHero />

        <section className="farm-intro farm-section" aria-labelledby="farm-intro-title">
          <div className="container">
            <div className="farm-intro-heading">
              <img src="/images/full-farm-csa-logo.png" alt="" width="80" height="80" />
              <h2 id="farm-intro-title">{homePage.shoppingHeading}</h2>
            </div>
            <p>{homePage.intro}</p>
            <p>{homePage.membership}</p>
            <div className="farm-actions">
              <a className="button" href={subscribe} onClick={() => trackFarmJourneyClick("join_full_farm_click")}>{farmStaging ? "Explore the sample catalog" : "Join Full Farm"}</a>
              {!farmStaging && <a className="button alt" href={shop} onClick={() => trackFarmJourneyClick("shop_click")}>Shop as a Guest</a>}
            </div>
            <a className="farm-intro-delivery" href={delivery}>See delivery and pickup in your city</a>
          </div>
        </section>

        <section className="farm-csa farm-section" aria-labelledby="farm-csa-title">
          <div className="container farm-csa-grid">
            <img className="farm-csa-photo" src={homePhoto("csa-produce")} alt="Fresh parsley, peppers, and squash from the farm"
              width="1076" height="1100" loading="lazy" />
            <div className="farm-csa-copy">
              <img className="farm-seal" src="/images/subscribe-footer-logo.avif" alt="" width="88" height="88" loading="lazy" />
              <h2 id="farm-csa-title">Delivery &amp; Pickup</h2>
              <p>Choose home delivery where available or a free pickup site. We serve Portland, Corvallis, Junction City, Salem and Eugene.</p>
              <div className="farm-actions">
                <a className="button" href={delivery}>See Delivery &amp; Pickup</a>
              </div>
            </div>
          </div>
        </section>

        <section className="container farm-eat farm-section" aria-labelledby="farm-eat-title">
          <h2 id="farm-eat-title">Eat fresh and local every day!</h2>
          <div className="farm-photo-links">
            <a href={subscribe} onClick={() => trackFarmJourneyClick("join_full_farm_click")}>
              <img src={homePhoto("market-garden")} alt="" width="759" height="850" loading="lazy" />
              <span>Join</span>
            </a>
            <a href={shop} onClick={() => trackFarmJourneyClick("shop_click")}>
              <img src={homePhoto("market-stand")} alt="" width="920" height="1050" loading="lazy" />
              <span>Shop</span>
            </a>
            <a href="#markets">
              <img src={homePhoto("farm-table")} alt="" width="1050" height="700" loading="lazy" />
              <span>Eat</span>
            </a>
          </div>
          <div className="farm-shop-callout">
            <div>
              <h3>Not ready to join?</h3>
              <p>Order as a guest and choose a pickup site or check your address for home delivery.</p>
            </div>
            <a className="button" href={shop} onClick={() => trackFarmJourneyClick("shop_click")}>Shop the farm store</a>
          </div>
        </section>

        <section className="farm-markets farm-section" id="markets" aria-labelledby="farm-markets-title">
          <div className="container">
            <h2 id="farm-markets-title">Find us at the market</h2>
            <p className="farm-market-note">Market schedules can change. Check with the market before visiting.</p>
            <ul className="farm-market-list">
              {markets.map(({ name, address, hours, href }) => (
                <li key={name}>
                  <h3>{href ? <a href={href}>{name} <span aria-hidden="true">↗</span></a> : name}</h3>
                  <p>{address}</p>
                  {hours.map(line => <p key={line}>{line}</p>)}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="container farm-social farm-section" aria-labelledby="farm-social-title">
          <h2 id="farm-social-title">Follow along with us on social</h2>
          <div className="farm-actions">
            <a className="button alt" href="https://www.instagram.com/deckfamilyfarm">Instagram</a>
            <a className="button alt" href="https://www.facebook.com/deckfamilyfarm">Facebook</a>
          </div>
        </section>
      </main>

      <footer className="farm-footer" id="contact">
        <div className="container farm-footer-grid">
          <div>
            <h2 id="farm-contact-title">Contact the farm</h2>
            <address>
              25362 High Pass Road<br />
              Junction City, OR 97448
            </address>
            {!farmStaging && <>
              <p>General, Education and Farm Dogs<br /><a href="mailto:info@deckfamilyfarm.com">info@deckfamilyfarm.com</a></p>
              <p>Full Farm<br /><a href="mailto:fullfarmcsa@deckfamilyfarm.com">fullfarmcsa@deckfamilyfarm.com</a></p>
            </>}
          </div>
          <FarmContactForm />
          {!farmStaging && <nav aria-label="Farm footer">
            <a href={getNewsletterMenuUrl()}>Newsletter</a>
            <a href={liabilityBase + "/liability/visitor"}>Visitor liability release</a>
            <a href={liabilityBase + "/liability/horse"}>Horse liability release</a>
            <a href={liabilityBase + "/liability/firearm"}>Firearms liability release</a>
          </nav>}
        </div>
      </footer>
    </div>
  );
}
