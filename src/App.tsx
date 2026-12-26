import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { BrowserRouter } from "react-router-dom";
import MainRoutes from "./MainRoutes.tsx";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ScrollToTop from "./ScrollToTop";
import { AuthProvider } from "./context/AuthProvider";
import { ToastProvider } from "./shared/toast/ToastProvider";
import { initializeDemoFromUrl } from "./demo/demoStore";
import { LoadTimeoutError } from "./lib/loadTimeout";

initializeDemoFromUrl();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: "always",
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // لا تُعِد المحاولة عند أخطاء المصادقة أو البيانات غير الصالحة
      retry: (failureCount, error) => {
        if (error instanceof LoadTimeoutError) return false;
        const status = (error as { status?: number }).status;
        if (status && status >= 400 && status < 500) return false;
        return failureCount < 1 && status !== 500;
      },
    },
  },
});

function App() {
  const { t, i18n } = useTranslation();

  // عنوان تبويب المتصفح يتبع لغة الواجهة
  useEffect(() => {
    document.title = t("appTitle");
  }, [t, i18n.language]);

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ScrollToTop />
        <AuthProvider>
          <ToastProvider>
            <MainRoutes />
          </ToastProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
