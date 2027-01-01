import React, { useEffect, useRef } from "react";
import { getSubscribeHostUrl, PUBLIC_NEWSLETTER_URL } from "./subscribeNavigation.js";
import { embedUrl, hostedUrl } from "../newsletterSignup.js";

const SIGNUP_SECTION_ID = "email-updates";
const signupEnabled = Boolean(embedUrl && hostedUrl);

export function SubscribeEmailSignupLink({ readOnly = false }) {
  if (!signupEnabled && !readOnly) return null;
  const href = readOnly ? PUBLIC_NEWSLETTER_URL : `${getSubscribeHostUrl()}#${SIGNUP_SECTION_ID}`;

  return (
    <a className="button" href={href}>
      Receive our newsletter!
    </a>
  );
}

export function SubscribeEmailSignup() {
  const sectionRef = useRef(null);

  useEffect(() => {
    if (!signupEnabled) return;

    function showSignupSection() {
      if (window.location.hash !== `#${SIGNUP_SECTION_ID}`) return;

      const section = sectionRef.current;
      section?.focus({ preventScroll: true });
      section?.scrollIntoView({ block: "start" });
    }

    showSignupSection();
    window.addEventListener("hashchange", showSignupSection);
    return () => window.removeEventListener("hashchange", showSignupSection);
  }, []);

  if (!signupEnabled) return null;

  return (
    <section
      className="section subscribe-email-signup"
      id={SIGNUP_SECTION_ID}
      aria-labelledby="email-updates-title"
      tabIndex={-1}
      ref={sectionRef}
    >
      <div className="container">
        <h2 className="h2" id="email-updates-title">Receive our newsletter!</h2>
        <p>Get farm news, Full Farm updates, and seasonal announcements by email.</p>
        <a href={hostedUrl} target="_blank" rel="noreferrer">
          Open signup form in a new tab
        </a>
        <iframe src={embedUrl} title="Newsletter signup form" loading="lazy" />
      </div>
    </section>
  );
}
