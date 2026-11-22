/**
 * Demo knowledge base: 12 core policy documents + 48 generated "related articles".
 * The related articles exist so that top_k=40 (incident 2) really does pull in ~40 documents
 * and inflate the prompt.
 */
export interface KbDoc {
  id: string;
  title: string;
  text: string;
}

const CORE: KbDoc[] = [
  {
    id: 'refund-policy',
    title: 'Refund policy',
    text: 'Customers can request a full refund within 30 days of delivery. Refunds are issued to the original payment method within 5 to 7 business days after the returned item is received. After 30 days, refunds are not available, but store credit may be offered for unused items in original packaging. Final-sale items are not eligible for a refund.',
  },
  {
    id: 'returns-process',
    title: 'How to return an item',
    text: 'To return an item, open your order in your account, choose Return item, and print the prepaid return label. Pack the item in its original packaging and drop it at any partner carrier location within 30 days of delivery. You will receive an email when the return is received and inspected.',
  },
  {
    id: 'shipping-times',
    title: 'Shipping times',
    text: 'Standard shipping takes 3 to 5 business days. Express shipping takes 1 to 2 business days and costs 12 dollars. Orders placed before 2 pm ship the same business day. Shipping times may be longer during holidays and sales events.',
  },
  {
    id: 'international-shipping',
    title: 'International shipping',
    text: 'We ship to more than 40 countries, including the United Arab Emirates, Saudi Arabia, India and the United Kingdom. International shipping takes 7 to 14 business days. Customs duties and import taxes are paid by the customer at delivery unless the order was placed with duties prepaid.',
  },
  {
    id: 'order-tracking',
    title: 'Tracking your order',
    text: 'Every shipped order has a tracking number, sent by email and shown in your account under Orders. Tracking updates can take up to 24 hours to appear after the shipping label is created. For questions about a specific order, share the order number with support.',
  },
  {
    id: 'cancellations',
    title: 'Cancelling an order',
    text: 'Orders can be cancelled free of charge until they are packed, usually within 1 hour of purchase. After an order is packed it cannot be cancelled, but it can be returned after delivery under the refund policy.',
  },
  {
    id: 'damaged-items',
    title: 'Damaged or defective items',
    text: 'If an item arrives damaged or defective, contact support within 7 days of delivery with photos of the item and packaging. We will send a free replacement or issue a full refund, including original shipping costs.',
  },
  {
    id: 'warranty',
    title: 'Warranty',
    text: 'Electronics come with a 1 year limited warranty that covers manufacturing defects. The warranty does not cover accidental damage, water damage or normal wear. Warranty claims require the order number and a description of the problem.',
  },
  {
    id: 'payment-methods',
    title: 'Payment methods',
    text: 'We accept Visa, Mastercard, American Express, Apple Pay, Google Pay and gift cards. Cash on delivery is available in the United Arab Emirates and Saudi Arabia for orders under 2,000 dirhams.',
  },
  {
    id: 'price-match',
    title: 'Price match',
    text: 'If you find a lower price on an identical item from an authorised retailer within 14 days of purchase, we will refund the difference. Price match does not apply to marketplace sellers, clearance or flash sales.',
  },
  {
    id: 'gift-cards',
    title: 'Gift cards',
    text: 'Gift cards never expire and can be used for any purchase on the store. Gift cards cannot be exchanged for cash. Refunds for orders paid with a gift card are returned to a new gift card.',
  },
  {
    id: 'account-security',
    title: 'Account security',
    text: 'Support will never ask for your password or full card number. Enable two-factor authentication in account settings. If you notice an order you did not place, contact support immediately so we can secure your account.',
  },
];

const CATEGORIES = [
  'electronics', 'home appliances', 'furniture', 'fashion', 'shoes', 'beauty',
  'toys', 'sports equipment', 'books', 'groceries', 'jewellery', 'garden tools',
];

const TOPICS = [
  {
    key: 'refunds',
    title: (c: string) => `Refunds and returns for ${c}`,
    text: (c: string) =>
      `Related article. This article explains how refund, return and exchange rules apply to ${c} orders. ` +
      `The standard refund policy applies to ${c}: customers can request a refund within the return window after delivery. ` +
      `Items must be unused and returned in original packaging with all accessories, manuals and tags. ` +
      `Some ${c} items are marked final sale on the product page and cannot be refunded. ` +
      `Opened hygiene-sensitive ${c} items may only be exchanged if defective. Refunds for ${c} orders are issued after inspection ` +
      `and normally reach the original payment method within several business days. Customers who paid with a gift card receive the refund on a new gift card. ` +
      `For damaged ${c} deliveries, see the damaged items article. For order-specific questions about ${c}, share the order number with support.`,
  },
  {
    key: 'shipping',
    title: (c: string) => `Shipping and delivery for ${c}`,
    text: (c: string) =>
      `Related article. This article explains shipping, delivery and tracking for ${c} orders. ` +
      `Most ${c} orders ship with standard or express shipping. Large or heavy ${c} items may ship separately and may need a delivery appointment. ` +
      `Tracking numbers for ${c} shipments are sent by email and shown in the account under Orders. International delivery of ${c} may be subject to customs duties, import taxes and local restrictions. ` +
      `Delivery estimates for ${c} can be longer during holidays and sale events. If a ${c} order has not arrived within the expected window, contact support with the order number so we can investigate with the carrier.`,
  },
  {
    key: 'warranty',
    title: (c: string) => `Warranty, damage and support for ${c}`,
    text: (c: string) =>
      `Related article. This article explains warranty coverage, damaged deliveries and after-sales support for ${c}. ` +
      `If a ${c} item arrives damaged or defective, report it within the reporting window with photos of the item and the packaging. ` +
      `Eligible ${c} items may be covered by a limited manufacturer warranty for manufacturing defects, which does not cover accidental damage or normal wear. ` +
      `Replacement, repair or refund options for ${c} depend on stock and the result of the inspection. Keep the order number and proof of purchase for every ${c} warranty claim, ` +
      `and contact support for help with refunds, returns and order questions.`,
  },
  {
    key: 'payments',
    title: (c: string) => `Payments, price match and cancellations for ${c}`,
    text: (c: string) =>
      `Related article. This article explains payment, price match and cancellation rules for ${c} orders. ` +
      `All standard payment methods are accepted for ${c}, including cards, wallets and gift cards. Price match may apply to identical ${c} items from authorised retailers, ` +
      `but not to clearance or flash sales. ${c} orders can be cancelled before they are packed; after that, the refund and return policy applies after delivery. ` +
      `Refunds for cancelled ${c} orders go back to the original payment method.`,
  },
];

const RELATED: KbDoc[] = CATEGORIES.flatMap((category) =>
  TOPICS.map((topic) => ({
    id: `${topic.key}-${category.replace(/\s+/g, '-')}`,
    title: topic.title(category),
    text: topic.text(category),
  })),
);

export const KNOWLEDGE_BASE: KbDoc[] = [...CORE, ...RELATED];
