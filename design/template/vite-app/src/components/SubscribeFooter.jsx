import React, { useEffect, useId, useRef } from "react";
import { farmStaging } from "../farmStagingMode.js";
import { isLocalStorefrontHost } from "../storefrontRouting.js";
import { FarmContactForm } from "./FarmContactForm.jsx";
import { SubscribeEmailSignupLink } from "./SubscribeEmailSignup.jsx";

const liabilityLinks = [
  ["visitor", "Visitor Liability Release"],
  ["horse", "Horse Liability Release"],
  ["firearm", "Firearms Liability Release"]
];
const reviewOnly = import.meta.env.VITE_FARM_STAFF_VIEW_ONLY === "true";

export function SubscribeFooter() {
  const dialog = useRef(null);
  const titleId = useId();
  const local = isLocalStorefrontHost(window.location.hostname);
  const releaseBase = local ? "" : "https://store.deckfamilyfarm.com";

  function openContact() {
    if (!dialog.current.open) dialog.current.showModal();
  }

  useEffect(() => {
    function openLinkedContact() {
      if (window.location.hash === "#contact") openContact();
    }
    openLinkedContact();
    window.addEventListener("hashchange", openLinkedContact);
    return () => window.removeEventListener("hashchange", openLinkedContact);
  }, []);

  return <>
    <footer className="subscribe-footer" id="contact">
      <div className="container subscribe-footer-row">
        <div className="subscribe-footer-brand">
          <div className="subscribe-footer-brand-top">
            <img className="subscribe-footer-logo" src="/images/subscribe-footer-logo.avif" alt="" />
            <strong className="subscribe-footer-wordmark">Deck Family Farm</strong>
          </div>
          <div className="small">
            Full Farm is Deck Family Farm's membership program, featuring pasture-raised food from
            our farm and trusted local partners, with convenient neighborhood pickup sites and home
            delivery.
            {!farmStaging && <> (<a className="subscribe-footer-staff-login" href={local ? "/admin" : "https://admin.deckfamilyfarm.com/"}>staff login</a>)</>}
          </div>
        </div>
        <div className="subscribe-footer-contact">
          <div>25362 High Pass Road</div>
          <div>Junction City, OR 97448</div>
          <button type="button" className="button" aria-haspopup="dialog" onClick={openContact}>Contact Us</button>
        </div>
        {!farmStaging && <div className="subscribe-footer-links">
          <SubscribeEmailSignupLink />
          {liabilityLinks.map(([slug, label]) => (
            <a key={slug} className="subscribe-review-link" href={`${releaseBase}/liability/${slug}`}>
              <span className="subscribe-review-link-star" aria-hidden="true">!</span>
              <span>{label}</span>
            </a>
          ))}
          <a className="subscribe-review-link" href="https://app.goodreviews.io/mode?type=link&grid=GRI_ZN9UOZ3YIM5"
            target="_blank" rel="noreferrer">
            <span className="subscribe-review-link-star" aria-hidden="true">*</span>
            <span>Leave us a Review!</span>
          </a>
        </div>}
      </div>
    </footer>
    <dialog className="farm-contact-dialog" ref={dialog} aria-labelledby={titleId}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) {
          dialog.current.close();
        }
      }}>
      <header className="farm-contact-dialog-header">
        <h2 id={titleId}>Contact Us</h2>
        <button type="button" className="farm-contact-close" aria-label="Close contact popup" onClick={() => dialog.current.close()}>×</button>
      </header>
      {farmStaging ? <p>Contact submissions are disabled in staging.</p> : <>
        <dl className="farm-contact-options">
          <div>
            <dt>General, Farm Education &amp; Farm Dogs</dt>
            <dd><a href="mailto:info@deckfamilyfarm.com">info@deckfamilyfarm.com</a></dd>
          </div>
          <div>
            <dt>Full Farm orders, membership &amp; delivery</dt>
            <dd><a href="mailto:fullfarmcsa@deckfamilyfarm.com">fullfarmcsa@deckfamilyfarm.com</a></dd>
          </div>
          <div>
            <dt>Phone</dt>
            <dd><a href="tel:15413210925">541-321-0925</a></dd>
          </div>
        </dl>
        {!reviewOnly && <FarmContactForm titleId={titleId} />}
      </>}
    </dialog>
  </>;
}
