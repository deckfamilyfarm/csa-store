import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Storefront } from './Storefront.jsx';
import { usesAdminPortal, usesFarmDelivery, usesFarmHomepage, usesFarmSiteCopy, usesTurkeyStorefront, usesMerchandiseStorefront, usesNewsletterStorefront } from '../storefrontRouting.js';
const TurkeyStorefront = lazy(() => import('./TurkeyStorefront.jsx').then(module => ({ default: module.TurkeyStorefront })));
const AdminPortal = lazy(() => import('./AdminPortal.jsx').then(module => ({ default: module.AdminPortal })));
const MerchandiseStorefront=lazy(()=>import('./MerchandiseStorefront.jsx').then(module=>({default:module.MerchandiseStorefront})));
const NewsletterStorefront = lazy(() => import('./NewsletterStorefront.jsx').then(module => ({ default: module.NewsletterStorefront })));
const FarmHomepage = lazy(() => import('./FarmHomepage.jsx'));
const FarmSiteCopy = lazy(() => import('./FarmSiteCopy.jsx'));
const FarmDelivery = lazy(() => import('./FarmDelivery.jsx'));

export function StoreRouter() {
  const [location, setLocation] = useState(window.location.href);
  useEffect(() => {
    const update = () => setLocation(window.location.href);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  if (usesAdminPortal(location)) return <Suspense fallback={<p className="container">Loading admin…</p>}><AdminPortal /></Suspense>;
  if (usesFarmHomepage(location)) return <Suspense fallback={<p className="container">Loading Deck Family Farm…</p>}><FarmHomepage /></Suspense>;
  if (usesFarmDelivery(location)) return <Suspense fallback={<p className="container">Loading delivery information…</p>}><FarmDelivery /></Suspense>;
  if (usesFarmSiteCopy(location)) return <Suspense fallback={<p className="container">Loading farm page…</p>}><FarmSiteCopy /></Suspense>;
  if (usesNewsletterStorefront(location)) return <Suspense fallback={<p className="container">Loading newsletter…</p>}><NewsletterStorefront /></Suspense>;
  if(usesMerchandiseStorefront(location))return <Suspense fallback={<p className="container">Loading merchandise…</p>}><MerchandiseStorefront/></Suspense>;
  const turkey = usesTurkeyStorefront(location);
  return turkey ? <Suspense fallback={<p className="container">Loading turkey preorders…</p>}><TurkeyStorefront /></Suspense> : <Storefront />;
}
