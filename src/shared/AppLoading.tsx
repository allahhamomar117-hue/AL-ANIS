import { useTranslation } from "react-i18next";
import { Navigate, type NavigateProps } from "react-router-dom";

// Only a direct child of #root can extend the initial splash (see index.html).
export default function AppLoading() {
  const { t } = useTranslation();
  return (
    <div data-app-loading role="status" className="flex items-center justify-center gap-2 py-10 text-sm font-medium accent">
      <span aria-hidden="true" className="size-5 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
      {t("state.loading")}
    </div>
  );
}

export function LoadingRedirect(props: NavigateProps) {
  return (
    <>
      <AppLoading />
      <Navigate {...props} />
    </>
  );
}
