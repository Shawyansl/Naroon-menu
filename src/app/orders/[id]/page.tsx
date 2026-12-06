import { OrderReceiptView } from "@/components/order-receipt";
export const metadata = { title: "رسید سفارش" };
export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OrderReceiptView id={id} />;
}
