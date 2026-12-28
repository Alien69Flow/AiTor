import { supabase, authClient } from '@/integrations/supabase/client';
const names = new Set(["air-traffic", "crypto-feed", "crypto-price", "crypto-signals", "firecrawl-osint", "firecrawl-search", "globe-feeds", "marine-traffic", "noaa-space-weather", "openweather", "osint-aggregator", "verify-crypto-payment", "verify-dao-holdings", "wallet-auth", "weather-grid", "web3-recipient"]);
export async function invokeService<T = any>(name: string, options: {body?: (unknown) | undefined; headers?: (Record<string,string>) | undefined} = {}, identity = false): Promise<{data: T | null; error: {message: string; context?: (Response) | undefined} | null}> {
 if (!names.has(name)) return (identity ? authClient : supabase).functions.invoke<T>(name, { ...(options.body != null ? {body: options.body} : {}), ...(options.headers ? {headers: options.headers} : {}) });
 try {
  const headers = new Headers(options.headers); headers.set('Content-Type','application/json');
  if(identity || name === "verify-crypto-payment" || name === "verify-dao-holdings") {const {data:{session}}=await authClient.auth.getSession(); if(session) headers.set('Authorization',`Bearer ${session.access_token}`);}
  const response=await fetch(`/api/services/${name}`,{method:'POST',headers,body:JSON.stringify(options.body ?? {})});
  if(!response.ok) return {data:null,error:{message:`Servicio ${name}: HTTP ${response.status}`,context:response}};
  return {data:await response.json() as T,error:null};
 } catch(error) {return {data:null,error:{message:error instanceof Error?error.message:'Error de red'}};}
}
