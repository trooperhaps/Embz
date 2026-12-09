import { Link } from "react-router-dom";
import { useStore } from "@/context/StoreContext";
import { money } from "@/lib/api";
import { Header } from "@/components/store/Header";
import { CartDrawer } from "@/components/store/CartDrawer";
import { Footer } from "@/components/store/Footer";

// Honest launch copy: rates, countries and the support inbox come from store
// settings; anything not configured is stated as confirmed at checkout
// rather than invented here.
function useTrust() {
  const { settings } = useStore();
  const commerce = settings?.commerce || {};
  return {
    brand: settings?.brand?.name || "EMBZ",
    supportEmail: settings?.brand?.support_email || "",
    currency: commerce.currency || "aud",
    shippingFlat: commerce.shipping_flat_cents || 0,
    freeThreshold: commerce.free_shipping_threshold_cents || 0,
    countries: commerce.shipping_countries || [],
  };
}

function SupportLine({ supportEmail }) {
  return supportEmail
    ? <p>Questions? Email <a className="text-accent underline" href={`mailto:${supportEmail}`}>{supportEmail}</a>.</p>
    : <p>Support contact details will be published here before orders open.</p>;
}

function Page({ eyebrow, title, children }) {
  return (
    <>
      <Header />
      <CartDrawer />
      <main className="mx-auto w-full max-w-3xl px-5 py-16 sm:px-10" data-testid="trust-page">
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-accent">{eyebrow}</p>
        <h1 className="mt-3 font-display text-5xl uppercase leading-none">{title}</h1>
        <div className="mt-8 space-y-5 font-mono text-sm leading-relaxed text-[var(--ink2)]">{children}</div>
        <p className="mt-10 font-mono text-xs uppercase tracking-widest">
          <Link to="/" className="text-accent hover:text-white">← Back to the store</Link>
        </p>
      </main>
      <Footer />
    </>
  );
}

export function ShippingPage() {
  const t = useTrust();
  return (
    <Page eyebrow="// Info" title="Shipping">
      <p>Shipping is calculated and confirmed at checkout before you pay. The amount shown at checkout is the amount you are charged for delivery.</p>
      {t.shippingFlat > 0
        ? <p>Standard shipping is currently {money(t.shippingFlat, t.currency)} per order{t.freeThreshold > 0 ? `, and free on orders of ${money(t.freeThreshold, t.currency)} or more` : ""}.</p>
        : <p>Current shipping rates are confirmed at checkout.</p>}
      {t.countries.length > 0
        ? <p>We currently ship to: {t.countries.join(", ")}. If your country is not listed at checkout, we cannot ship there yet.</p>
        : <p>Available delivery countries are confirmed at checkout.</p>}
      <p>Dispatch and delivery timeframes are confirmed at checkout and in your order confirmation. If anything about your delivery changes, we will contact you using the details from your order.</p>
      <SupportLine supportEmail={t.supportEmail} />
    </Page>
  );
}

export function ReturnsPage() {
  const t = useTrust();
  return (
    <Page eyebrow="// Info" title="Returns">
      <p>If an item is faulty, damaged, or not as described, you are entitled to a remedy under Australian Consumer Law. Contact us and we will arrange a repair, replacement, or refund as required by law.</p>
      <p>Change-of-mind returns are not promised. If you ordered the wrong size or changed your mind, contact us before sending anything back and we will let you know what options are available for your order.</p>
      <p>Please do not return items without contacting us first, so we can confirm the correct return address and process for your order.</p>
      <SupportLine supportEmail={t.supportEmail} />
    </Page>
  );
}

export function PrivacyPage() {
  const t = useTrust();
  return (
    <Page eyebrow="// Info" title="Privacy">
      <p>{t.brand} collects the information needed to run the store: contact and delivery details for orders, email addresses for drop alerts and rewards where you provide them, and basic usage events that help us understand how the site is used.</p>
      <p>Payments are processed by our payment provider; we do not store your full card details. Order and delivery information is shared with the suppliers and carriers needed to fulfil your order.</p>
      <p>We do not sell your personal information. You can ask us what information we hold about you, or ask us to correct or delete it where the law allows.</p>
      <SupportLine supportEmail={t.supportEmail} />
    </Page>
  );
}

export function TermsPage() {
  const t = useTrust();
  return (
    <Page eyebrow="// Info" title="Terms">
      <p>Prices, shipping, discounts, and any tax are confirmed at checkout before you pay. An order is confirmed once payment is accepted and you receive an order confirmation.</p>
      <p>Product images and descriptions are provided to help you choose; minor colour variation can occur between screens and printed garments. Sizes are shown on each product page.</p>
      <p>Nothing in these terms limits your rights under Australian Consumer Law, including for faulty, damaged, or misdescribed goods. See our <Link className="text-accent underline" to="/returns">returns page</Link> for how to contact us.</p>
      <p>Rewards, discount codes, and promotions apply only as stated at checkout and may be changed or withdrawn before an order is placed.</p>
      <SupportLine supportEmail={t.supportEmail} />
    </Page>
  );
}

export function ContactPage() {
  const t = useTrust();
  return (
    <Page eyebrow="// Info" title="Contact">
      <p>For order questions, include your order number so we can find your order quickly.</p>
      <SupportLine supportEmail={t.supportEmail} />
      <p>For shipping and returns information, see <Link className="text-accent underline" to="/shipping">shipping</Link> and <Link className="text-accent underline" to="/returns">returns</Link>.</p>
    </Page>
  );
}
