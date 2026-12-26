import { lazy } from "react";
import { withLoadTimeout } from "../lib/loadTimeout";

// During a router transition React can keep the previous page visible without
// mounting the Suspense fallback. Bound the import itself in that case too.
export const lazyWithTimeout: typeof lazy = (load) =>
  lazy(() => withLoadTimeout(load()));
