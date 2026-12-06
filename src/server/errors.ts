import type { ApiErrorCode } from "../lib/contracts";
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: ApiErrorCode,
    message: string,
    public retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
export const invalid = (message = "اطلاعات ارسالی معتبر نیست.") =>
  new ApiError(400, "VALIDATION_ERROR", message);
export const missing = () => new ApiError(404, "NOT_FOUND", "مورد درخواستی پیدا نشد.");
export const conflict = (message: string) => new ApiError(409, "CONFLICT", message);
