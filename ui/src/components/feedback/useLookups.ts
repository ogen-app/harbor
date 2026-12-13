"use client";

import { useEffect, useState } from "react";
import { getLinks, listAdmins } from "./api";
import type { Admin, FeedbackLinks } from "./types";

// Reference data the feedback screens share. Each list is fetched once per
// page load and cached for the session; a failed read leaves it empty and is
// retried by the next mount.

function cached<T>(load: () => Promise<T>) {
  let value: T | null = null;
  let inflight: Promise<T> | null = null;
  return {
    get: () => value,
    load: () => {
      if (value !== null) return Promise.resolve(value);
      inflight ??= load()
        .then((v) => (value = v))
        .finally(() => {
          inflight = null;
        });
      return inflight;
    },
  };
}

function useCached<T>(c: ReturnType<typeof cached<T>>, empty: T): T {
  const [value, setValue] = useState<T>(() => c.get() ?? empty);
  useEffect(() => {
    let live = true;
    c.load()
      .then((v) => {
        if (live) setValue(v);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [c]);
  return value;
}

const admins = cached<Admin[]>(() => listAdmins());
const links = cached<FeedbackLinks>(() => getLinks());

export interface TenantOption {
  id: string;
  name: string;
}

const tenants = cached<TenantOption[]>(() =>
  fetch("/api/tenants")
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j: { available: boolean; tenants?: { id: string; name: string; slug: string }[] }) =>
      j.available && j.tenants ? j.tenants.map((t) => ({ id: t.id, name: t.name || t.slug || t.id })) : [],
    ),
);

const NO_ADMINS: Admin[] = [];
const NO_LINKS: FeedbackLinks = { ogenAppUrl: "", sentryOrgUrl: "" };
const NO_TENANTS: TenantOption[] = [];

// useAdmins lists the Harbor admins who can be assigned.
export function useAdmins(): Admin[] {
  return useCached(admins, NO_ADMINS);
}

// useLinks reads the outside origins the item page links into.
export function useLinks(): FeedbackLinks {
  return useCached(links, NO_LINKS);
}

// useTenants lists the workspaces for the Workspace filter.
export function useTenants(): TenantOption[] {
  return useCached(tenants, NO_TENANTS);
}

// adminName reads an assignee email as the admin's name when known.
export function adminName(list: Admin[], email: string): string {
  return list.find((a) => a.email === email)?.name || email;
}
