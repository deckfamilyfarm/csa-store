import React, { useEffect } from "react";
import {
  confirmAtCheckout, deliveryCities, deliveryPage, DELIVERY_PATH, getDeliveryCity,
  homeDeliveryFee, JOIN_URL, pickupFee
} from "../farmBuying.js";
import { farmStaging } from "../farmStagingMode.js";
import { isPublicFarmAnalyticsHost, trackFarmJourneyClick, trackGoogleAnalyticsPageView } from "../analytics.js";
import { DeckPageHeader } from "./DeckPageHeader.jsx";
import { SubscribeFooter } from "./SubscribeFooter.jsx";
import { farmHomePhotoUrl } from "./farmSiteMedia.js";
import { getFarmPageUrl, getSubscribeHostUrl, guestShopUrl } from "./subscribeNavigation.js";
import "./farmHomepage.css";

const photos = {
  guide: { name: "market-garden", caption: "The farm’s market garden", position: "50% 58%" },
  portland: { name: "market-stand", caption: "Full Farm’s farmers market stand", position: "50% 56%" },
  corvallis: { name: "csa-produce", caption: "Fresh greens and vegetables from the farm", position: "50% 60%" },
  "junction-city": { name: "hero-farm-tour", caption: "A tour at Deck Family Farm in Junction City", position: "50% 63%" },
  salem: { name: "hero-eggs-tomatoes", caption: "Farm eggs and seasonal produce", position: "50% 50%" },
  eugene: { name: "farm-table", caption: "Guests sharing a harvest table at the farm", position: "50% 50%" }
};

function DeliveryPhoto({ photo, featured = false }) {
  return <img
    className="farm-delivery-photo"
    src={farmHomePhotoUrl(photo.name)}
    alt={featured ? "" : photo.caption}
    style={{ objectPosition: photo.position }}
    loading={featured ? "eager" : "lazy"}
    decoding="async"
  />;
}

export default function FarmDelivery() {
  const city = getDeliveryCity(window.location.pathname);
  const page = city || deliveryPage;
  const heading = city ? `Delivery & Pickup in ${city.name}` : page.heading;
  const photo = photos[city?.slug || "guide"];

  useEffect(() => {
    document.title = page.title;
    const description = document.querySelector('meta[name="description"]');
    if (description) description.content = page.description;
    if (isPublicFarmAnalyticsHost()) trackGoogleAnalyticsPageView({ title: page.title });
  }, [page]);

  return (
    <div className="subscribe-page farm-home farm-delivery">
      <a className="farm-skip-link" href="#farm-content">Skip to content</a>
      <DeckPageHeader />
      <main id="farm-content" className="container farm-section">
        {city && <a className="farm-delivery-back" href={getFarmPageUrl(DELIVERY_PATH)}>All delivery and pickup areas</a>}
        <div className="farm-delivery-lead">
          <header className="farm-delivery-intro">
            <h1>{heading}</h1>
            <p>{page.intro}</p>
            <div className="farm-actions">
              {farmStaging ? <a className="button" href={guestShopUrl()}>Explore the sample catalog</a> : <>
                <a className="button" href={JOIN_URL}>Check your address</a>
                <a className="button alt" href={guestShopUrl()} onClick={() => trackFarmJourneyClick("shop_click")}>Shop as a Guest</a>
                <a className="button alt" href={getSubscribeHostUrl()} onClick={() => trackFarmJourneyClick("join_full_farm_click")}>Join Full Farm</a>
              </>}
            </div>
          </header>
          <figure className="farm-delivery-feature">
            <DeliveryPhoto photo={photo} featured />
            <figcaption>{photo.caption}</figcaption>
          </figure>
        </div>

        {city ? <div className="farm-delivery-details">
          <section>
            <h2>Home delivery and pickup</h2>
            <p>{city.service}</p>
            <ul>{city.pickup.map(site => <li key={site}>{site}</li>)}</ul>
            <p>{pickupFee} {city.homeDelivery && homeDeliveryFee}</p>
          </section>
          <section>
            <h2>When to order</h2>
            <p>{city.cutoff}</p>
            <p>{confirmAtCheckout}</p>
          </section>
          <section>
            <h2>What to shop for</h2>
            <p>{city.shop}</p>
          </section>
        </div> : <>
          <section className="farm-delivery-details">
            <h2>Find your city</h2>
            <ul className="farm-delivery-cities">
              {deliveryCities.map(({ slug, name, service }) => (
                <li key={slug}>
                  <a className="farm-delivery-card" href={getFarmPageUrl(`${DELIVERY_PATH}/${slug}`)} aria-labelledby={`delivery-${slug}`}>
                    <DeliveryPhoto photo={photos[slug]} />
                    <div className="farm-delivery-card-copy">
                      <h3 id={`delivery-${slug}`}>{name}</h3>
                      <p>{service}</p>
                    </div>
                  </a>
                </li>
              ))}
            </ul>
          </section>
          <section className="farm-delivery-details">
            <h2>Delivery fees and order cutoffs</h2>
            <p>{pickupFee} {homeDeliveryFee}</p>
            <p>Tuesday orders are generally due Sunday at 11:59 p.m. Pacific. Friday and Saturday orders are generally due Wednesday at 11:59 p.m. Pacific.</p>
            <p>{confirmAtCheckout}</p>
          </section>
        </>}
      </main>
      <SubscribeFooter />
    </div>
  );
}
