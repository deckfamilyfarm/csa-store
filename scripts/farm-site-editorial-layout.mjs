const editorialPaths = new Set(['/the-farm', '/land-search', '/the-farmily', '/intern-program', '/dogs']);
const blockSelector = 'h2,h3,h4,h5,h6,p,ul,ol,img';
const educationHeadings = new Set([
  'We have a very strong work ethic', 'Internships', '2025-2026 Positions',
  'Experience or Requirements', 'Accommodations and meals', "What you'll master",
  'Farm Enterprises are as follows:'
]);

function blocksFrom($) {
  return $(blockSelector).toArray().flatMap(node => {
    const el = $(node);
    if (el.parents(blockSelector).length) return [];
    if (node.tagName === 'img') return [{ type: 'photo', src: el.attr('src'), alt: el.attr('alt') || '' }];
    const text = el.text().replace(/\u200b/g, '').replace(/\s+/g, ' ').trim();
    if (!text) return [];
    return [{ type: /^h/.test(node.tagName) ? 'heading' : 'copy', text, html: $.html(el) }];
  });
}

function sectionsFrom(blocks, openingTitle, isHeading) {
  const opening = { title: openingTitle, blocks: [], photos: [] };
  const sections = [opening];
  for (const block of blocks) {
    const section = sections.at(-1);
    if (block.type === 'photo') section.photos.push(block);
    else if (isHeading(block)) sections.push({ title: block.text, blocks: [], photos: [] });
    else section.blocks.push(block.html);
  }
  return sections;
}

function aboutLayout(blocks) {
  const animalsStart = blocks.findIndex(block => block.text === 'Animals of the Farm');
  const certificatesStart = blocks.findIndex(block => block.text === 'Certifications');
  const healthStart = blocks.findIndex(block => block.text === 'Animal Health Practices');
  if (animalsStart < 0 || certificatesStart <= animalsStart || healthStart <= certificatesStart) return null;

  const photos = blocks.slice(0, certificatesStart).filter(block => block.type === 'photo');
  const copy = blocks.slice(animalsStart, certificatesStart).filter(block => block.type === 'copy');
  const animals = [
    ['Grass-fed Cattle', 'Deck Family Farm\'s heritage Galloway', 1, 'Cattle grazing on pasture'],
    ['Heritage Red-Wattle Pigs', 'Deck Family Farm pigs', 2, 'Heritage pigs in tall grass'],
    ['Pastured Chickens & Turkeys', 'Deck Family Farm pasture-raised roasters', 3, 'Pastured chickens at the farm'],
    ['Organic Pasture-Raised Laying Hens', 'Deck Family Farm Certified Organic', 4, 'Laying hens outside on pasture'],
    ['Spring Lamb', 'Deck Family Farm sheep', 5, 'Flock grazing on pasture']
  ].map(([title, opening, index, alt]) => ({
    title,
    blocks: copy.filter(block => block.text.startsWith(opening)).map(block => block.html),
    photo: photos[index] && { ...photos[index], alt }
  }));
  const certificates = blocks.slice(certificatesStart + 1, healthStart);
  return {
    kind: 'about',
    hero: photos[0] && { ...photos[0], alt: 'Young pigs gathered in the grass at Deck Family Farm' },
    intro: blocks.slice(0, animalsStart).filter(block => block.type === 'copy').map(block => block.html),
    animals,
    animalLabels: [...new Map(photos.slice(6).filter(photo => photo.alt).map(photo => [photo.src, photo])).values()],
    certificates: certificates.filter(block => block.type === 'photo').map((photo, index) => ({
      photo, blocks: certificates.filter(block => block.type === 'copy').slice(index, index + 1).map(block => block.html)
    })),
    health: blocks.slice(healthStart + 1).filter(block => block.type !== 'photo').map(block => block.html)
  };
}

export function farmEditorialLayout(load, path, html) {
  if (!editorialPaths.has(path)) return null;
  const blocks = blocksFrom(load(html));
  if (path === '/the-farm') return aboutLayout(blocks);
  if (path === '/land-search') {
    const hero = blocks.find(block => block.type === 'photo');
    const [intro, need, ...practices] = blocks.filter(block => block.type === 'copy' && block.text !== 'If you ... CTA');
    if (!hero || !intro || !need) return null;
    return { kind: 'land-search', hero, intro: [intro.html], need: [need.html], practices: practices.map(block => block.html) };
  }
  if (path === '/the-farmily') {
    const hero = blocks.shift();
    return { kind: 'farmily', hero, sections: sectionsFrom(blocks, 'Our Story', block => block.type === 'heading') };
  }
  if (path === '/intern-program') {
    const hero = blocks.shift();
    const profiles = blocks.shift();
    const intro = blocks.shift();
    const stepsStart = blocks.findIndex(block => block.type === 'heading' && block.text.startsWith('8 Steps'));
    if (stepsStart < 0 || hero?.type !== 'photo' || intro?.type !== 'heading' || !profiles?.text) return null;
    const program = blocks.slice(0, stepsStart);
    const photos = program.filter(block => block.type === 'photo');
    const details = program.filter(block => block.type !== 'photo').map(block =>
      block.type === 'heading' ? { ...block, html: block.html.replace(/^<h3[^>]*>/, '<p>').replace(/<\/h3>$/, '</p>') } : block
    );
    const sections = sectionsFrom(details, 'Program overview', block => educationHeadings.has(block.text));
    const [application, ...steps] = sectionsFrom(blocks.slice(stepsStart + 1), blocks[stepsStart].text,
      block => block.type === 'heading' && /^Step [1-8]$/.test(block.text));
    return { kind: 'education', hero, profiles: profiles.text, intro: intro.text, photos, sections, application, steps };
  }

  const hero = blocks.shift();
  const firstBreed = blocks.findIndex(block => block.type === 'heading' && block.text === 'Livestock Guardians');
  const firstPhoto = blocks.findIndex(block => block.type === 'photo');
  if (hero?.type !== 'photo' || firstBreed < 0 || firstPhoto < firstBreed) return null;
  const intro = blocks.slice(0, firstBreed).filter(block => /^(We have beautiful dogs|July 2026:)/.test(block.text));
  const breeds = sectionsFrom(blocks.slice(firstBreed, firstPhoto), '', block => block.type === 'heading').slice(1);
  const gallery = [];
  for (let index = firstPhoto; blocks[index]?.type === 'photo'; index += 2) {
    gallery.push({ ...blocks[index], caption: blocks[index + 1]?.text || '' });
  }
  return { kind: 'dogs', hero, intro: intro.map(block => block.html), breeds, gallery };
}
