import { useLayoutEffect } from "react";
import { Navigate, type NavigateProps } from "react-router-dom";

// The original card lives outside React. Keep it visible across overlapping
// suspense boundaries, redirects, auth and page queries, even inside portals.
let pending = 0;

export default function AppLoading() {
  useLayoutEffect(() => {
    const root = document.getElementById("root")!;
    if (++pending === 1) root.setAttribute("aria-busy", "true");
    return () => {
      if (--pending === 0) root.removeAttribute("aria-busy");
    };
  }, []);
  return null;
}

export function LoadingRedirect(props: NavigateProps) {
  return (
    <>
      <AppLoading />
      <Navigate {...props} />
    </>
  );
}
