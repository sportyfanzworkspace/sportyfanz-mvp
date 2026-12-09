"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import SessionInactivityController from "@/components/SessionInactivityController";

export default function PrivateStaffLayout({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname().replace(/\/+$/, "");

  const protectedPage =
    pathname === "/sf-vault-k8m42x/dashboard" ||
    pathname.startsWith("/sf-vault-k8m42x/dashboard/") ||
    pathname === "/sf-vault-k8m42x/change-password";

  return (
    <>
      <SessionInactivityController
        kind="admin"
        enabled={protectedPage}
      />
      {children}
    </>
  );
}
