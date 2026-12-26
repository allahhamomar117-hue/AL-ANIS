export const LOAD_TIMEOUT_MS = 8_000;

export class LoadTimeoutError extends Error {
  constructor() {
    super("انتهت مهلة التحميل. تحقّق من اتصالك بالإنترنت وأعد المحاولة.");
    this.name = "LoadTimeoutError";
  }
}

// Bound the whole operation, including waits before fetch and sequential reads.
export async function withLoadTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new LoadTimeoutError()), LOAD_TIMEOUT_MS);
  });
  try {
    return await Promise.race([operation, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
