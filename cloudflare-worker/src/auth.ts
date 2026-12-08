import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from "better-auth";
import { createAuthEndpoint } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import { getOAuthProviderApi, oauthProvider, type OAuthOptions, type Scope, type ActiveAccessTokenPayload } from "@better-auth/oauth-provider";
import { z } from "zod";
import { bearer, extensionOrigins, origin, PublicError, type Env } from "./types";

export const MCP_SCOPE = "researchtube:use";
// Long-lived user-authorized connection; keep one-time OAuth codes short.
export const ACCESS_TOKEN_TTL = 10 * 365 * 24 * 60 * 60;
export const REFRESH_TOKEN_TTL = ACCESS_TOKEN_TTL;
export const MCP_AUTH_SCOPES = [MCP_SCOPE, "offline_access"];

// Reuse one configuration for schema generation, authorization and verification.
export function authOptions(env: Env): BetterAuthOptions {
  const base = origin(env);
  if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) throw new Error("Set BETTER_AUTH_SECRET to at least 32 random characters.");
  const oauth: OAuthOptions<Scope[]> = {
    loginPage: "/sign-in", consentPage: "/consent",
    scopes: ["openid", "profile", "email", "offline_access", MCP_SCOPE],
    resources: [{ identifier: base, allowedScopes: [MCP_SCOPE, "openid", "profile", "email", "offline_access"], accessTokenTtl: ACCESS_TOKEN_TTL, refreshTokenTtl: REFRESH_TOKEN_TTL }],
    clientRegistrationDefaultResources: [base],
    grantTypes: ["authorization_code", "refresh_token"],
    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    // Only pre-registered exact redirect URIs are accepted; no wildcard relaxation.
    clientPrivileges: () => false,
    resourcePrivileges: () => false,
    accessTokenExpiresIn: ACCESS_TOKEN_TTL,
    refreshTokenExpiresIn: REFRESH_TOKEN_TTL
  };
  return {
    appName: "ResearchTube", baseURL: base, basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET, database: env.DB,
    trustedOrigins: [base, ...extensionOrigins(env)],
    emailAndPassword: { enabled: false },
    account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
    // Migrations and CI validate the schema. The library's automatic schema
    // probe is fire-and-forget and must not escape a Workers request lifetime.
    advanced: { database: { generateId: () => crypto.randomUUID(), validateSchema: false }, ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    logger: { disabled: true },
    rateLimit: { enabled: true, storage: "database" as const, window: 60, max: 60 },
    socialProviders: {
      ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { google: {
        clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET
      } } : {}),
      ...(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET ? { microsoft: {
        clientId: env.MICROSOFT_CLIENT_ID, clientSecret: env.MICROSOFT_CLIENT_SECRET, tenantId: "common"
      } } : {})
    },
    plugins: [jwt({ jwt: { issuer: `${base}/api/auth` } }), oauthProvider(oauth), {
      id: "researchtube-token-verification",
      endpoints: {
        verifyResearchTubeToken: createAuthEndpoint("/researchtube-verify", {
          method: "POST", body: z.object({ token: z.string().max(4096) })
        }, async ctx => getOAuthProviderApi(ctx, oauth).requireActiveAccessToken(ctx.body.token))
      }
    } satisfies BetterAuthPlugin]
  };
}
// Keep the application boundary small; do not instantiate the entire library's
// deeply inferred endpoint surface in every Worker and test module.
export interface Auth {
  handler(request: Request): Promise<Response>;
  api: {
    getSession(options: { headers: Headers }): Promise<{ user: { id: string; name?: string; email?: string } } | null>;
    verifyResearchTubeToken(options: { body: { token: string } }): Promise<ActiveAccessTokenPayload>;
  };
}
export async function createAuth(env: Env): Promise<Auth> {
  // Never share pending initialization or database adapter promises across
  // requests: an aborted Workers IoContext can strand the cached promise.
  const deadline = Date.now() + 20_000;
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new PublicError("AUTH_TIMEOUT", "Authentication timed out. Please try again.", 503);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([operation(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new PublicError("AUTH_TIMEOUT",
          "Authentication timed out. Please try again.", 503)), remaining);
      })]);
    } finally { clearTimeout(timer); }
  }
  const instance = betterAuth(authOptions(env));
  await run(() => instance.$context);
  const auth = instance as unknown as Auth;
  return {
    handler: request => run(() => auth.handler(request)),
    api: {
      getSession: options => run(() => auth.api.getSession(options)),
      verifyResearchTubeToken: options => run(() => auth.api.verifyResearchTubeToken(options))
    }
  };
}

export async function authenticateMcp(request: Request, env: Env, auth: Auth): Promise<{ userId: string; clientId: string | null }> {
  const token = bearer(request);
  let claims;
  try { claims = await auth.api.verifyResearchTubeToken({ body: { token } }); }
  catch (error) {
    if (error instanceof PublicError) throw error;
    // Better Auth API errors expose status/statusCode. Never interpret an
    // unknown DB, adapter, or runtime exception as an expired credential.
    const failure = error as {status?: unknown; statusCode?: unknown; body?: {error?: unknown; code?: unknown}} | null;
    const status = failure?.statusCode ?? failure?.status;
    const oauthCode = failure?.body?.error ?? failure?.body?.code;
    if (status === 401 || status === "UNAUTHORIZED" || oauthCode === "invalid_token" || oauthCode === "INVALID_TOKEN")
      throw new PublicError("AUTHENTICATION_REQUIRED", "Reconnect your ResearchTube account.", 401);
    throw new PublicError("AUTH_TEMPORARY_UNAVAILABLE", "ResearchTube token verification is temporarily unavailable. Retry without reconnecting.", 503);
  }
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const scopes = typeof claims.scope === "string" ? claims.scope.split(" ") : [];
  if (claims.cnf || claims.iss !== `${origin(env)}/api/auth` || !audiences.includes(origin(env)) ||
      typeof claims.sub !== "string" || !claims.sub || typeof claims.exp !== "number" || claims.exp * 1000 <= Date.now())
    throw new PublicError("AUTHENTICATION_REQUIRED", "The access token is not valid for ResearchTube.", 401);
  if (!scopes.includes(MCP_SCOPE)) throw new PublicError("INSUFFICIENT_SCOPE", "Authorize access to ResearchTube tools.", 403);
  const identity = claims as unknown as { client_id?: unknown; azp?: unknown };
  const id = identity.client_id ?? identity.azp;
  return { userId: claims.sub, clientId: typeof id === "string" && id.length > 0 && id.length <= 1024 ? id : null };
}

export async function browserUser(request: Request, auth: Auth): Promise<string> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) throw new PublicError("AUTHENTICATION_REQUIRED", "Sign in to ResearchTube first.", 401);
  return session.user.id;
}
