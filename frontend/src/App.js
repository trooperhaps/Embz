import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { Toaster } from "@/components/ui/sonner";
import { StoreProvider, useStore } from "@/context/StoreContext";
import { GameProvider } from "@/context/GameContext";
import { KineticCursor } from "@/components/store/KineticCursor";
import { track } from "@/lib/api";
import Storefront from "@/pages/Storefront";
import ProductPage from "@/pages/ProductPage";
import { PaymentSuccess, PaymentCancel } from "@/pages/PaymentResult";
import AdminGate from "@/pages/AdminGate";
import TrackOrder from "@/pages/TrackOrder";
import LookbookPage from "@/pages/LookbookPage";
import Drops from "@/pages/admin/Drops";
import Fulfilment from "@/pages/admin/Fulfilment";
import AdminLayout from "@/pages/admin/AdminLayout";
import Overview from "@/pages/admin/Overview";
import ProductsAdmin from "@/pages/admin/ProductsAdmin";
import OrdersAdmin from "@/pages/admin/OrdersAdmin";
import AIConsole from "@/pages/admin/AIConsole";
import Marketing from "@/pages/admin/Marketing";
import Integrations from "@/pages/admin/Integrations";
import SettingsAdmin from "@/pages/admin/SettingsAdmin";

function Shell() {
  const { settings } = useStore();
  const loc = useLocation();
  const isAdmin = loc.pathname.startsWith("/admin");
  const fx = settings?.motion || {};
  useEffect(() => {
    if (!isAdmin) track("page_view");
    window.scrollTo(0, 0);
  }, [loc.pathname, isAdmin]);
  const cursor = !isAdmin && fx.custom_cursor;
  return (
    <div className={`${fx.grain_overlay && !isAdmin ? "grain" : ""} ${cursor ? "has-cursor" : ""} min-h-screen`}>
      {cursor && <KineticCursor />}
      <Routes>
        <Route path="/" element={<Storefront />} />
        <Route path="/product/:id" element={<ProductPage />} />
        <Route path="/payment/success" element={<PaymentSuccess />} />
        <Route path="/payment/cancel" element={<PaymentCancel />} />
        <Route path="/track/:token" element={<TrackOrder />} />
        <Route path="/lookbook/:id" element={<LookbookPage />} />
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
        <Route path="*" element={<Storefront />} />
      </Routes>
      <Toaster theme="dark" position="bottom-left" toastOptions={{ style: { borderRadius: 0, fontFamily: "JetBrains Mono" } }} />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <StoreProvider>
        <GameProvider>
          <Shell />
        </GameProvider>
      </StoreProvider>
    </BrowserRouter>
  );
}
