import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  accountPanel,
  brand,
  csaPlanTiles,
  delivery,
  dropSite,
  herdshare,
  hero,
  plans,
  productDetail,
  seasonalHighlights,
} from "../data";
import {
  deleteReview,
  fetchCatalog,
  fetchDropSites,
  fetchMe,
  fetchMyReviews,
  fetchSiteContent,
  fetchStoreVisibility,
  requestPasswordReset,
  resetPasswordWithToken,
  submitReview,
  updateReview,
  userLogin
} from "../api.js";
import { trackGoogleAnalyticsPageView } from "../analytics.js";
import { connectedPreviewUrl, previewExperience } from "../storefrontRouting.js";
import { buildSiteContentLookup } from "../siteContent.js";
import { categoryLabel } from "../categoryLabel.js";
import { AccountPanelSection } from "./AccountPanelSection.jsx";
import { CsaPlansSection } from "./CsaPlansSection.jsx";
import { DeliverySection } from "./DeliverySection.jsx";
import { SubscribeFooter } from "./SubscribeFooter.jsx";
import { HerdshareBanner } from "./HerdshareBanner.jsx";
import { HeroSection } from "./HeroSection.jsx";
import { PlanChooser } from "./PlanChooser.jsx";
import { ProductDetailSection } from "./ProductDetailSection.jsx";
import { ProductGrid } from "./ProductGrid.jsx";
import { RecipesSection } from "./RecipesSection.jsx";
import { SeasonalHighlights } from "./SeasonalHighlights.jsx";

const AdminPanel = lazy(() =>
  import("./AdminPanel.jsx").then((module) => ({ default: module.AdminPanel }))
);
const DropsitesPage = lazy(() =>
  import("./DropsitesPage.jsx").then((module) => ({ default: module.DropsitesPage }))
);
const HomeLandingPage = lazy(() =>
  import("./HomeLandingPage.jsx").then((module) => ({ default: module.HomeLandingPage }))
);
const LiabilityReleasePage = lazy(() =>
  import("./LiabilityReleasePage.jsx").then((module) => ({ default: module.LiabilityReleasePage }))
);
const MemberPortalSection = lazy(() =>
  import("./MemberPortalSection.jsx").then((module) => ({ default: module.MemberPortalSection }))
);
const SubscribePage = lazy(() =>
  import("./SubscribePage.jsx").then((module) => ({ default: module.SubscribePage }))
);

function hasBackendAccess(user) {
  return (
    user?.role === "administrator" ||
    user?.role === "admin" ||
    Boolean(user?.adminRoles?.length)
  );
}

function LoadingPanel({
  eyebrow = "Full Farm",
  title = "Loading...",
  detail = "Opening this section."
}) {
  return (
    <section className="section tight">
      <div className="container card pad">
        <div className="eyebrow">{eyebrow}</div>
        <h2 className="h2">{title}</h2>
        {detail ? <div className="small">{detail}</div> : null}
      </div>
    </section>
  );
}

function getExperienceMode() {
  if (typeof window === "undefined") return "store";
  const url = new URL(window.location.href);
  const queryMode = String(url.searchParams.get("experience") || "").trim().toLowerCase();
  if (queryMode === "store") return "store";
  if (queryMode === "subscribe") return "subscribe";
  if (queryMode === "dropsites") return "dropsites";
  const host = String(window.location.host || "").trim().toLowerCase();
  const preview = previewExperience(url.hostname);
  if (host.startsWith("subscribe.") || preview === "subscribe") return "subscribe";
  if (host.startsWith("dropsites.") || preview === "dropsites") return "dropsites";
  const path = String(window.location.pathname || "").trim().toLowerCase();
  if (path === "/subscribe" || path.startsWith("/subscribe/")) return "subscribe";
  if (path === "/dropsites" || path.startsWith("/dropsites/")) return "dropsites";
  const rawHash = window.location.hash.replace(/^#\/?/, "").trim().toLowerCase();
  if (rawHash === "subscribe") return "subscribe";
  if (rawHash === "dropsites") return "dropsites";
  return "store";
}

function getLiabilityReleaseSlug() {
  if (typeof window === "undefined") return "";
  const path = String(window.location.pathname || "").trim().toLowerCase();
  const pathMatch = path.match(/^\/liability\/([^/?#]+)/);
  if (pathMatch) return pathMatch[1];
  const rawHash = window.location.hash.replace(/^#\/?/, "").trim().toLowerCase();
  const hashMatch = rawHash.match(/^liability\/([^/?#]+)/);
  return hashMatch ? hashMatch[1] : "";
}

function getStoreUrl() {
  if (typeof window === "undefined") return "https://store.deckfamilyfarm.com";
  if (previewExperience(window.location.hostname)) return connectedPreviewUrl("/?experience=store");
  const host = String(window.location.host || "").trim().toLowerCase();
  if (getExperienceMode() === "subscribe") {
    if (host.includes("localhost") || host.includes("127.0.0.1")) {
      return window.location.origin;
    }
    return "https://fullfarmcsa.deckfamilyfarm.com/";
  }
  if (getExperienceMode() === "dropsites") {
    return "https://fullfarmcsa.deckfamilyfarm.com/";
  }
  if (host.startsWith("store.")) return window.location.origin;
  if (host.includes("localhost") || host.includes("127.0.0.1")) {
    return `${window.location.origin}/#/home`;
  }
  return "https://store.deckfamilyfarm.com";
}

function getSubscribeAppUrl() {
  if (typeof window === "undefined") return "https://subscribe.deckfamilyfarm.com/";
  if (previewExperience(window.location.hostname)) return connectedPreviewUrl("/subscribe");
  const host = String(window.location.host || "").trim().toLowerCase();
  const path = String(window.location.pathname || "");
  const query = String(window.location.search || "");
  if (host.includes("localhost") || host.includes("127.0.0.1")) {
    return `${window.location.origin}${path}?experience=subscribe`;
  }
  if (host.startsWith("subscribe.")) {
    return `${window.location.origin}${path}${query}`;
  }
  return "https://subscribe.deckfamilyfarm.com/";
}

const SUBSCRIBE_DROP_SITES_CACHE_KEY = "subscribeDropSitesCache";

function readCachedSubscribeDropSites() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SUBSCRIBE_DROP_SITES_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_error) {
    return [];
  }
}

function writeCachedSubscribeDropSites(sites) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SUBSCRIBE_DROP_SITES_CACHE_KEY, JSON.stringify(sites || []));
  } catch (_error) {
    // Ignore cache write failures; the live response is still usable.
  }
}

export function Storefront() {
  const [adminSessionTarget, setAdminSessionTarget] = useState(null);
  const experienceMode = getExperienceMode();
  const isStandaloneExperience = experienceMode === "subscribe" || experienceMode === "dropsites";
  const initialLiabilitySlug = getLiabilityReleaseSlug();
  const [userToken, setUserToken] = useState(() => localStorage.getItem("userToken") || "");
  const [user, setUser] = useState(null);
  const [authResolving, setAuthResolving] = useState(() =>
    Boolean(localStorage.getItem("userToken") || "")
  );
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginState, setLoginState] = useState({ username: "", password: "", error: "" });
  const [loginMode, setLoginMode] = useState("login");
  const [forgotState, setForgotState] = useState({
    username: "",
    message: "",
    error: "",
    submitting: false
  });
  const [resetToken, setResetToken] = useState("");
  const [resetUsername, setResetUsername] = useState("");
  const [resetState, setResetState] = useState({
    password: "",
    confirm: "",
    message: "",
    error: "",
    submitting: false
  });
  const [showPassword, setShowPassword] = useState(false);
  const [view, setView] = useState(
    initialLiabilitySlug
      ? "liability"
      : experienceMode === "subscribe"
        ? "subscribe"
        : experienceMode === "dropsites"
          ? "dropsites"
          : "home"
  );
  const [liabilitySlug, setLiabilitySlug] = useState(initialLiabilitySlug);
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [selectedRecipe, setSelectedRecipe] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedVendor, setSelectedVendor] = useState("");
  const [onSaleOnly, setOnSaleOnly] = useState(false);
  const [catalog, setCatalog] = useState({
    categories: [],
    vendors: [],
    products: [],
    recipes: [],
    dropSites: experienceMode === "subscribe" ? readCachedSubscribeDropSites() : []
  });
  const [catalogError, setCatalogError] = useState("");
  const [siteContentRows, setSiteContentRows] = useState([]);
  const previewRequested = new URLSearchParams(window.location.search).get('storePreview') === '1';
  const [storeVisibility, setStoreVisibility] = useState({ showProducts: false, preview: false });
  const [previewError, setPreviewError] = useState('');
  const showProducts = storeVisibility.showProducts || storeVisibility.preview;
  const productGridRef = useRef(null);
  const categoryRef = useRef(null);
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const isMember = Boolean(userToken);
  const isAdmin = hasBackendAccess(user);
  const priceTier = isAdmin || user?.role === "member" ? "member" : "guest";
  const [reviewForm, setReviewForm] = useState({ rating: "5", title: "", body: "" });
  const [reviewStatus, setReviewStatus] = useState({ message: "", error: "" });
  const [userReviews, setUserReviews] = useState([]);
  const [editingReviewId, setEditingReviewId] = useState(null);
  const siteContent = useMemo(
    () => buildSiteContentLookup(siteContentRows),
    [siteContentRows]
  );

  async function reloadCatalog() {
    if (!showProducts || experienceMode !== 'store') return;
    const data = await fetchCatalog();
    writeCachedSubscribeDropSites(data.dropSites || []);
    setCatalog({
      categories: data.categories || [],
      vendors: data.vendors || [],
      products: data.products || [],
      recipes: data.recipes || [],
      dropSites: data.dropSites || []
    });
    setCatalogError("");
    setSelectedCategory((current) => current || "");
  }

  async function reloadSiteContent() {
    try {
      const data = await fetchSiteContent();
      setSiteContentRows(data?.content || []);
    } catch (_error) {
      setSiteContentRows([]);
    }
  }

  function getHashRoute() {
    const raw = window.location.hash.replace(/^#\/?/, "").trim();
    if (!raw) return null;
    const route = raw.split("?")[0];
    if (
      route === "admin" ||
      route === "account" ||
      route === "home" ||
      route === "reset-password" ||
      route === "subscribe" ||
      route === "dropsites"
    ) {
      return route;
    }
    return null;
  }

  function consumeAdminLaunchToken() {
    const query = window.location.hash.split("?")[1] || "";
    if (!query) return;
    const params = new URLSearchParams(query);
    const adminToken = params.get("adminToken") || "";
    if (!adminToken) return;

    localStorage.setItem("adminToken", adminToken);
    params.delete("adminToken");
    const nextQuery = params.toString();
    const nextHash = `#/admin${nextQuery ? `?${nextQuery}` : ""}`;
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}${nextHash}`
    );
  }

  useEffect(() => {
    function syncView() {
      const nextLiabilitySlug = getLiabilityReleaseSlug();
      if (nextLiabilitySlug) {
        setLiabilitySlug(nextLiabilitySlug);
        setView("liability");
        return;
      }
      const route = getHashRoute();
      if (route === "admin") {
        consumeAdminLaunchToken();
        setView("admin");
        return;
      }
      if (route === "reset-password") {
        const query = window.location.hash.split("?")[1] || "";
        const params = new URLSearchParams(query);
        setResetToken(params.get("token") || "");
        setResetUsername(params.get("username") || "");
        setView("resetPassword");
        return;
      }
      if (route === "account") {
        setView("account");
        return;
      }
      if (route === "subscribe") {
        setView("subscribe");
        return;
      }
      if (route === "home") {
        setView(experienceMode === "subscribe" ? "subscribe" : "home");
        return;
      }
      if (route === "dropsites") {
        setView("dropsites");
        return;
      }
      setView(
        experienceMode === "subscribe"
          ? "subscribe"
          : experienceMode === "dropsites"
            ? "dropsites"
            : "home"
      );
    }

    syncView();
    window.addEventListener("hashchange", syncView);
    return () => window.removeEventListener("hashchange", syncView);
  }, [experienceMode]);

  useEffect(() => {
    if (experienceMode !== 'store') return;
    let cancelled = false;
    async function refreshVisibility() {
      try {
        const token = previewRequested ? localStorage.getItem('adminToken') || userToken : '';
        const settings = await fetchStoreVisibility(token, previewRequested);
        if (!cancelled) {
          setStoreVisibility({ showProducts: settings.showProducts === true, preview: previewRequested });
          setPreviewError('');
        }
      } catch {
        if (!cancelled) {
          setStoreVisibility({ showProducts: false, preview: false });
          setPreviewError(previewRequested ? 'Sign in with Storefront Admin access to preview products.' : '');
        }
      }
    }
    refreshVisibility();
    window.addEventListener('focus', refreshVisibility);
    window.addEventListener('store-visibility-changed', refreshVisibility);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', refreshVisibility);
      window.removeEventListener('store-visibility-changed', refreshVisibility);
    };
  }, [experienceMode, previewRequested, userToken]);

  useEffect(() => {
    let cancelled = false;
    const includeProducts = showProducts && experienceMode === 'store';
    if (!includeProducts) {
      setCatalog(current => ({ ...current, products: [], categories: [], vendors: [], recipes: [] }));
      setSelectedProduct(null); setSelectedRecipe(null);
    }
    (includeProducts ? fetchCatalog() : fetchDropSites()).then(data => {
      if (cancelled) return;
      writeCachedSubscribeDropSites(data.dropSites || []);
      setCatalog({ products: [], categories: [], vendors: [], recipes: [], ...data });
      setCatalogError('');
    }).catch(() => { if (!cancelled && includeProducts) setCatalogError('Unable to load catalog.'); });
    return () => { cancelled = true; };
  }, [showProducts, experienceMode]);

  useEffect(() => {
    reloadSiteContent();
  }, []);

  useEffect(() => {
    let cancelled = false;

    if (!userToken) {
      setUser(null);
      setAuthResolving(false);
      return () => {
        cancelled = true;
      };
    }

    setAuthResolving(!user);
    fetchMe(userToken)
      .then((data) => {
        if (cancelled) return;
        setUser(data.user || null);
        if (hasBackendAccess(data.user)) {
          localStorage.setItem("adminToken", userToken);
        }
      })
      .catch(() => {
        if (cancelled) return;
        localStorage.removeItem("userToken");
        setUserToken("");
        setUser(null);
      })
      .finally(() => {
        if (!cancelled) setAuthResolving(false);
      });

    return () => {
      cancelled = true;
    };
  }, [userToken, experienceMode, isStandaloneExperience]);

  const isAccountView = view === "account";
  const isAdminView = view === "admin";
  const isLiabilityView = view === "liability";
  const isResetPasswordView = view === "resetPassword";
  const isDropsitesView = view === "dropsites" || experienceMode === "dropsites";
  const isPublicHomeView = experienceMode === "store" && view === "home";
  // Match the page selection below so every public view renders exactly one shared footer.
  const hasPageFooter = isLiabilityView ? false
    : isDropsitesView ? true
    : isResetPasswordView ? false
    : isAccountView ? isMember || experienceMode === "subscribe"
    : isPublicHomeView || experienceMode === "subscribe" || view === "subscribe";
  const showMemberCart = showProducts && isMember && !isAdminView && !isResetPasswordView;

  useEffect(() => {
    let title = "Full Farm";
    if (isAdminView) title = "CSA Store Admin";
    else if (isLiabilityView) title = "Deck Family Farm Liability Release";
    else if (isDropsitesView) title = "Full Farm Dropsites";
    else if (isResetPasswordView) title = "Set Password";
    else if (isAccountView) title = "Full Farm Member Account";
    else if (experienceMode === "subscribe" || view === "subscribe") {
      title = "Join Full Farm | Deck Family Farm";
    } else if (isPublicHomeView) {
      title = "Deck Family Farm Storefront";
    }
    trackGoogleAnalyticsPageView({ title });
  }, [
    experienceMode,
    isAccountView,
    isAdminView,
    isDropsitesView,
    isLiabilityView,
    isPublicHomeView,
    isResetPasswordView,
    liabilitySlug,
    view
  ]);

  useEffect(() => {
    if (experienceMode !== "subscribe" || view !== "account" || isMember || isResetPasswordView) {
      return;
    }
    setLoginMode("login");
    setLoginOpen(true);
  }, [experienceMode, view, isMember, isResetPasswordView]);

  const activeCategory = catalog.categories.find(
    (category) => String(category.id) === String(selectedCategory)
  );
  const featuredProducts = useMemo(
    () => catalog.products.filter((product) => product.featured),
    [catalog.products]
  );
  const filteredProducts = useMemo(
    () =>
      catalog.products.filter((product) => {
        if (selectedCategory && String(product.categoryId) !== String(selectedCategory)) {
          return false;
        }
        if (selectedVendor && String(product.vendorId) !== String(selectedVendor)) {
          return false;
        }
        if (onSaleOnly && !product.onSale) {
          return false;
        }
        return true;
      }),
    [catalog.products, selectedCategory, selectedVendor, onSaleOnly]
  );
  const sortedVendors = useMemo(
    () =>
      (catalog.vendors || [])
        .slice()
        .sort((left, right) => String(left.name || "").localeCompare(String(right.name || ""))),
    [catalog.vendors]
  );

  const dropSiteData = useMemo(() => {
    const names = (catalog.dropSites || []).map((site) => site.name).filter(Boolean);
    return {
      defaultSite: names[0] || dropSite.defaultSite,
      options: names.length ? names : dropSite.options
    };
  }, [catalog.dropSites]);

  const subscribeDropSites = useMemo(
    () =>
      (catalog.dropSites || [])
        .map((site) => ({
          id: site.id,
          name: site.name,
          address: site.address,
          dayOfWeek: site.dayOfWeek,
          openTime: site.openTime,
          closeTime: site.closeTime,
          type: site.type,
          fulfillmentType: site.fulfillmentType
        }))
        .filter((site) => site.name),
    [catalog.dropSites]
  );

  useEffect(() => {
    if (isMember && productGridRef.current) {
      productGridRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [selectedCategory, isMember]);

  useEffect(() => {
    if (isMember && categoryRef.current) {
      categoryRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [isMember]);

  useEffect(() => {
    if (selectedProduct || selectedRecipe) {
      document.body.classList.add("modal-open");
      return () => document.body.classList.remove("modal-open");
    }
    document.body.classList.remove("modal-open");
  }, [selectedProduct, selectedRecipe]);

  useEffect(() => {
    setSelectedImageIndex(0);
  }, [selectedProduct]);

  useEffect(() => {
    setReviewForm({ rating: "5", title: "", body: "" });
    setReviewStatus({ message: "", error: "" });
    setEditingReviewId(null);
  }, [selectedProduct?.id]);

  useEffect(() => {
    if (!selectedProduct || !userToken) {
      setUserReviews([]);
      return;
    }
    fetchMyReviews(selectedProduct.id, userToken)
      .then((data) => {
        const reviews = data.reviews || [];
        setUserReviews(reviews);
        if (reviews.length && !editingReviewId) {
          const review = reviews[0];
          setEditingReviewId(review.id);
          setReviewForm({
            rating: String(review.rating || 5),
            title: review.title || "",
            body: review.body || ""
          });
        }
      })
      .catch(() => setUserReviews([]));
  }, [selectedProduct?.id, userToken]);

  function renderStars(rating) {
    const safeRating = Math.max(0, Math.min(5, rating || 0));
    return "*".repeat(safeRating) + "-".repeat(5 - safeRating);
  }

  function sanitizeHtml(html) {
    if (!html || typeof html !== "string") return "";
    const template = document.createElement("template");
    template.innerHTML = html;

    const blockedTags = new Set(["SCRIPT", "STYLE"]);
    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_ELEMENT);
    const toRemove = [];

    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (blockedTags.has(node.tagName)) {
        toRemove.push(node);
        continue;
      }
      [...node.attributes].forEach((attr) => {
        if (attr.name.startsWith("on")) {
          node.removeAttribute(attr.name);
        }
        if (attr.name === "href" && attr.value.trim().toLowerCase().startsWith("javascript:")) {
          node.removeAttribute(attr.name);
        }
      });
    }

    toRemove.forEach((node) => node.remove());
    return template.innerHTML;
  }

  function getDisplayPrice(product) {
    if (!product) return null;
    const memberPrice =
      product.memberPrice ?? product.guestPrice ?? product.basePrice ?? product.price;
    const guestPrice = product.guestPrice ?? product.basePrice ?? product.price;
    const raw = priceTier === "member" ? memberPrice : guestPrice;
    if (raw === null || raw === undefined) return null;
    const num = Number(raw);
    return Number.isFinite(num) ? num.toFixed(2) : null;
  }

  async function handleReviewSubmit(event) {
    event.preventDefault();
    if (!selectedProduct) return;
    setReviewStatus({ message: "", error: "" });
    try {
      if (editingReviewId) {
        await updateReview(
          editingReviewId,
          {
            rating: Number(reviewForm.rating),
            title: reviewForm.title,
            body: reviewForm.body
          },
          userToken
        );
        setReviewStatus({ message: "Review updated. Pending approval.", error: "" });
      } else {
        await submitReview(
          {
            productId: selectedProduct.id,
            rating: Number(reviewForm.rating),
            title: reviewForm.title,
            body: reviewForm.body
          },
          userToken
        );
        setReviewStatus({ message: "Thanks! Your review is pending approval.", error: "" });
      }
      setReviewForm({ rating: "5", title: "", body: "" });
      setEditingReviewId(null);
      const data = await fetchMyReviews(selectedProduct.id, userToken);
      setUserReviews(data.reviews || []);
    } catch (err) {
      setReviewStatus({ message: "", error: err.message || "Unable to submit review." });
    }
  }

  function startEditReview(review) {
    setEditingReviewId(review.id);
    setReviewForm({
      rating: String(review.rating || 5),
      title: review.title || "",
      body: review.body || ""
    });
  }

  async function handleDeleteReview(reviewId) {
    try {
      await deleteReview(reviewId, userToken);
      const data = await fetchMyReviews(selectedProduct.id, userToken);
      setUserReviews(data.reviews || []);
    } catch (err) {
      setReviewStatus({ message: "", error: err.message || "Unable to delete review." });
    }
  }

  async function handleLogin(event) {
    event.preventDefault();
    setLoginState((prev) => ({ ...prev, error: "" }));
    try {
      const result = await userLogin(loginState.username, loginState.password);
      localStorage.setItem("userToken", result.token);
      setUserToken(result.token);
      setUser(result.user || null);
      setLoginOpen(false);
      setLoginState({ username: "", password: "", error: "" });
      const route = getHashRoute();
      if (hasBackendAccess(result.user)) {
        localStorage.setItem("adminToken", result.token);
        if (route === "admin") {
          window.location.hash = "#/admin";
        } else if (experienceMode === "subscribe") {
          window.location.hash = "#/account";
        } else {
          window.location.hash = "#/admin";
        }
      } else {
        window.location.hash =
          experienceMode === "subscribe" || route === "account" ? "#/account" : "#/subscribe";
      }
    } catch (err) {
      setLoginState((prev) => ({
        ...prev,
        error: err?.message || "Unable to sign in"
      }));
    }
  }

  async function handleForgotPassword(event) {
    event.preventDefault();
    setForgotState((prev) => ({ ...prev, submitting: true, error: "", message: "" }));
    try {
      await requestPasswordReset(forgotState.username || loginState.username);
      setForgotState((prev) => ({
        ...prev,
        submitting: false,
        message: "If that username matches an active user with a reset email, a reset email has been sent."
      }));
    } catch (err) {
      setForgotState((prev) => ({
        ...prev,
        submitting: false,
        error: err?.message || "Unable to request password reset."
      }));
    }
  }

  async function handleResetPassword(event) {
    event.preventDefault();
    if (resetState.password !== resetState.confirm) {
      setResetState((prev) => ({ ...prev, error: "Passwords do not match.", message: "" }));
      return;
    }
    setResetState((prev) => ({ ...prev, submitting: true, error: "", message: "" }));
    try {
      await resetPasswordWithToken(resetToken, resetState.password);
      setResetState({
        password: "",
        confirm: "",
        submitting: false,
        error: "",
        message: "Password set. You can sign in now."
      });
      setLoginMode("login");
      setLoginOpen(true);
    } catch (err) {
      setResetState((prev) => ({
        ...prev,
        submitting: false,
        error: err?.message || "Unable to reset password."
      }));
    }
  }

  function handleLogout() {
    localStorage.removeItem("userToken");
    localStorage.removeItem("adminToken");
    setUserToken("");
    setUser(null);
    window.location.hash = "#/subscribe";
  }

  const subscribeAppUrl = getSubscribeAppUrl();
  const currentStoreUrl = getStoreUrl();

  if (authResolving) {
    return <div className="page" aria-busy="true" />;
  }

  return (
    <div className="page">
      <main>
        {isAdminView || (experienceMode !== "subscribe" && experienceMode !== "dropsites" && view !== "subscribe" && !isAccountView && !isLiabilityView && !isDropsitesView && !isPublicHomeView) ? (
          <div className={`utility-bar${isAdminView ? " admin-header" : ""}`}>
            <div className="brand">
              <img src="/images/subscribe-footer-logo.avif" alt={brand} />
              <span className="brand-title">Full Farm</span>
            </div>
            {isAdminView && <div className="admin-header-session" ref={setAdminSessionTarget} />}
            {showMemberCart ? (
              <div className="utility-actions">
                <button className="button alt" type="button">Cart (2)</button>
              </div>
            ) : null}
          </div>
        ) : null}
        <Suspense
          fallback={
            <LoadingPanel
              title="Loading..."
              detail="Opening this section."
            />
          }
        >
          {isAdminView ? (
            <AdminPanel sessionTarget={adminSessionTarget} onCatalogRefresh={reloadCatalog} onSiteContentRefresh={reloadSiteContent} />
          ) : isLiabilityView ? (
            <LiabilityReleasePage slug={liabilitySlug} />
          ) : isDropsitesView ? (
            <DropsitesPage siteContent={siteContent} />
          ) : isResetPasswordView ? (
            <section className="section tight">
              <div className="container reset-password-panel">
                <div className="eyebrow">Account access</div>
                <h2 className="h2">Set Password</h2>
                {resetUsername ? (
                  <div className="small">Setting password for username: <strong>{resetUsername}</strong></div>
                ) : null}
                <form className="admin-form" onSubmit={handleResetPassword}>
                  <input
                    className="input"
                    placeholder="New password"
                    type="password"
                    value={resetState.password}
                    onChange={(event) =>
                      setResetState((prev) => ({ ...prev, password: event.target.value }))
                    }
                  />
                  <input
                    className="input"
                    placeholder="Confirm password"
                    type="password"
                    value={resetState.confirm}
                    onChange={(event) =>
                      setResetState((prev) => ({ ...prev, confirm: event.target.value }))
                    }
                  />
                  {resetState.error ? <div className="small">{resetState.error}</div> : null}
                  {resetState.message ? <div className="small">{resetState.message}</div> : null}
                  <button className="button" type="submit" disabled={resetState.submitting || !resetToken}>
                    {resetState.submitting ? "Setting..." : "Set password"}
                  </button>
                </form>
              </div>
            </section>
          ) : isAccountView ? (
            isMember ? (
              <MemberPortalSection
                token={userToken}
                user={user}
                onLogout={handleLogout}
                storeUrl={currentStoreUrl}
                adminUrl={`${subscribeAppUrl}#/admin`}
                canAccessAdmin={isAdmin}
              />
            ) : experienceMode === "subscribe" ? (
              <SubscribePage
                dropSites={subscribeDropSites}
                portalBaseUrl={subscribeAppUrl}
                isLoggedIn={isMember}
                onAuthAction={() => (isMember ? handleLogout() : setLoginOpen(true))}
                siteContent={siteContent}
              />
            ) : (
              <AccountPanelSection accountPanel={accountPanel} dropSite={dropSite} />
            )
          ) : isPublicHomeView ? (
            <HomeLandingPage
              showProducts={showProducts}
              staffPreview={storeVisibility.preview}
              previewError={previewError}
              catalog={catalog}
              catalogError={catalogError}
              getPrice={getDisplayPrice}
              onSelectProduct={(product) => setSelectedProduct(product)}
              subscribeUrl={`${subscribeAppUrl}#/subscribe`}
              siteContent={siteContent}
            />
          ) : experienceMode === "subscribe" || view === "subscribe" ? (
            <SubscribePage
              dropSites={subscribeDropSites}
              portalBaseUrl={subscribeAppUrl}
              isLoggedIn={isMember}
              onAuthAction={() => (isMember ? handleLogout() : setLoginOpen(true))}
              siteContent={siteContent}
            />
          ) : (
            <>
              {!isMember && <HeroSection hero={hero} showEyebrow={!isMember} showCard={!isMember} />}
              {isMember ? (
                <div ref={categoryRef}>
                  <section className="section tight" id="shop">
                    <div className="container shop-layout">
                      <aside className="shop-filters">
                        <div className="eyebrow">Shop by pantry</div>
                        <h2 className="h2">Filters</h2>
                        <div className="filters vertical">
                          <label className="filter-field">
                            <span className="small">Category</span>
                            <select
                              className="select"
                              value={selectedCategory}
                              onChange={(event) => setSelectedCategory(event.target.value)}
                            >
                              <option value="">All categories</option>
                              {catalog.categories.map((category) => (
                                <option key={category.id} value={category.id}>
                                  {categoryLabel(category.name)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="filter-field">
                            <span className="small">Vendor</span>
                            <select
                              className="select"
                              value={selectedVendor}
                              onChange={(event) => setSelectedVendor(event.target.value)}
                            >
                              <option value="">All vendors</option>
                              {sortedVendors.map((vendor) => (
                                <option key={vendor.id} value={vendor.id}>
                                  {vendor.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="filter-toggle">
                            <input
                              type="checkbox"
                              checked={onSaleOnly}
                              onChange={(event) => setOnSaleOnly(event.target.checked)}
                            />
                            <span>On sale</span>
                          </label>
                        </div>
                      </aside>
                      <div className="shop-main">
                        {catalogError && <div className="card pad">{catalogError}</div>}
                        <ProductGrid
                          products={filteredProducts}
                          showCartAction
                          onSelect={(product) => setSelectedProduct(product)}
                          filterLabel={activeCategory ? categoryLabel(activeCategory.name) : "All"}
                          sectionRef={productGridRef}
                          eyebrow="Catalog"
                          title="All products in this category."
                          embedded
                          getPrice={getDisplayPrice}
                        />
                      </div>
                    </div>
                  </section>
                </div>
              ) : (
                <PlanChooser plans={plans} />
              )}
              {isMember ? (
                <>
                  <ProductGrid
                    products={featuredProducts}
                    showCartAction
                    onSelect={(product) => setSelectedProduct(product)}
                    getPrice={getDisplayPrice}
                  />
                  <ProductDetailSection productDetail={productDetail} />
                  <RecipesSection
                    recipes={catalog.recipes}
                    onSelect={(recipe) => setSelectedRecipe(recipe)}
                  />
                </>
              ) : (
                <>
                  <CsaPlansSection csaPlanTiles={csaPlanTiles} />
                  <SeasonalHighlights seasonalHighlights={seasonalHighlights} />
                  {catalogError && <div className="card pad">{catalogError}</div>}
                  <ProductGrid
                    products={featuredProducts}
                    onSelect={(product) => setSelectedProduct(product)}
                    getPrice={getDisplayPrice}
                  />
                  <HerdshareBanner herdshare={herdshare} />
                  <DeliverySection delivery={delivery} dropSite={dropSiteData} />
                  <ProductDetailSection productDetail={productDetail} />
                  <RecipesSection
                    recipes={catalog.recipes}
                    onSelect={(recipe) => setSelectedRecipe(recipe)}
                  />
                </>
              )}
            </>
          )}
        </Suspense>
      </main>

      {loginOpen && (
        <div className="modal-backdrop" onClick={() => setLoginOpen(false)}>
          <div className="modal modal-small" onClick={(event) => event.stopPropagation()}>
            <button className="modal-close" type="button" onClick={() => setLoginOpen(false)}>
              Close
            </button>
            <div className="modal-body single">
              <div>
                <div className="eyebrow">Member access</div>
                {loginMode === "forgot" ? (
                  <>
                    <h2 className="h2">Reset password</h2>
                    <form className="admin-form" onSubmit={handleForgotPassword}>
                      <input
                        className="input"
                        placeholder="Username"
                        value={forgotState.username}
                        onChange={(event) =>
                          setForgotState((prev) => ({ ...prev, username: event.target.value }))
                        }
                      />
                      {forgotState.error && <div className="small">{forgotState.error}</div>}
                      {forgotState.message && <div className="small">{forgotState.message}</div>}
                      <button className="button" type="submit" disabled={forgotState.submitting}>
                        {forgotState.submitting ? "Sending..." : "Send reset email"}
                      </button>
                      <button
                        className="button alt"
                        type="button"
                        onClick={() => setLoginMode("login")}
                      >
                        Back to sign in
                      </button>
                    </form>
                  </>
                ) : (
                  <>
                    <h2 className="h2">Log in</h2>
                    <form className="admin-form" onSubmit={handleLogin}>
                      <input
                        className="input"
                        placeholder="Username"
                        value={loginState.username}
                        onChange={(event) =>
                          setLoginState((prev) => ({ ...prev, username: event.target.value }))
                        }
                      />
                      <input
                        className="input"
                        placeholder="Password"
                        type={showPassword ? "text" : "password"}
                        value={loginState.password}
                        onChange={(event) =>
                          setLoginState((prev) => ({ ...prev, password: event.target.value }))
                        }
                      />
                      <label className="filter-toggle">
                        <input
                          type="checkbox"
                          checked={showPassword}
                          onChange={(event) => setShowPassword(event.target.checked)}
                        />
                        <span>Show password</span>
                      </label>
                      {loginState.error && <div className="small">{loginState.error}</div>}
                      <button className="button" type="submit">
                        Sign in
                      </button>
                      <button
                        className="button alt"
                        type="button"
                        onClick={() => {
                          setForgotState((prev) => ({
                            ...prev,
                            username: prev.username || loginState.username
                          }));
                          setLoginMode("forgot");
                        }}
                      >
                        Forgot password
                      </button>
                    </form>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {!isAdminView && !hasPageFooter ? (
        <SubscribeFooter />
      ) : null}

      {showProducts && selectedProduct && (
        <div className="modal-backdrop" onClick={() => setSelectedProduct(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <button
              className="modal-close"
              type="button"
              onClick={() => setSelectedProduct(null)}
            >
              Close
            </button>
            <div className="modal-body">
              <div className="modal-image">
                {(() => {
                  const imageItems = (selectedProduct.images || []).map((item) =>
                    typeof item === "string" ? { url: item, thumbnailUrl: item } : item
                  );
                  const activeImage = imageItems[selectedImageIndex] || {};
                  const mainUrl =
                    activeImage.url || selectedProduct.imageUrl || selectedProduct.image;
                  return (
                    <>
                      <img src={mainUrl} alt={selectedProduct.name} />
                      {imageItems.length > 1 && (
                        <div className="modal-thumbs">
                          {imageItems.map((image, index) => (
                            <button
                              key={image.url || image.thumbnailUrl || index}
                              className={`thumb ${index === selectedImageIndex ? "active" : ""}`}
                              type="button"
                              onClick={() => setSelectedImageIndex(index)}
                            >
                              <img
                                src={image.thumbnailUrl || image.url}
                                alt={`${selectedProduct.name} ${index + 1}`}
                              />
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
              <div>
                <div className="eyebrow">Product detail</div>
                <h2 className="h2">{selectedProduct.name}</h2>
                <div className="price">
                  {getDisplayPrice(selectedProduct) ? `$${getDisplayPrice(selectedProduct)}` : "Price TBD"}
                </div>
                {selectedProduct.reviews && selectedProduct.reviews.length > 0 && (
                  <div className="small">
                    {renderStars(selectedProduct.rating)} {selectedProduct.rating || 0}/5
                  </div>
                )}
                {selectedProduct.description ? (
                  <div
                    className="lede product-description"
                    dangerouslySetInnerHTML={{
                      __html: sanitizeHtml(selectedProduct.description)
                    }}
                  />
                ) : (
                  <p className="lede">Description coming soon.</p>
                )}
                <div className="review-block">
                  <strong>Reviews</strong>
                  {selectedProduct.reviews && selectedProduct.reviews.length > 0 ? (
                    selectedProduct.reviews.map((review) => (
                      <div key={review.id || review.createdAt || review.title} className="review">
                        <div className="small">
                          {review.rating} {review.title ? `"${review.title}"` : ""}
                        </div>
                        {review.body && <div className="small">{review.body}</div>}
                      </div>
                    ))
                  ) : (
                    <div className="small">No reviews yet.</div>
                  )}
                  {isMember ? (
                    <>
                      {userReviews.length > 0 && (
                        <div className="review-own">
                          <div className="small">Your reviews</div>
                          {userReviews.map((review) => (
                            <div key={review.id} className="review-own-item">
                              <div className="small">
                                {review.rating}★ {review.title || "Review"} · {review.status}
                              </div>
                              {review.body && <div className="small">{review.body}</div>}
                              <div className="review-actions">
                                <button
                                  className="button alt"
                                  type="button"
                                  onClick={() => startEditReview(review)}
                                >
                                  Edit
                                </button>
                                <button
                                  className="button alt"
                                  type="button"
                                  onClick={() => handleDeleteReview(review.id)}
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      <form className="review-form" onSubmit={handleReviewSubmit}>
                        <div className="small">
                          {editingReviewId ? "Edit your review" : "Add your review"}
                        </div>
                        <div className="review-grid">
                          <label className="filter-field">
                            <span className="small">Rating</span>
                            <select
                              className="select"
                              value={reviewForm.rating}
                              onChange={(event) =>
                                setReviewForm((prev) => ({ ...prev, rating: event.target.value }))
                              }
                            >
                              {[5, 4, 3, 2, 1].map((value) => (
                                <option key={value} value={value}>
                                  {value} stars
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="filter-field">
                            <span className="small">Title</span>
                            <input
                              className="input"
                              value={reviewForm.title}
                              onChange={(event) =>
                                setReviewForm((prev) => ({ ...prev, title: event.target.value }))
                              }
                            />
                          </label>
                        </div>
                        <label className="filter-field">
                          <span className="small">Review</span>
                          <textarea
                            className="textarea"
                            value={reviewForm.body}
                            onChange={(event) =>
                              setReviewForm((prev) => ({ ...prev, body: event.target.value }))
                            }
                          />
                        </label>
                        {reviewStatus.error && <div className="small">{reviewStatus.error}</div>}
                        {reviewStatus.message && <div className="small">{reviewStatus.message}</div>}
                        <div className="button-row">
                          {editingReviewId && (
                            <button
                              className="button alt"
                              type="button"
                              onClick={() => {
                                setEditingReviewId(null);
                                setReviewForm({ rating: "5", title: "", body: "" });
                              }}
                            >
                              Cancel
                            </button>
                          )}
                          <button className="button alt" type="submit">
                            {editingReviewId ? "Update review" : "Submit review"}
                          </button>
                        </div>
                      </form>
                    </>
                  ) : (
                    <div className="small">Log in to leave a review.</div>
                  )}
                </div>
                <div className="button-row">
                  <button className="button" type="button">
                    Add to cart
                  </button>
                  <button className="button alt" type="button">
                    Save for recurring
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {selectedRecipe && (
        <div className="modal-backdrop" onClick={() => setSelectedRecipe(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <button className="modal-close" type="button" onClick={() => setSelectedRecipe(null)}>
              Close
            </button>
            <div className="modal-body">
              <div className="modal-image">
                <img
                  src={selectedRecipe.imageUrl || selectedRecipe.image}
                  alt={selectedRecipe.title}
                />
              </div>
              <div>
                <div className="eyebrow">Recipe</div>
                <h2 className="h2">{selectedRecipe.title}</h2>
                <p className="lede">{selectedRecipe.note}</p>
                <div className="recipe-detail">
                  <strong>Ingredients</strong>
                  <ul>
                    {(selectedRecipe.ingredients || []).map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div className="recipe-detail">
                  <strong>Steps</strong>
                  <ol>
                    {(selectedRecipe.steps || []).map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
