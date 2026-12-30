import { cache } from "react";
import { headers } from "next/headers";
import { getSessionCookie } from "better-auth/cookies";
import { listCompanies, repositoryFor } from "@/db/repository";

// The cookie is only a fast negative check. Ownership comes from the verified
// server session, never from the company selector or the request body.
export const getViewer = cache(async () => {
  const requestHeaders = await headers();
  if (!getSessionCookie(requestHeaders, { cookiePrefix: "parity" })) return null;
  const { getAuth } = await import("./auth");
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: requestHeaders });
  return session ? { id: session.user.id, email: session.user.email } : null;
});

export const getAccount = cache(async () => {
  const viewer = await getViewer();
  return viewer ? { viewer, companies: await listCompanies(viewer.id) } : null;
});

export const privateRepository = cache(async (key: string) => {
  const account = await getAccount();
  const company = account?.companies.find(c => c.id === key || c.slug === key);
  return account && company ? repositoryFor(account.viewer.id, company.id) : null;
});
