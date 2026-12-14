function hasText(element) {
  return Boolean(element.textContent.replace(/[\u00ad\u200b\u2060\ufeff]/g, '').trim());
}

function hasContent(element) {
  return hasText(element) || Boolean(element.querySelector('img, hr'));
}

function isDataTable(table) {
  return table.caption || table.tHead || [...table.rows].some(row => [...row.cells].some(cell =>
    cell.tagName === 'TH' && (cell.hasAttribute('scope') || !cell.querySelector('table'))
  ));
}

function removeDuplicateHeading(fragment, title, date) {
  const heading = [...fragment.querySelectorAll('h1, h2, h3, p')].find(hasText);
  if (!heading) return;

  const normalize = value => value?.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const [month, day, year] = date.replace(',', '').split(' ');
  const pageTitles = [title];
  if (month && day && year) {
    pageTitles.push(`${month} ${day} ${year} Newsletter`, `${month.slice(0, 3)} ${day} ${year} Newsletter`);
  }
  if (!pageTitles.some(value => normalize(value) === normalize(heading.textContent))) return;

  const firstImage = fragment.querySelector('img');
  if (firstImage && (firstImage.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING)) {
    firstImage.classList.add('newsletter-email-masthead');
  }
  heading.remove();
}

function displayEmailRow(cells, document) {
  if (cells.length === 1) return [...cells[0].childNodes];

  const row = document.createElement('div');
  row.className = 'newsletter-email-row';
  const mediaOnly = cells.map(cell => !hasText(cell) && Boolean(cell.querySelector('img')));
  if (mediaOnly.every(Boolean)) row.classList.add('newsletter-email-gallery');
  else if (cells.length === 2 && mediaOnly.includes(true)) {
    row.classList.add('newsletter-email-feature');
    if (mediaOnly[1]) row.classList.add('newsletter-email-feature-last');
  }
  for (const cell of cells) {
    const column = document.createElement('div');
    column.className = 'newsletter-email-column';
    column.append(...cell.childNodes);
    row.append(column);
  }
  return [row];
}

export function formatNewsletterIssue(fragment, { title, date }) {
  removeDuplicateHeading(fragment, title, date);
  const document = fragment.ownerDocument;

  // Brevo uses TH elements as column wrappers for nested tables. Identify
  // data headers before unwrapping the inner tables, then work outward.
  const layoutTables = [...fragment.querySelectorAll('table')].filter(table => !isDataTable(table));
  for (const table of layoutTables.reverse()) {
    const content = [...table.rows].flatMap(row => {
      const cells = [...row.cells].filter(hasContent);
      return cells.length ? displayEmailRow(cells, document) : [];
    });
    table.replaceWith(...content);
  }

  for (const element of fragment.querySelectorAll('[style]')) {
    element.style.removeProperty('color');
    element.style.removeProperty('background-color');
    if (!element.style.cssText) element.removeAttribute('style');
  }
  for (const element of [...fragment.querySelectorAll('p, div, span')].reverse()) {
    if (!hasContent(element)) element.remove();
  }
}
