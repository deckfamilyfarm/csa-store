import React, { useId, useRef, useState } from "react";
import { buildSubscribeNavLinks, getFarmHomeUrl } from "./subscribeNavigation.js";
import { trackFarmJourneyClick } from "../analytics.js";
import "./deckPageHeader.css";

export function DeckPageHeader({
  happeningsCurrent,
  authLabel = "",
  onAuthAction = null
}) {
  const navLinks = buildSubscribeNavLinks({ happeningsCurrent });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState(null);
  const navId = useId();
  const menuButton = useRef(null);

  function closeMenu() {
    setOpenGroup(null);
    setMobileMenuOpen(false);
  }

  return (
    <header className="subscribe-header">
      <div className="container subscribe-header-row">
        <a className="subscribe-wordmark" href={getFarmHomeUrl()}>
          <img
            className="subscribe-wordmark-logo"
            src="/images/subscribe-logo.avif"
            alt="Deck Family Farm logo"
          />
        </a>
        {authLabel && onAuthAction ? (
          <div className="subscribe-header-utility">
            <button className="subscribe-auth-link" type="button" onClick={onAuthAction}>
              {authLabel}
            </button>
          </div>
        ) : null}
        <button
          ref={menuButton}
          className={`subscribe-mobile-menu-button${mobileMenuOpen ? " open" : ""}`}
          type="button"
          aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileMenuOpen}
          aria-controls={navId}
          onClick={() => mobileMenuOpen ? closeMenu() : setMobileMenuOpen(true)}
        >
          <span />
          <span />
          <span />
        </button>
        <nav
          id={navId}
          aria-label="Site menu"
          className={`subscribe-nav${mobileMenuOpen ? " mobile-open" : ""}`}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setOpenGroup(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && mobileMenuOpen) {
              closeMenu();
              menuButton.current?.focus();
            }
          }}
        >
          {navLinks.map((link, index) =>
            Array.isArray(link.children) && link.children.length > 0 ? (
              <div
                key={link.label}
                className={`subscribe-nav-group${link.children.some(child => child.current) ? " is-current" : ""}`}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && openGroup === link.label) {
                    event.stopPropagation();
                    setOpenGroup(null);
                    event.currentTarget.querySelector("button").focus();
                  }
                }}
              >
                <button
                  type="button"
                  className="subscribe-nav-group-title"
                  aria-expanded={openGroup === link.label}
                  aria-controls={`${navId}-${index}`}
                  onClick={() => setOpenGroup(openGroup === link.label ? null : link.label)}
                >
                  {link.label}
                </button>
                <div id={`${navId}-${index}`} className="subscribe-nav-group-links" hidden={openGroup !== link.label}>
                  {link.children.map((child) => (
                    <a
                      key={`${link.label}-${child.label}-${child.href}`}
                      href={child.href}
                      aria-current={child.current ? "location" : undefined}
                      onClick={() => {
                        if (child.analyticsEvent) trackFarmJourneyClick(child.analyticsEvent);
                        closeMenu();
                      }}
                    >
                      {child.label}
                    </a>
                  ))}
                </div>
              </div>
            ) : (
              <a
                key={`${link.label}-${link.href}`}
                className="subscribe-nav-single"
                href={link.href}
                aria-current={link.current ? "page" : undefined}
                onClick={closeMenu}
              >
                {link.label}
              </a>
            )
          )}
        </nav>
      </div>
    </header>
  );
}
