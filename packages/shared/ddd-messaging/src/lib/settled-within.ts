/** Whether `work` settled within `ms`; `work` goes on either way. */
export async function settledWithin(
  work: Promise<unknown> | null,
  ms: number,
): Promise<boolean> {
  if (!work) return true;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([
      work.then(
        () => true,
        () => true,
      ),
      timedOut,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
