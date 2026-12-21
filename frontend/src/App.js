import { BrowserRouter, Link, Route, Routes, useLocation } from "react-router-dom";
import { Component, Suspense, lazy, useEffect } from "react";
import { MotionConfig, useReducedMotion } from "framer-motion";
import { Toaster } from "@/components/ui/sonner";
import { StoreProvider, useStore } from "@/context/StoreContext";
import { GameProvider } from "@/context/GameContext";
import { KineticCursor } from "@/components/store/KineticCursor";
import { FloatingShopButton } from "@/components/store/FloatingShopButton";
import { track } from "@/lib/api";
import Storefront from "@/pages/Storefront";

const StreetEdit = lazy(() => import("@/pages/StreetEdit"));
const ShopPage = lazy(() => import("@/pages/ShopPage"));
const ProductPage = lazy(() => import("@/pages/ProductPage"));
const PaymentSuccess = lazy(() => import("@/pages/PaymentResult").then((m) => ({ default: m.PaymentSuccess })));
const PaymentCancel = lazy(() => import("@/pages/PaymentResult").then((m) => ({ default: m.PaymentCancel })));
const AdminGate = lazy(() => import("@/pages/AdminGate"));
const TrackOrder = lazy(() => import("@/pages/TrackOrder"));
const LookbookPage = lazy(() => import("@/pages/LookbookPage"));
const ShippingPage = lazy(() => import("@/pages/TrustPages").then((m) => ({ default: m.ShippingPage })));
const ReturnsPage = lazy(() => import("@/pages/TrustPages").then((m) => ({ default: m.ReturnsPage })));
const PrivacyPage = lazy(() => import("@/pages/TrustPages").then((m) => ({ default: m.PrivacyPage })));
const TermsPage = lazy(() => import("@/pages/TrustPages").then((m) => ({ default: m.TermsPage })));
const ContactPage = lazy(() => import("@/pages/TrustPages").then((m) => ({ default: m.ContactPage })));
const Drops = lazy(() => import("@/pages/admin/Drops"));
const Fulfilment = lazy(() => import("@/pages/admin/Fulfilment"));
const AdminLayout = lazy(() => import("@/pages/admin/AdminLayout"));
const Overview = lazy(() => import("@/pages/admin/Overview"));
const ProductsAdmin = lazy(() => import("@/pages/admin/ProductsAdmin"));
const OrdersAdmin = lazy(() => import("@/pages/admin/OrdersAdmin"));
const AIConsole = lazy(() => import("@/pages/admin/AIConsole"));
const Marketing = lazy(() => import("@/pages/admin/Marketing"));
const Integrations = lazy(() => import("@/pages/admin/Integrations"));
const SettingsAdmin = lazy(() => import("@/pages/admin/SettingsAdmin"));

class RouteErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="grid min-h-[40vh] place-content-center gap-4 p-6 text-center">
        <p>We couldn’t load this page.</p>
        <button className="border px-4 py-2" onClick={() => window.location.reload()}>Reload page</button>
      </div>
    );
  }
}

function NotFound() {
  return (
    <main className="grid min-h-[70vh] place-content-center gap-5 p-6 text-center">
      <p className="font-mono text-xs uppercase tracking-[0.3em] text-accent">404 // Signal lost</p>
      <h1 className="font-display text-5xl uppercase">Page not found</h1>
      <p className="font-mono text-sm text-[var(--ink2)]">That route doesn’t exist in the EMBZ vault.</p>
      <Link to="/" className="mx-auto border border-[var(--line)] px-5 py-3 font-mono text-xs uppercase tracking-widest hover:border-white">Back to the store</Link>
    </main>
  );
}

function Shell() {
  const { settings } = useStore();
  const loc = useLocation();
  const isAdmin = loc.pathname.startsWith("/admin");
  const fx = settings?.motion || {};
  useEffect(() => {
    if (!isAdmin && !/^\/(?:track|payment)(?:\/|$)/.test(loc.pathname)) track("page_view");
    window.scrollTo(0, 0);
  }, [loc.pathname, isAdmin]);
  const reducedMotion = useReducedMotion();
  const cursor = !isAdmin && fx.custom_cursor && !reducedMotion;
  return (
    <div className={`${fx.grain_overlay && !isAdmin ? "grain" : ""} ${cursor ? "has-cursor" : ""} min-h-screen`}>
      {cursor && <KineticCursor />}
      <RouteErrorBoundary>
        <Suspense fallback={<p role="status" className="p-6 text-center font-mono">Loading EMBZ…</p>}>
          <Routes>
            <Route path="/" element={<Storefront />} />
            <Route path="/edit" element={<StreetEdit />} />
            <Route path="/shop" element={<ShopPage />} />
            <Route path="/product/:id" element={<ProductPage />} />
            <Route path="/payment/success" element={<PaymentSuccess />} />
            <Route path="/payment/cancel" element={<PaymentCancel />} />
            <Route path="/track/:token" element={<TrackOrder />} />
            <Route path="/lookbook/:id" element={<LookbookPage />} />
            <Route path="/shipping" element={<ShippingPage />} />
            <Route path="/returns" element={<ReturnsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/admin/gate" element={<AdminGate />} />
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<Overview />} />
              <Route path="products" element={<ProductsAdmin />} />
              <Route path="orders" element={<OrdersAdmin />} />
              <Route path="fulfilment" element={<Fulfilment />} />
              <Route path="ai" element={<AIConsole />} />
              <Route path="drops" element={<Drops />} />
              <Route path="marketing" element={<Marketing />} />
              <Route path="integrations" element={<Integrations />} />
              <Route path="settings" element={<SettingsAdmin />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
      <FloatingShopButton />
      <Toaster theme="dark" position="bottom-left" toastOptions={{ style: { borderRadius: 0, fontFamily: "JetBrains Mono" } }} />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <StoreProvider>
        <GameProvider>
          <MotionConfig reducedMotion="user">
            <Shell />
          </MotionConfig>
        </GameProvider>
      </StoreProvider>
    </BrowserRouter>
  );
}
