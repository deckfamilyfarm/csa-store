import React, { useEffect, useId, useRef } from "react";
import { farmStaging } from "../farmStagingMode.js";
import { isLocalStorefrontHost } from "../storefrontRouting.js";
import { FarmContactForm } from "./FarmContactForm.jsx";
import { SubscribeEmailSignupLink } from "./SubscribeEmailSignup.jsx";

const liabilityLinks = [
  ["visitor", "Visitor"],
  ["horse", "Horse"],
  ["firearm", "Firearms"]
];
const reviewOnly = import.meta.env.VITE_FARM_STAFF_VIEW_ONLY === "true";
const googleReviewUrl = "https://www.google.com/search?q=Deck+Family+Farm,+Junction+City,+OR&ludocid=11061372910041332015#lrd=0x54c1007cd9f7eb3f:0x9981e40e5724792f,3";

function GoogleIcon() {
  return <svg className="subscribe-footer-google" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.91 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.16 7.09-10.28 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59a14.4 14.4 0 0 1 0-9.18l-7.98-6.19a24 24 0 0 0 0 21.56l7.98-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.94-2.13 15.92-5.8l-7.73-6c-2.15 1.45-4.92 2.3-8.19 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>;
}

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
      <div className="container">
        <div className="subscribe-footer-brands">
          <div className="subscribe-footer-brand">
            <img className="subscribe-footer-logo" src="/images/subscribe-footer-logo.avif" alt="" width="56" height="56" />
            <strong className="subscribe-footer-wordmark">Deck Family Farm</strong>
            <p>We raise animals on pasture in Junction City, Oregon.</p>
          </div>
          <div className="subscribe-footer-brand">
            <img className="subscribe-footer-logo" src="/images/full-farm-csa-logo.png" alt="" width="56" height="56" />
            <strong className="subscribe-footer-wordmark">Full Farm</strong>
            <p>Our year-round membership for farm food and local groceries.</p>
          </div>
        </div>
        {!farmStaging && <div className="subscribe-footer-links">
          <SubscribeEmailSignupLink readOnly={reviewOnly} />
          <a className="subscribe-review-link" href={googleReviewUrl} target="_blank" rel="noreferrer">
            <GoogleIcon />
            <span>Leave us a review</span>
          </a>
        </div>}
      </div>
      <div className="subscribe-footer-utility">
        <div className="container subscribe-footer-utility-row">
          <div className="subscribe-footer-contact">
            <address>25362 High Pass Road<span className="subscribe-footer-address-divider">, </span><span>Junction City, OR 97448</span></address>
            <button type="button" aria-haspopup="dialog" onClick={openContact}>Contact Us</button>
          </div>
          {!farmStaging && <div className="subscribe-footer-resources">
            <nav className="subscribe-footer-releases" aria-label="Liability releases">
              <span>Liability releases</span>
              <ul>
                {liabilityLinks.map(([slug, label]) => <li key={slug}>
                  <a href={`${releaseBase}/liability/${slug}`} aria-label={`${label} liability release`}>{label}</a>
                </li>)}
              </ul>
            </nav>
            <a className="subscribe-footer-staff-login" href={local ? "/admin" : "https://admin.deckfamilyfarm.com/"}>Staff login</a>
          </div>}
        </div>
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
