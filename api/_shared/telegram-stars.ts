export type StarsOffer = { id: string; title: string; description: string; credits: number; premiumDays: number; priceXtr: number };
export type StarsConfig = { enabled: boolean; offers: StarsOffer[] };
const posInt = (v: string | undefined) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
export function starsConfig(env: Record<string,string|undefined>): StarsConfig {
  const offers: StarsOffer[] = [];
  const cp = posInt(env.TELEGRAM_STARS_CREDITS_PRICE_XTR), ca = posInt(env.TELEGRAM_STARS_CREDITS_AMOUNT);
  if (cp && ca) offers.push({id:"credits",title:"Créditos IA AiTor",description:`${ca} créditos IA para usar en @Alien69Bot`,credits:ca,premiumDays:0,priceXtr:cp});
  const pp = posInt(env.TELEGRAM_STARS_PREMIUM_PRICE_XTR), pd = posInt(env.TELEGRAM_STARS_PREMIUM_DAYS);
  if (pp && pd) offers.push({id:"premium",title:"Acceso premium AiTor",description:`Acceso IA premium en @Alien69Bot durante ${pd} días`,credits:0,premiumDays:pd,priceXtr:pp});
  return { enabled: env.TELEGRAM_STARS_ENABLED === "true" && offers.length > 0, offers };
}
export const offerById = (c: StarsConfig, id: string) => c.offers.find(o=>o.id===id) ?? null;
export function invoicePayload(offer: StarsOffer, telegramUserId: number) {
  return { title: offer.title, description: offer.description, payload: `aitor-stars:v2:${offer.id}:${telegramUserId}:${offer.priceXtr}:${offer.credits}:${offer.premiumDays}`, currency: "XTR", prices: [{label: offer.title, amount: offer.priceXtr}] };
}
export function parsePayload(payload: unknown): {offerId:string; telegramUserId:number; terms?: {priceXtr:number; credits:number; premiumDays:number}} | null {
  if (typeof payload !== "string") return null;
  // v2 fija los términos aceptados en la factura: un cambio de precio o de
  // cantidad posterior no puede rechazar ni recortar una entrega ya pagada
  // cuando Telegram reintenta el webhook.
  const v2 = /^aitor-stars:v2:(credits|premium):([1-9]\d*):([1-9]\d*):(\d+):(\d+)$/.exec(payload);
  if (v2) return {offerId:v2[1], telegramUserId:Number(v2[2]), terms:{priceXtr:Number(v2[3]), credits:Number(v2[4]), premiumDays:Number(v2[5])}};
  const m = /^aitor-stars:v1:(credits|premium):([1-9]\d*)$/.exec(payload);
  return m ? {offerId:m[1], telegramUserId:Number(m[2])} : null;
}
export function validatePreCheckout(c: StarsConfig, q: any): {ok:true; offer:StarsOffer} | {ok:false; error:string} {
  if (!c.enabled) return {ok:false,error:"Pagos Stars no activados"};
  const p = parsePayload(q?.invoice_payload); if (!p) return {ok:false,error:"Oferta no reconocida"};
  const offer = offerById(c,p.offerId); if (!offer) return {ok:false,error:"Oferta no disponible"};
  if (q?.from?.id !== p.telegramUserId) return {ok:false,error:"Usuario no coincide"};
  if (q?.currency !== "XTR" || q?.total_amount !== offer.priceXtr) return {ok:false,error:"Importe no coincide"};
  return {ok:true,offer};
}
export function parseSuccessfulPayment(c: StarsConfig, message: any) {
  const pay = message?.successful_payment; const p = parsePayload(pay?.invoice_payload);
  if (!p || pay?.currency !== "XTR" || !pay?.telegram_payment_charge_id) return null;
  const current = offerById(c,p.offerId);
  const offer = p.terms
    ? { id:p.offerId, title:current?.title ?? p.offerId, description:current?.description ?? "", credits:p.terms.credits, premiumDays:p.terms.premiumDays, priceXtr:p.terms.priceXtr }
    : current;
  if (!offer || pay.total_amount !== offer.priceXtr || message?.from?.id !== p.telegramUserId) return null;
  return { offer, telegramUserId:p.telegramUserId, chargeId:String(pay.telegram_payment_charge_id), providerChargeId: pay.provider_payment_charge_id ? String(pay.provider_payment_charge_id) : null, totalXtr:pay.total_amount };
}
