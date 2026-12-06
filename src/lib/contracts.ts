/** Shared browser/server DTOs. Money is an integer in toman; dates are ISO 8601 UTC. */
export type Toman = number;
export type ISODateTime = string;
export type OrderStatus =
  "pending" | "preparing" | "ready" | "out_for_delivery" | "delivered" | "rejected" | "cancelled";
export type FulfillmentType = "dine_in" | "pickup" | "delivery";
export const FULFILLMENT_LABELS: Record<FulfillmentType, string> = {
  dine_in: "سرو در رستوران",
  pickup: "بیرون‌بر",
  delivery: "ارسال با پیک",
};
export type PaymentStatus = "unpaid" | "paid";
export type StaffRole = "owner" | "cashier";

export const ORDER_STATUSES: readonly OrderStatus[] = [
  "pending",
  "preparing",
  "ready",
  "out_for_delivery",
  "delivered",
  "rejected",
  "cancelled",
];

/** Server must enforce these transitions as well as expectedVersion. */
export const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  pending: ["preparing", "rejected", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["out_for_delivery", "delivered", "cancelled"],
  out_for_delivery: ["delivered", "cancelled"],
  delivered: [],
  rejected: [],
  cancelled: [],
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: "در انتظار تأیید",
  preparing: "در حال آماده‌سازی",
  ready: "آمادهٔ تحویل",
  out_for_delivery: "تحویل به پیک",
  delivered: "تحویل‌شده",
  rejected: "ردشده",
  cancelled: "لغوشده",
};

export interface RestaurantInfo {
  name: string;
  description: string;
  address: string;
  phone: string;
  currency: "TOMAN";
  deliveryFee: Toman;
}
export interface UpdateRestaurantRequest {
  deliveryFee: Toman;
}
export interface RestaurantResponse {
  restaurant: RestaurantInfo;
}

export interface MenuCategory {
  id: string;
  name: string;
  description: string;
  sortOrder: number;
}

export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  price: Toman;
  imageUrl: string;
  isAvailable: boolean;
  tags: string[];
  sortOrder: number;
}

export interface RestaurantTable {
  id: string;
  name: string;
  sortOrder: number;
}

/** GET /api/menu; only active categories/items/tables, including sold-out items. */
export interface MenuResponse {
  restaurant: RestaurantInfo;
  categories: MenuCategory[];
  items: MenuItem[];
  tables: RestaurantTable[];
}

export interface CreateOrderItem {
  itemId: string;
  quantity: number;
  /** Quoted price, not trusted as the actual price. A mismatch returns PRICE_CHANGED. */
  expectedUnitPrice: Toman;
}

/** POST /api/orders, with Idempotency-Key UUID header. */
export interface CreateOrderRequest {
  /** Omitted by legacy clients means dine_in. */
  fulfillmentType?: FulfillmentType;
  tableId?: string;
  deliveryAddress?: string;
  /** Required for delivery; a changed fee returns PRICE_CHANGED. */
  expectedDeliveryFee?: Toman;
  items: CreateOrderItem[];
  note?: string;
}

export interface OrderLine {
  itemId: string;
  name: string;
  unitPrice: Toman;
  quantity: number;
  lineTotal: Toman;
}

/** No guest session identifier or credentials are ever returned in an order DTO. */
export interface OrderReceipt {
  id: string;
  orderNumber: string;
  fulfillmentType: FulfillmentType;
  tableId: string | null;
  tableName: string;
  deliveryAddress: string | null;
  customerPhone: string | null;
  deliveryFee: Toman;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  items: OrderLine[];
  subtotal: Toman;
  total: Toman;
  note: string;
  statusReason: string | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  paidAt: ISODateTime | null;
  version: number;
}

/** POST /api/orders (201, or 200 replay) and GET /api/orders/:id (200). */
export interface OrderResponse {
  order: OrderReceipt;
}

export interface StaffUser {
  id: string;
  username: string;
  displayName: string;
  role: StaffRole;
  isActive: boolean;
}

export interface LoginRequest {
  username: string;
  password: string;
}
export interface LoginResponse {
  user: StaffUser;
}
/** GET /api/auth/me returns 200 with null when signed out. */
export interface SessionResponse {
  user: StaffUser | null;
}

export interface OrderEvent {
  id: string;
  actorName: string;
  type: "created" | "status_changed" | "payment_recorded";
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  reason: string | null;
  createdAt: ISODateTime;
}

export interface AdminOrder extends OrderReceipt {
  history: OrderEvent[];
}
export interface AdminOrderResponse {
  order: AdminOrder;
}

/** GET /api/admin/orders?status=pending&limit=50&cursor=...; newest first. */
export interface AdminOrdersResponse {
  orders: AdminOrder[];
  nextCursor: string | null;
}

/** PATCH /api/admin/orders/:id; one operation per request. */
export type UpdateOrderRequest =
  | { action: "status"; status: OrderStatus; expectedVersion: number; reason?: string }
  | { action: "payment"; paymentStatus: "paid"; expectedVersion: number };

export interface AdminCategory extends MenuCategory {
  isActive: boolean;
}
export interface AdminMenuItem extends MenuItem {
  isActive: boolean;
}
export interface AdminTable extends RestaurantTable {
  isActive: boolean;
}
export interface AdminMenuResponse {
  restaurant: RestaurantInfo;
  categories: AdminCategory[];
  items: AdminMenuItem[];
  tables: AdminTable[];
}

export interface CreateCategoryRequest {
  name: string;
  description?: string;
  sortOrder?: number;
  isActive?: boolean;
}
export type UpdateCategoryRequest = Partial<CreateCategoryRequest>;
export interface CategoryResponse {
  category: AdminCategory;
}

export interface CreateMenuItemRequest {
  categoryId: string;
  name: string;
  description: string;
  price: Toman;
  imageUrl: string;
  isAvailable?: boolean;
  isActive?: boolean;
  tags?: string[];
  sortOrder?: number;
}
export type UpdateMenuItemRequest = Partial<CreateMenuItemRequest>;
export interface MenuItemResponse {
  item: AdminMenuItem;
}

export interface CreateTableRequest {
  name: string;
  sortOrder?: number;
  isActive?: boolean;
}
export type UpdateTableRequest = Partial<CreateTableRequest>;
export interface TableResponse {
  table: AdminTable;
}

export interface StaffUsersResponse {
  users: StaffUser[];
}
export interface CreateStaffUserRequest {
  username: string;
  displayName: string;
  password: string;
  role: StaffRole;
}
export interface UpdateStaffUserRequest {
  displayName?: string;
  password?: string;
  role?: StaffRole;
  isActive?: boolean;
}
export interface StaffUserResponse {
  user: StaffUser;
}

export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "PRICE_CHANGED"
  | "ITEM_UNAVAILABLE"
  | "TABLE_UNAVAILABLE"
  | "IDEMPOTENCY_CONFLICT"
  | "VERSION_CONFLICT"
  | "INVALID_TRANSITION"
  | "CUSTOMER_AUTH_REQUIRED"
  | "INVALID_OTP"
  | "OTP_EXPIRED"
  | "SMS_UNAVAILABLE"
  | "CONFLICT"
  | "INTERNAL_ERROR";

export interface ApiErrorResponse {
  error: { code: ApiErrorCode; message: string; requestId: string };
}

/** Customer identity is separate from staff identity and never grants admin access. */
export interface CustomerUser {
  id: string;
  phone: string;
  createdAt: ISODateTime;
}
export interface CustomerSessionResponse {
  customer: CustomerUser | null;
}
export interface RequestOtpRequest {
  phone: string;
}
export interface OtpChallengeResponse {
  challengeId: string;
  expiresAt: ISODateTime;
  resendAt: ISODateTime;
  /** Local delivery writes an ignored development outbox; no SMS is actually sent. */
  delivery: "local" | "sms";
}
export interface VerifyOtpRequest {
  challengeId: string;
  code: string;
}
export interface CustomerOrdersResponse {
  orders: OrderReceipt[];
  nextCursor: string | null;
}
export interface CustomerNotification {
  id: string;
  orderId: string;
  orderNumber: string;
  status: OrderStatus;
  message: string;
  reason: string | null;
  createdAt: ISODateTime;
  readAt: ISODateTime | null;
}
export interface CustomerNotificationsResponse {
  notifications: CustomerNotification[];
  unreadCount: number;
}
/** POST /api/admin/uploads, multipart/form-data with a single field named file. */
export interface ImageUploadResponse {
  imageUrl: string;
  width: number;
  height: number;
}
