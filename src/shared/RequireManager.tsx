import { LoadingRedirect } from "./AppLoading";
import type { ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useAuth } from "../context/authContext";
import { LoadingState } from "./QueryState";

/**
 * يحمي مسارات إدارة الحسابات ويعيد من لا يملك صلاحيتها إلى الرئيسية.
 */
export default function RequireManager({ children }: { children: ReactNode }) {
  const { canManageUsers, isLoading } = useAuth();
  const { lang = "ar" } = useParams();

  if (isLoading) return <LoadingState />;
  if (!canManageUsers) return <LoadingRedirect to={`/${lang}`} replace />;

  return <>{children}</>;
}
