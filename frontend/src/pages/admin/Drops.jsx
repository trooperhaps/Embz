import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { adminApi } from "@/lib/api";
import { PageTitle } from "@/components/admin/kit";
import { DropPlanner } from "@/components/admin/DropPlanner";
import { LookbookStudio } from "@/components/admin/LookbookStudio";

export default function Drops() {
  const [params] = useSearchParams();
  const [products, setProducts] = useState([]);
  const [lbReq, setLbReq] = useState(null);
  useEffect(() => { adminApi.get("/products").then((r) => setProducts(r.data)); }, []);
  const prefill = useMemo(() => (params.get("products") || "").split(",").filter(Boolean), [params]);
  return (
    <div data-testid="admin-drops-page">
      <PageTitle eyebrow="// Launch control" title="Drops & Lookbooks" />
      <div className="grid gap-6 xl:grid-cols-2">
        <DropPlanner products={products} prefill={prefill} onLookbook={(d) => setLbReq({ product_ids: d.product_ids, title: d.name, drop_id: d.id })} />
        <LookbookStudio products={products} request={lbReq} setRequest={setLbReq} />
      </div>
    </div>
  );
}
