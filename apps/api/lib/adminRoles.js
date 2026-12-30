export const ADMIN_ROLE_DEFINITIONS = [
  {
    key: 'event_editor',
    label: 'Events Editor',
    description: 'Create, edit, publish and unpublish public farm events.'
  },
  {
    key: 'blog_newsletter_editor',
    label: 'Blog/Newsletter Editor',
    description: 'Write and publish blog posts and manage the public newsletter archive.'
  },
  {
    key: 'merchandise_admin',
    label: 'Merchandise Admin',
    description: 'Review supplier merchandise, approve local retail prices, and manage merchandise payments, fulfillment and refunds.'
  },
  {
    key: "storefront_admin",
    label: "Storefront Admin",
    description: "Manage store visibility, turkey preorders, independent storefront stock, pickup lists, and refunds."
  },
  {
    key: "admin",
    label: "Admin",
    description: "Full access to all CSA Store administration."
  },
  {
    key: "user_admin",
    label: "User Admin",
    description: "Add backend users and assign roles."
  },
  {
    key: "inventory_admin",
    label: "Inventory Admin",
    description: "Manage product details, images, inventory, visibility, stock, and sales in Products. Publish stock, tracking, and visibility to Local Line from Inventory."
  },
  {
    key: "pricing_admin",
    label: "Pricing Admin",
    description: "Manage Products pricing, formulas, cached Local Line entries, and scheduled releases. Manual pushes require Local Line Push."
  },
  {
    key: "pricing_editor",
    label: "Pricing Editor",
    description: "Edit and save enterprise pricing proposals without publishing."
  },
  {
    key: "pricing_publisher",
    label: "Pricing Publisher",
    description: "Review and approve enterprise pricing proposals; destination Push grants are still required to publish."
  },
  {
    key: "local_pricelist_admin",
    label: "Local Product Pricing",
    description: "Manage local product details, package prices, and formula inputs in Products."
  },
  {
    key: "localline_pull",
    label: "Local Line Pull",
    description: "Review and pull approved changes from Local Line."
  },
  {
    key: "localline_push",
    label: "Local Line Push",
    description: "Push approved local changes to Local Line."
  },
  {
    key: "square_pull",
    label: "Square Pull",
    description: "Refresh Square catalog data and review Square product matches."
  },
  {
    key: "square_push",
    label: "Square Push",
    description: "Push approved local price changes to Square."
  },
  {
    key: "dropsite_admin",
    label: "Drop Site Admin",
    description: "Add and update drop sites."
  },
  {
    key: "membership_admin",
    label: "Membership Admin",
    description: "Configure membership plans and levels."
  },
  {
    key: "member_admin",
    label: "Member Admin",
    description: "Manage storefront members and member records."
  },
  {
    key: "liability_admin",
    label: "Liability Releases",
    description: "Manage liability release templates, signed releases, and legacy imports."
  },
  {
    key: "marketing_admin",
    label: "Marketing Admin",
    description: "Full access to campaign tracking, attribution, and marketing reporting."
  },
  {
    key: "campaign_manager",
    label: "Campaign Manager",
    description: "Create campaigns, tracked links, and managed channel guidance."
  },
  {
    key: "content_editor",
    label: "Content Editor",
    description: "Edit public site copy for the home, subscribe, and drop-site pages."
  },
  {
    key: "ad_spend_approver",
    label: "Ad Spend Approver",
    description: "Review and update marketing spend records."
  },
  {
    key: "analytics_viewer",
    label: "Analytics Viewer",
    description: "View campaign attribution and marketing analytics."
  }
];

export const ADMIN_ROLE_KEYS = ADMIN_ROLE_DEFINITIONS.map((role) => role.key);
export const PRODUCT_DELETE_ROLES = ["inventory_admin", "pricing_admin", "membership_admin", "local_pricelist_admin"];

export function normalizeAdminRoleKey(value) {
  return String(value || "").trim().toLowerCase();
}

export function normalizeAdminRoleKeys(values = []) {
  const allowed = new Set(ADMIN_ROLE_KEYS);
  const seen = new Set();
  const normalized = [];

  for (const value of Array.isArray(values) ? values : []) {
    const key = normalizeAdminRoleKey(value);
    if (!allowed.has(key) || seen.has(key)) continue;
    seen.add(key);
    normalized.push(key);
  }

  return normalized;
}

export function hasAdminPermission(roleKeys = [], required = []) {
  const assigned = new Set(roleKeys.map(normalizeAdminRoleKey));
  if (assigned.has("admin")) return true;
  const requiredList = Array.isArray(required) ? required : [required];
  return requiredList.some((role) => assigned.has(normalizeAdminRoleKey(role)));
}

// This grant applies only to the dedicated stock/tracking/visibility save.
// Other Local Line publications still require localline_push.
export function canPublishInventory(roleKeys = []) {
  return hasAdminPermission(roleKeys, "inventory_admin") || (
    hasAdminPermission(roleKeys, ["pricing_admin", "local_pricelist_admin"]) &&
    hasAdminPermission(roleKeys, "localline_push")
  );
}
