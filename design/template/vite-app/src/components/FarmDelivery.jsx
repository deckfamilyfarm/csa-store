import React, { useEffect } from "react";
import {
  confirmAtCheckout, deliveryCities, deliveryPage, DELIVERY_PATH, getDeliveryCity,
  homeDeliveryFee, JOIN_URL, pickupFee
} from "../farmBuying.js";
import { farmStaging } from "../farmStagingMode.js";
import { isPublicFarmAnalyticsHost, trackFarmJourneyClick, trackGoogleAnalyticsPageView } from "../analytics.js";
import { DeckPageHeader } from "./DeckPageHeader.jsx";
import { getFarmPageUrl, getSubscribeHostUrl, guestShopUrl } from "./subscribeNavigation.js";
import "./farmHomepage.css";

export default function FarmDelivery() {
  const city = getDeliveryCity(window.location.pathname);
  const page = city || deliveryPage;
  const heading = city ? `Delivery & Pickup in ${city.name}` : page.heading;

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
                  <h3><a href={getFarmPageUrl(`${DELIVERY_PATH}/${slug}`)}>{name}</a></h3>
                  <p>{service}</p>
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
    </div>
  );
}
