/** Server-side pricing rules. The client never decides the price. */

export const PRICING_METHODS = ['per_unit', 'per_thousand', 'per_order'];
export const MAX_QUANTITY = 10_000_000;
export const MAX_TOTAL_CENTS = 100_000_000_00; // 1,000,000 EGP safety ceiling

export class PricingError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.status = 400;
  }
}

export function parseQuantity(value) {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^\d{1,9}$/.test(value.trim())) return Number(value.trim());
  return NaN;
}

/**
 * Computes the order total in piasters for a product and a quantity.
 * - per_unit:      price for each 1 unit      -> unitPrice * quantity
 * - per_thousand:  price for each 1000 units  -> unitPrice * quantity / 1000
 * - per_order:     flat price for the order   -> unitPrice (quantity must be 1)
 */
export function computeTotalCents(product, rawQuantity) {
  const quantity = parseQuantity(rawQuantity);
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new PricingError('invalid_quantity', 'الكمية يجب أن تكون رقماً صحيحاً أكبر من صفر');
  }
  if (quantity > MAX_QUANTITY) {
    throw new PricingError('quantity_too_large', `أقصى كمية هي ${MAX_QUANTITY.toLocaleString('en-US')}`);
  }
  const min = Number.isInteger(product.minQuantity) && product.minQuantity > 0 ? product.minQuantity : 1;
  const max = Number.isInteger(product.maxQuantity) && product.maxQuantity > 0 ? product.maxQuantity : MAX_QUANTITY;
  if (quantity < min) {
    throw new PricingError('quantity_too_small', `أقل كمية لهذا المنتج هي ${min.toLocaleString('en-US')}`);
  }
  if (quantity > max) {
    throw new PricingError('quantity_too_large', `أقصى كمية لهذا المنتج هي ${max.toLocaleString('en-US')}`);
  }
  const unitPriceCents = Number(product.unitPriceCents);
  if (!Number.isInteger(unitPriceCents) || unitPriceCents < 0) {
    throw new PricingError('invalid_product_price', 'سعر المنتج غير صالح');
  }

  let totalCents;
  switch (product.pricingMethod) {
    case 'per_unit':
      totalCents = unitPriceCents * quantity;
      break;
    case 'per_thousand':
      totalCents = Math.round((unitPriceCents * quantity) / 1000);
      break;
    case 'per_order':
      if (quantity !== 1) {
        throw new PricingError('quantity_must_be_one', 'هذا المنتج يُطلب بكمية 1 فقط (سعر ثابت للطلب)');
      }
      totalCents = unitPriceCents;
      break;
    default:
      throw new PricingError('invalid_pricing_method', 'طريقة التسعير غير مدعومة');
  }

  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
    throw new PricingError('invalid_total', 'إجمالي الطلب غير صالح');
  }
  if (totalCents > MAX_TOTAL_CENTS) {
    throw new PricingError('total_too_large', 'إجمالي الطلب أكبر من الحد المسموح');
  }
  return { quantity, totalCents };
}
