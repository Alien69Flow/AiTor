import {describe,expect,it} from "vitest";
import {starsConfig,invoicePayload,validatePreCheckout,parseSuccessfulPayment} from "./telegram-stars.js";

// Precios aprobados por Aitor el 2026-12-27.
const env={TELEGRAM_STARS_ENABLED:"true",TELEGRAM_STARS_CREDITS_PRICE_XTR:"50",TELEGRAM_STARS_CREDITS_AMOUNT:"100",TELEGRAM_STARS_PREMIUM_PRICE_XTR:"500",TELEGRAM_STARS_PREMIUM_DAYS:"30"};

describe("Telegram Stars",()=>{
 it("configura las ofertas aprobadas y sigue apagado sin flag",()=>{
  const c=starsConfig(env);
  expect(c.enabled).toBe(true);
  expect(c.offers).toEqual([
   {id:"credits",title:"Créditos IA AiTor",description:"100 créditos IA para usar en @Alien69Bot",credits:100,premiumDays:0,priceXtr:50},
   {id:"premium",title:"Acceso premium AiTor",description:"Acceso IA premium en @Alien69Bot durante 30 días",credits:0,premiumDays:30,priceXtr:500},
  ]);
  expect(starsConfig({}).enabled).toBe(false);
  expect(starsConfig({...env,TELEGRAM_STARS_ENABLED:"false"}).enabled).toBe(false);
 });
 it("factura XTR sin proveedor",()=>{
  const c=starsConfig(env);
  const credits=invoicePayload(c.offers[0],42);
  const premium=invoicePayload(c.offers[1],42);
  expect(credits.currency).toBe("XTR");
  expect(credits.prices).toEqual([{label:"Créditos IA AiTor",amount:50}]);
  expect(premium.prices).toEqual([{label:"Acceso premium AiTor",amount:500}]);
  expect(credits).not.toHaveProperty("provider_token");
  expect(premium).not.toHaveProperty("provider_token");
 });
 it("pre-checkout valida usuario e importe aprobado",()=>{
  const c=starsConfig(env);
  const q={from:{id:42},currency:"XTR",total_amount:50,invoice_payload:"aitor-stars:v1:credits:42"};
  expect(validatePreCheckout(c,q).ok).toBe(true);
  expect(validatePreCheckout(c,{...q,total_amount:100}).ok).toBe(false);
  expect(validatePreCheckout(c,{...q,from:{id:7}}).ok).toBe(false);
 });
 it("successful_payment exige XTR, importe aprobado y charge id",()=>{
  const c=starsConfig(env);
  const m={from:{id:42},successful_payment:{currency:"XTR",total_amount:500,invoice_payload:"aitor-stars:v1:premium:42",telegram_payment_charge_id:"ch_1"}};
  expect(parseSuccessfulPayment(c,m)?.offer.premiumDays).toBe(30);
  expect(parseSuccessfulPayment(c,{...m,successful_payment:{...m.successful_payment,total_amount:250}})).toBeNull();
  expect(parseSuccessfulPayment(c,{...m,successful_payment:{...m.successful_payment,currency:"EUR"}})).toBeNull();
 });
 it("reintento tras cambio de precio entrega los términos aceptados",()=>{
  const changed=starsConfig({...env,TELEGRAM_STARS_CREDITS_PRICE_XTR:"80",TELEGRAM_STARS_CREDITS_AMOUNT:"200"});
  const m={from:{id:42},successful_payment:{currency:"XTR",total_amount:50,invoice_payload:"aitor-stars:v2:credits:42:50:100:0",telegram_payment_charge_id:"ch_2"}};
  const parsed=parseSuccessfulPayment(changed,m);
  expect(parsed?.offer.priceXtr).toBe(50);
  expect(parsed?.offer.credits).toBe(100);
 });
});
