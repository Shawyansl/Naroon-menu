import { patchCustomerNotification } from "@/server/customer-api";
import type { ApiRequest, RouteContext } from "@/server/api";
export const runtime = "nodejs";
export async function PATCH(request: ApiRequest, context: RouteContext) {
  const { id } = await context.params;
  return patchCustomerNotification(id)(request);
}
