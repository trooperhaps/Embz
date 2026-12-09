import { Header } from "@/components/store/Header";
import { CartDrawer } from "@/components/store/CartDrawer";
import { ShopSection } from "@/components/store/ShopSection";
import { Footer } from "@/components/store/Footer";

export default function ShopPage() {
  return (
    <div data-testid="shop-page">
      <Header />
      <CartDrawer />
      <main>
        <ShopSection />
      </main>
      <Footer />
    </div>
  );
}
