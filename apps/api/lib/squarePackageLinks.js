// A shared Square variation has one canonical package link. The covered CSA
// packages are stored on that link so other products cannot claim the variation.
export function sharedSquarePackageIds(value) {
  return (typeof value === 'string' ? JSON.parse(value) : value) || [];
}

export function squareLinkCoversPackage(link, pkg) {
  return `(${link}.package_id = ${pkg}.id OR JSON_CONTAINS(${link}.shared_package_ids, CAST(${pkg}.id AS CHAR)))`;
}

export function packageSquareSkus(packages) {
  return new Set(packages.map(pkg => String(pkg.packageCode || '').trim().toLowerCase()).filter(Boolean));
}

export function sharedSquarePriceIssue(packageIds, packages, expectedUnit, approvedRates) {
  if (!packageIds.length) return '';
  const covered = packages.filter(pkg => packageIds.includes(Number(pkg.id)));
  if (covered.length !== packageIds.length || expectedUnit !== 'lb' || packageSquareSkus(covered).size > 1) {
    return 'The shared Square variation requires pound pricing and allows one SKU across its linked packages. Review the package links.';
  }
  if (approvedRates && (approvedRates.some(amount => !Number.isSafeInteger(amount) || amount < 0) ||
    new Set(approvedRates).size !== 1)) {
    return 'The shared Square variation requires one approved price per pound for every linked package. Review the package links.';
  }
  return '';
}
