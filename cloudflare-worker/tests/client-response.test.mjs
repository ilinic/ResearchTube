
import { expect, test } from "vitest";
import { classifyRedirects, clientResponseProfile, ensureCompatibleResult } from "../src/client-response.ts";

test("ChatGPT registration callback patterns opt into structured formatting",()=>{
 for(const redirect of ["https://chatgpt.com/connector_platform_oauth_redirect","https://chatgpt.com/connector/oauth/callback_123","https://chat.openai.com/connector_platform_oauth_redirect"]){
  expect(classifyRedirects(JSON.stringify([redirect]))).toEqual({family:"chatgpt",responseMode:"structured"});
 }
});
test("Google, unknown, malformed and mixed metadata use compatible formatting",()=>{
 expect(classifyRedirects(["https://oauth-redirect.googleusercontent.com/callback"])).toEqual({family:"google",responseMode:"compatible"});
 for(const redirects of [null,"invalid",[],["https://chatgpt.com.evil.test/connector_platform_oauth_redirect"],["https://chatgpt.com/other"],["https://chatgpt.com/connector_platform_oauth_redirect","https://example.test/callback"],["http://chatgpt.com/connector_platform_oauth_redirect"]]){
  expect(classifyRedirects(redirects).responseMode).toBe("compatible");
 }
});
test("profiles are keyed by OAuth client, cache successful lookup and fail compatible",async()=>{
 let queries=0;
 const env={DB:{prepare:()=>({bind:id=>({first:async()=>{
   queries++;
   if(id==="rt-test-failure")throw Error("database offline");
   return {redirectUris:JSON.stringify([id==="rt-test-chatgpt"?"https://chatgpt.com/connector_platform_oauth_redirect":"https://example.test/callback"])};
 }})})}};
 expect((await clientResponseProfile(env,"rt-test-chatgpt")).responseMode).toBe("structured");
 expect((await clientResponseProfile(env,"rt-test-gemini")).responseMode).toBe("compatible");
 expect((await clientResponseProfile(env,"rt-test-chatgpt")).responseMode).toBe("structured");
 expect(queries).toBe(2);
 expect((await clientResponseProfile(env,"rt-test-failure")).responseMode).toBe("compatible");
 expect((await clientResponseProfile(env,null)).responseMode).toBe("compatible");
});
test("restore full JSON for old extension without changing other blocks",()=>{
 const data={text:"example",items:[1,2]};
 const original={structuredContent:data,content:[{type:"text",text:"Result in structuredContent."},{type:"text",text:"independent"}],_meta:{private:"not copied"}};
 const output=ensureCompatibleResult(original);
 expect(output.content).toEqual([{type:"text",text:"independent"},{type:"text",text:JSON.stringify(data)}]);
 expect(output._meta).toEqual(original._meta);
 expect(ensureCompatibleResult(output)).toBe(output);
 expect(original.content[0].text).toBe("Result in structuredContent.");
});
