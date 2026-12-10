/** Credential-bearing requests are restricted to fixed provider origins and API roots.
 * Arbitrary website URLs must use the DNS-pinned public website transport instead.
 * No redirects, automatic retries or forwarding credentials to another origin.
 */
const roots={
 metaGraph:{origin:'https://graph.facebook.com',path:'/v21.0/',exact:false},
 googlePlaces:{origin:'https://maps.googleapis.com',path:'/maps/api/place/details/json',exact:true},
 telegram:{origin:'https://api.telegram.org',path:'/bot',exact:false},
 serpAccount:{origin:'https://serpapi.com',path:'/account',exact:true},
 dataForSeo:{origin:'https://api.dataforseo.com',path:'/v3/',exact:false},
 googleOAuth:{origin:'https://oauth2.googleapis.com',path:'/token',exact:true},
 googleCalendar:{origin:'https://www.googleapis.com',path:'/calendar/v3/',exact:false},
 googleBusinessAccounts:{origin:'https://mybusinessaccountmanagement.googleapis.com',path:'/v1/accounts/',exact:false},
 googleBusinessLocations:{origin:'https://mybusinessbusinessinformation.googleapis.com',path:'/v1/accounts/',exact:false},
} as const;
export type FixedProvider=keyof typeof roots;
export async function fixedProviderRequest(provider:FixedProvider,value:string|URL,options:RequestInit,transport:typeof fetch=fetch):Promise<Response>{
 const root=roots[provider];let url:URL;
 try{url=new URL(value);}catch{throw new Error('PROVIDER_URL_REFUSED');}
 if(!root||url.origin!==root.origin||url.username||url.password||url.hash||
    (root.exact?url.pathname!==root.path:!url.pathname.startsWith(root.path)))throw new Error('PROVIDER_URL_REFUSED');
 if(options.signal?.aborted)throw new Error('PROVIDER_REQUEST_CANCELLED');
 const response=await transport(value,{...options,redirect:'error',signal:options.signal??AbortSignal.timeout(6000)});
 if(response.redirected||response.status>=300&&response.status<400){
  await response.body?.cancel().catch(()=>{});throw new Error('PROVIDER_REDIRECT_REFUSED');
 }
 return response;
}
