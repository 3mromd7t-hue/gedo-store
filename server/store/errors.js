/** Errors thrown by the data layer. `code` is stable API-friendly, `message` is Arabic UI-ready. */
export class StoreError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
    this.status = status;
  }
}

export const ORDER_STATUSES = ['pending', 'processing', 'completed', 'cancelled'];
export const DEPOSIT_STATUSES = ['pending', 'approved', 'rejected'];
export const USER_STATUSES = ['pending', 'active', 'rejected', 'disabled'];
