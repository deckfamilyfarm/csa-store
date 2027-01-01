import React from "react";
import { certificates, poultryCopy, poultryTitle } from "../data/farmAboutContent.js";
import { farmSiteMediaUrl } from "./farmSiteMedia.js";
import { isCurrentFarmFeedLabel, updateArchivedFullFarmCopy } from "../farmBuying.js";
import { farmStaging } from "../farmStagingMode.js";
import { getFarmHomeUrl, getFarmPageUrl, getNewsletterMenuUrl } from "./subscribeNavigation.js";
import "./farmEditorialPage.css";

function Photo({ photo, eager = false }) {
  if (!photo?.src && !photo?.mediaKey) return null;
  return <img src={photo.src || farmSiteMediaUrl(photo.mediaKey)} alt={photo.alt} loading={eager ? "eager" : "lazy"} />;
}

function ArchiveCopy({ blocks }) {
  // The import script sanitizes each retained block before it is written to the local preview.
  const html = updateArchivedFullFarmCopy(blocks.join(""));
  return <div className="farm-editorial-copy" dangerouslySetInnerHTML={{ __html: farmStaging ? html.replace(/ href="mailto:[^"]*"/gi, "") : html }} />;
}

function EditorialHero({ title, photo, children }) {
  return <div className="farm-editorial-lead">
    <div className="container farm-editorial-lead-grid">
      <div className="farm-editorial-lead-copy">
        <h1>{title}</h1>
        {children}
      </div>
      <Photo photo={photo} eager />
    </div>
  </div>;
}

const farmilySectionIds = ["our-story", "farm-crew", "farm-education", "our-community"];

function AboutPage({ hero, intro, animals, animalLabels, health }) {
  const currentAnimalLabels = animalLabels.filter(isCurrentFarmFeedLabel);
  return <>
    <EditorialHero title="About the Farm" photo={hero}>
      <ArchiveCopy blocks={intro.slice(0, 1)} />
      <nav className="farm-editorial-jumps" aria-label="On this page">
        <a href="#farm-animals">Animals</a>
        <a href="#farm-certifications">Certifications</a>
        <a href="#animal-health">Animal health</a>
      </nav>
    </EditorialHero>
    <div className="container farm-editorial-sections">
      <section className="farm-editorial-reading">
        <h2>How we farm</h2>
        <ArchiveCopy blocks={intro.slice(1)} />
      </section>
      <section id="farm-animals">
        <h2>Animals of the Farm</h2>
        <div className="farm-animal-grid">
          {animals.map(({ title, photo, blocks }) => <article className="farm-animal-card" key={title}>
            <Photo photo={photo} />
            <div><h3>{title}</h3><ArchiveCopy blocks={title === poultryTitle ? poultryCopy : blocks} /></div>
          </article>)}
        </div>
      {currentAnimalLabels.length > 0 && <details className="farm-animal-labels">
          <summary>Animal care and feed labels</summary>
        <ul>{currentAnimalLabels.map(photo => <li key={photo.alt}>{photo.src ? <Photo photo={photo} /> : photo.alt}</li>)}</ul>
        </details>}
      </section>
      <section id="farm-certifications">
        <h2>Certifications</h2>
        <ul className="farm-certification-list">
          {certificates.map(({ title, logo, description }) => <li key={title}>
            <div className="farm-certification-mark"><img src={logo} alt="" loading="lazy" /></div>
            <div>
              <h3>{title}</h3>
              <p>{description}</p>
            </div>
          </li>)}
        </ul>
      </section>
      <section className="farm-editorial-reading" id="animal-health">
        <h2>Animal Health Practices</h2>
        <ArchiveCopy blocks={health.slice(0, 1)} />
        <details><summary>Read our animal health practices</summary><ArchiveCopy blocks={health.slice(1)} /></details>
      </section>
    </div>
  </>;
}

function LandSearchPage({ title, hero, intro, need, practices }) {
  const contact = getFarmHomeUrl() + "?inquiry=general#contact";
  return <>
    <EditorialHero title={title} photo={hero}>
      <ArchiveCopy blocks={intro} />
      <a className="button" href={contact}>Contact us about land</a>
    </EditorialHero>
    <div className="container farm-editorial-sections">
      <div className="farm-land-grid">
        <section>
          <h2>Why we’re looking for land</h2>
          <ArchiveCopy blocks={need} />
        </section>
        <section>
          <h2>How we care for the land</h2>
          <ArchiveCopy blocks={practices} />
        </section>
      </div>
    </div>
  </>;
}

function FarmilyPage({ hero, sections }) {
  return <>
    <EditorialHero title="Our Farmily" photo={{ ...hero, alt: "Sunrise and morning mist over the farm pasture" }}>
      <nav className="farm-editorial-jumps" aria-label="On this page">
        {sections.map((section, index) =>
          <a key={section.title} href={"#" + farmilySectionIds[index]}>{section.title}</a>
        )}
      </nav>
    </EditorialHero>
    <div className="container farm-editorial-sections">
      {sections.map((section, index) => <section className="farm-editorial-feature" id={farmilySectionIds[index]} key={section.title}>
        <div>
          <h2>{section.title}</h2>
          <ArchiveCopy blocks={section.blocks} />
          {farmilySectionIds[index] === "farm-education" && <a href={getFarmPageUrl("/intern-program")}>Explore the education program →</a>}
        </div>
        {section.photos.map(photo => <Photo
          photo={index === 0 ? { ...photo, alt: "John and Christine Deck at the farm" } : photo}
          key={photo.src || photo.mediaKey}
        />)}
      </section>)}
    </div>
  </>;
}

function EducationPage({ hero, intro, title, photos, sections, application, steps }) {
  const profileUrl = new URL("blog?topic=people", getNewsletterMenuUrl());
  return <>
    <EditorialHero title={title} photo={{ ...hero, alt: "A farm worker standing beside cattle on pasture" }}>
      <p>{intro}</p>
      <div className="farm-editorial-jumps">
        <a href="#education-program">Program details</a>
        <a href="#education-application">How to apply</a>
        <a href={getFarmHomeUrl() + "?inquiry=education#contact"}>Ask about Farm Education</a>
      </div>
    </EditorialHero>

    <div className="container farm-editorial-sections">
      <section id="education-program" className="farm-editorial-education">
        <div className="farm-editorial-education-main">
          <h2>Farm Education Program</h2>
          <ArchiveCopy blocks={sections[0].blocks} />
          <a href={profileUrl.href}>Read stories from farm students →</a>
          <div className="farm-editorial-gallery farm-editorial-education-gallery">
            {photos.map((photo, index) => <Photo key={(photo.src || photo.mediaKey) + index} photo={photo} />)}
          </div>
        </div>
        <div className="farm-editorial-accordions">
          {sections.slice(1).map(section => <details key={section.title}>
            <summary>{section.title.replace(/:$/, "")}</summary>
            {section.title === "2025-2026 Positions" && <p><strong>Archived listing.</strong> Ask the farm about current openings.</p>}
            <ArchiveCopy blocks={section.blocks} />
          </details>)}
        </div>
      </section>

      <section id="education-application" className="farm-editorial-application">
        <div>
          <h2>{application.title}</h2>
          <ArchiveCopy blocks={application.blocks} />
        </div>
        <ol className="farm-editorial-steps">
          {steps.map(step => <li key={step.title}><ArchiveCopy blocks={step.blocks} /></li>)}
        </ol>
      </section>
    </div>
  </>;
}

function DogsPage({ title, hero, intro, breeds, gallery }) {
  return <>
    <EditorialHero title={title} photo={hero}>
      <ArchiveCopy blocks={intro} />
      <a className="button" href="#farm-dog-inquiries">Ask about future litters</a>
    </EditorialHero>

    <div className="container farm-editorial-sections">
      <div className="farm-editorial-breeds">
        {breeds.map(breed => <section key={breed.title}>
          <h2>{breed.title}</h2>
          <ArchiveCopy blocks={breed.blocks} />
        </section>)}
      </div>

      <section aria-labelledby="farm-dog-gallery-title">
        <h2 id="farm-dog-gallery-title">Meet the dogs</h2>
        <div className="farm-editorial-gallery farm-editorial-dog-gallery">
          {gallery.map((photo, index) => <figure key={(photo.src || photo.mediaKey) + index}>
            <Photo photo={photo} />
            <figcaption>{photo.caption}</figcaption>
          </figure>)}
        </div>
      </section>

      <section id="farm-dog-inquiries" className="farm-editorial-inquiries">
        <div>
          <h2>Interested in a future litter?</h2>
          <p>Contact the farm to learn more or ask about future litters.</p>
        </div>
        <a className="button alt" href={getFarmHomeUrl() + "?inquiry=dogs#contact"}>Contact the farm</a>
      </section>
    </div>
  </>;
}

export default function FarmEditorialPage({ page }) {
  const { kind, ...layout } = page.layout;
  if (kind === "about") return <AboutPage {...layout} />;
  if (kind === "land-search") return <LandSearchPage title={page.title} {...layout} />;
  if (kind === "farmily") return <FarmilyPage {...layout} />;
  if (kind === "education") return <EducationPage title={page.title} {...layout} />;
  return <DogsPage title={page.title} {...layout} />;
}
